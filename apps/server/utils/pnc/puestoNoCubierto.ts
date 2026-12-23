import type { MarcaDia } from "../proveedorDatos/marcas";
import { crearPncAutomatico, type PncAutoDeps, type ResultadoPnc } from "./crearPncAutomatico";
import { textoRegistro } from "./inventario";
import { turnoSeTrabaja } from "../actividades/cumplimiento";

/**
 * PNC automático «Puesto no cubierto» (#234): un turno planificado en el que nadie estuvo en el puesto.
 *
 * Una revisión programada (la misma de «Salida anticipada sin relevo», ver `app/api/pnc-automatico/revision`) mira los turnos de hoy y de ayer SIN entrada digitada.
 * Un turno cuenta como NO CUBIERTO por dos vías (`no_cubierto_fuente`, por defecto `ambas`):
 *   - `planillas`: Planillas lo registró (`is_puesto_no_cubierto` de la marca o una fila de `m_puesto_no_cubierto` sin borrar). Cuenta de inmediato.
 *   - `marca`: la falta de marca. Hay titular, no hay entrada y ya pasó el inicio más `no_cubierto_tolerancia_minutos` (por defecto 60), sin reemplazo.
 * NUNCA cuenta si alguien lo cubrió: una entrada, un refuerzo (`m_refuerzo`) o un comodín (`is_cubierto_como_comodin`). Un PNC por marca, sin duplicar
 * (la clave única es la de la marca). Módulo sin base de datos: se prueba en Node.
 */

const MIN = 60_000;
export const TOLERANCIA_NO_CUBIERTO_DEFECTO_MIN = 60;
export const FUENTES_NO_CUBIERTO = ["planillas", "marca", "ambas"] as const;
export type FuenteNoCubierto = (typeof FUENTES_NO_CUBIERTO)[number];
export const VARIABLE_NO_CUBIERTO_FUENTE = "no_cubierto_fuente";
export const VARIABLE_NO_CUBIERTO_TOLERANCIA = "no_cubierto_tolerancia_minutos";

export type ConfigNoCubierto = { fuente: FuenteNoCubierto; toleranciaMin: number };
export const CONFIG_NO_CUBIERTO_DEFECTO: ConfigNoCubierto = { fuente: "ambas", toleranciaMin: TOLERANCIA_NO_CUBIERTO_DEFECTO_MIN };

/** Lee las dos variables de `n_mobile_variables`; lo que falta o no es válido usa el valor por defecto. */
export function parseConfigNoCubierto(rows: ReadonlyArray<{ variable_name?: unknown; variable_value?: unknown }>): ConfigNoCubierto {
    const v = new Map(rows.map((r) => [String(r.variable_name ?? "").trim(), String(r.variable_value ?? "").trim()] as const));
    const fuente = (v.get(VARIABLE_NO_CUBIERTO_FUENTE) ?? "").toLowerCase();
    const tol = v.get(VARIABLE_NO_CUBIERTO_TOLERANCIA);
    const n = tol === undefined || tol === "" ? NaN : Number(tol);
    return {
        fuente: (FUENTES_NO_CUBIERTO as readonly string[]).includes(fuente) ? (fuente as FuenteNoCubierto) : CONFIG_NO_CUBIERTO_DEFECTO.fuente,
        toleranciaMin: Number.isFinite(n) && n >= 0 ? Math.floor(n) : CONFIG_NO_CUBIERTO_DEFECTO.toleranciaMin,
    };
}

// ---------------------------------------------------------------------------------------------------------------------------------

const utc = (v: unknown): Date | null => {
    if (v == null || v === "") return null;
    const d = v instanceof Date ? v : new Date(typeof v === "string" && /^\d{2}:\d{2}/.test(v) ? `1970-01-01T${v}Z` : String(v));
    return Number.isNaN(d.getTime()) ? null : d;
};
const TURNOS: Record<string, string> = { D: "Diurno", M: "Mixto", N: "Nocturno" };
const ymd = (v: unknown): string => utc(v)?.toISOString().slice(0, 10) ?? "";
const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);

function turnoMs(fecha: unknown, hora: unknown): number | null {
    const f = utc(fecha), h = utc(hora);
    return f && h ? Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate(), h.getUTCHours(), h.getUTCMinutes(), h.getUTCSeconds()) : null;
}

/** Inicio y fin programados del turno (hora de pared, ms); null si la marca no tiene un turno D/M/N con horario o es un día de excepción. */
export function horarioDeTurno(m: MarcaDia): { inicioMs: number; finMs: number; turno: string } | null {
    if (m.is_dia_excepcion) return null;
    const turno = TURNOS[String(m.tipo_turno ?? "").trim().toUpperCase()];
    const inicioMs = turnoMs(m.fecha, m.hora_inicio);
    let finMs = turnoMs(m.fecha, m.hora_fin);
    if (!turno || inicioMs == null || finMs == null) return null;
    if (finMs <= inicioMs) finMs += 24 * 60 * MIN; // el turno cruza la medianoche
    return { inicioMs, finMs, turno };
}

export type OrigenNoCubierto = "planillas" | "marca";
export type EvaluacionNoCubierto = { estado: "no_aplica" | "cubierto" | "pendiente" } | { estado: "no_cubierto"; origen: OrigenNoCubierto };

/**
 * ¿Este turno quedó sin cubrir? `registradoPlanillas` = hay una fila de `m_puesto_no_cubierto` sin borrar; `conRefuerzo` = hay un `m_refuerzo` de la marca.
 */
export function evaluarPuestoNoCubierto(i: { marca: MarcaDia; registradoPlanillas: boolean; conRefuerzo: boolean; cfg: ConfigNoCubierto; ahoraMs: number }): EvaluacionNoCubierto {
    const m = i.marca;
    const h = horarioDeTurno(m);
    if (!h) return { estado: "no_aplica" };
    if (utc(m.hora_entrada_digitada)) return { estado: "cubierto" };
    if (i.conRefuerzo || m.is_cubierto_como_comodin) return { estado: "cubierto" };

    const enPlanillas = !!m.is_puesto_no_cubierto || i.registradoPlanillas;
    if (enPlanillas && i.cfg.fuente !== "marca") return { estado: "no_cubierto", origen: "planillas" };

    const hayTitular = m.empleadoFijo_id != null && Number(m.empleadoFijo_id) > 0;
    const hayReemplazo = m.empleadoReemplaza_id != null && Number(m.empleadoReemplaza_id) > 0;
    if (i.cfg.fuente !== "planillas" && hayTitular && !hayReemplazo) {
        return i.ahoraMs >= h.inicioMs + i.cfg.toleranciaMin * MIN ? { estado: "no_cubierto", origen: "marca" } : { estado: "pendiente" };
    }
    return { estado: "cubierto" };
}

export function descripcionPuestoNoCubierto(d: { origen: OrigenNoCubierto; turno: string; inicioMs: number; finMs: number; titular?: string | null; toleranciaMin: number }): string {
    const turno = `El turno ${d.turno.toLowerCase()} de las ${hhmm(d.inicioMs)} a las ${hhmm(d.finMs)} del puesto no fue cubierto.`;
    if (d.origen === "planillas") return `${turno}\nPlanillas lo registró como puesto no cubierto.`;
    const quien = d.titular?.trim() || "El titular";
    return `${turno}\n${quien} no marcó entrada y, pasados ${d.toleranciaMin} ${d.toleranciaMin === 1 ? "minuto" : "minutos"} del inicio, no hay reemplazo, refuerzo ni cobertura por comodín.`;
}

export type PuestoNoCubiertoDeps = {
    config: () => Promise<ConfigNoCubierto>;
    /** Hora de pared de Costa Rica «como UTC» (ms). */
    ahoraMs: () => number;
    /** Marcas sin entrada digitada de hoy y de ayer. */
    candidatas: () => Promise<MarcaDia[]>;
    /** Ids de esas marcas que Planillas registró en `m_puesto_no_cubierto` (sin borrar). */
    registradasEnPlanillas: (marcaIds: number[]) => Promise<Set<number>>;
    /** Ids de esas marcas con un refuerzo (`m_refuerzo`). */
    conRefuerzo: (marcaIds: number[]) => Promise<Set<number>>;
    /** «código - nombre» por id de empleado. */
    personas: (ids: number[]) => Promise<Map<number, string>>;
};

export type ResumenNoCubiertos = {
    revisadas: number;
    creados: number;
    duplicados: number;
    cubiertos: number;
    pendientes: number;
    errores: number;
    detalle: { marcaId: number; origen: OrigenNoCubierto; resultado: ResultadoPnc }[];
};

/** Revisa los turnos sin entrada y registra el PNC de los que quedaron sin cubrir. Nunca lanza: ante un fallo cuenta un error y devuelve lo que alcanzó a hacer. */
export async function revisarPuestosNoCubiertos(pnc: PncAutoDeps, deps: PuestoNoCubiertoDeps): Promise<ResumenNoCubiertos> {
    const r: ResumenNoCubiertos = { revisadas: 0, creados: 0, duplicados: 0, cubiertos: 0, pendientes: 0, errores: 0, detalle: [] };
    try {
        const cfg = await deps.config().catch(() => CONFIG_NO_CUBIERTO_DEFECTO);
        const ahoraMs = deps.ahoraMs();
        const candidatas = (await deps.candidatas()).filter((m) => horarioDeTurno(m) != null && Number(m.puesto_id) > 0 && turnoSeTrabaja(m));
        if (!candidatas.length) return r;
        const ids = candidatas.map((m) => Number(m.id));
        const [enPlanillas, conRefuerzo] = await Promise.all([deps.registradasEnPlanillas(ids), deps.conRefuerzo(ids)]);
        const nombres = await deps.personas([...new Set(candidatas.map((m) => Number(m.empleadoFijo_id)).filter((n) => n > 0))]).catch(() => new Map<number, string>());

        for (const m of candidatas) {
            r.revisadas++;
            const ev = evaluarPuestoNoCubierto({ marca: m, registradoPlanillas: enPlanillas.has(Number(m.id)), conRefuerzo: conRefuerzo.has(Number(m.id)), cfg, ahoraMs });
            if (ev.estado === "pendiente") { r.pendientes++; continue; }
            if (ev.estado !== "no_cubierto") { r.cubiertos++; continue; }
            const h = horarioDeTurno(m)!;
            const titular = nombres.get(Number(m.empleadoFijo_id)) ?? null;
            const resultado = await crearPncAutomatico(pnc, {
                regla: "PUESTO_NO_CUBIERTO",
                registro: { tabla: "c_marca_dia", id: Number(m.id), texto: textoRegistro("Turno sin cubrir", Number(m.id), new Date(h.inicioMs)) },
                puestoId: Number(m.puesto_id),
                empleadoId: Number(m.empleadoFijo_id) || undefined,
                personaOrigino: titular,
                descripcion: descripcionPuestoNoCubierto({ origen: ev.origen, turno: h.turno, inicioMs: h.inicioMs, finMs: h.finMs, titular, toleranciaMin: cfg.toleranciaMin }),
                dia: ymd(m.fecha),
            });
            r.detalle.push({ marcaId: Number(m.id), origen: ev.origen, resultado });
            if (resultado.status === "creado") r.creados++;
            else if (resultado.status === "duplicado") r.duplicados++;
            else r.errores++;
        }
    } catch (e) {
        console.error("[pnc-auto] revisión de puestos no cubiertos:", e instanceof Error ? e.message : e);
        r.errores++;
    }
    return r;
}
