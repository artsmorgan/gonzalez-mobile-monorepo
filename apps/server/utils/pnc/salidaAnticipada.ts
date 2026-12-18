import type { MarcaDia } from "../proveedorDatos/marcas";
import { crearPncAutomatico, type PncAutoDeps, type ResultadoPnc } from "./crearPncAutomatico";
import { textoRegistro } from "./inventario";
import { turnoSeTrabaja } from "../actividades/cumplimiento";

/**
 * PNC automático «Salida anticipada sin relevo» (abandono del puesto, #233).
 *
 * Quien se va antes de su hora y nadie lo releva. El relevo puede llegar minutos después, así que NO se evalúa al marcar la salida sino DESPUÉS, en una
 * revisión que corre cada pocos minutos (ver `app/api/pnc-automatico/revision`). Hay RELEVO si, dentro de la ventana de espera (`relevo_espera_minutos`,
 * por defecto 30) después de la salida:
 *   1. otra marca del mismo puesto (plaza propia o de otra) ya tiene la entrada digitada y sigue en el puesto (sin salida, o con salida igual o posterior); o
 *   2. hay una entrega de puesto registrada de esa marca con quien recibe.
 * Mientras la ventana no termine, la marca queda PENDIENTE (no se crea nada). Pasada la ventana sin relevo, se registra el PNC. Repetir la revisión no
 * duplica: la clave única es la de la marca. Módulo sin base de datos: se prueba en Node.
 */

const MIN = 60_000;
export const ESPERA_RELEVO_DEFECTO_MIN = 30;
export const VARIABLE_RELEVO_ESPERA = "relevo_espera_minutos";

export type MotivoRelevoSalida = "marca_en_puesto" | "entrega";
export type EvaluacionSalida = { estado: "pendiente" } | { estado: "con_relevo"; motivo: MotivoRelevoSalida } | { estado: "sin_relevo" };

const wall = (v: unknown): number | null => {
    if (v == null || v === "") return null;
    const d = v instanceof Date ? v : new Date(typeof v === "string" && /^\d{2}:\d{2}/.test(v) ? `1970-01-01T${v}Z` : String(v));
    return Number.isNaN(d.getTime()) ? null : d.getTime();
};
const hora = (v: unknown): number | null => {
    const d = v == null ? null : v instanceof Date ? v : new Date(typeof v === "string" && /^\d{2}:\d{2}/.test(v) ? `1970-01-01T${v}Z` : String(v));
    return d && !Number.isNaN(d.getTime()) ? Date.UTC(1970, 0, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()) : null;
};
const ymd = (v: unknown): string => {
    const t = wall(v);
    return t == null ? "" : new Date(t).toISOString().slice(0, 10);
};

/** Fin programado del turno (hora de pared, ms), con el cruce de medianoche. */
export function finProgramadoMs(m: MarcaDia): number | null {
    const f = wall(m.fecha), ini = hora(m.hora_inicio), fin = hora(m.hora_fin);
    if (f == null || ini == null || fin == null) return null;
    const dia = Date.UTC(new Date(f).getUTCFullYear(), new Date(f).getUTCMonth(), new Date(f).getUTCDate());
    return dia + fin + (fin <= ini ? 24 * 60 * MIN : 0);
}

/** ¿Qué pasó con el relevo de esta salida anticipada? `otras` son las marcas del mismo puesto con entrada digitada. */
export function evaluarSalidaAnticipada(i: { marca: MarcaDia; otras: readonly MarcaDia[]; hayEntrega: boolean; ahoraMs: number; esperaMin: number }): EvaluacionSalida {
    const salidaMs = wall(i.marca.hora_salida_digitada);
    if (salidaMs == null) return { estado: "pendiente" }; // sin salida digitada no hay nada que evaluar todavía
    const espera = Number.isFinite(i.esperaMin) && i.esperaMin >= 0 ? Math.floor(i.esperaMin) : ESPERA_RELEVO_DEFECTO_MIN;
    const limite = salidaMs + espera * MIN;

    const enPuesto = i.otras.some((o) => {
        if (Number(o.id) === Number(i.marca.id)) return false;
        const entrada = wall(o.hora_entrada_digitada);
        if (entrada == null || entrada > limite) return false;
        const salida = wall(o.hora_salida_digitada);
        return salida == null || salida >= salidaMs; // sigue en el puesto cuando el otro se fue
    });
    if (enPuesto) return { estado: "con_relevo", motivo: "marca_en_puesto" };
    if (i.hayEntrega) return { estado: "con_relevo", motivo: "entrega" };
    return i.ahoraMs < limite ? { estado: "pendiente" } : { estado: "sin_relevo" };
}

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
export function descripcionSalidaSinRelevo(d: { persona?: string | null; salidaMs: number; finMs: number | null; esperaMin: number }): string {
    const quien = d.persona?.trim() || "El empleado";
    const fin = d.finMs != null ? ` (su turno terminaba a las ${hhmm(d.finMs)})` : "";
    return [
        `${quien} marcó su salida anticipada a las ${hhmm(d.salidaMs)}${fin}.`,
        `Durante los ${d.esperaMin} ${d.esperaMin === 1 ? "minuto siguiente" : "minutos siguientes"} nadie marcó entrada en la plaza ni en el puesto, y no se registró una entrega de puesto con quien recibe.`,
    ].join("\n");
}

export type SalidaAnticipadaDeps = {
    /** `relevo_espera_minutos` (por defecto 30). */
    esperaMin: () => Promise<number>;
    /** Hora de pared de Costa Rica «como UTC» (ms). */
    ahoraMs: () => number;
    /** Marcas con salida anticipada y salida digitada de los últimos días. */
    candidatas: () => Promise<MarcaDia[]>;
    /** Marcas con entrada digitada de esos puestos, de los días que cubren las candidatas. */
    conEntradaEnPuestos: (p: { puestoIds: number[]; desde: string; hasta: string }) => Promise<MarcaDia[]>;
    /** Ids de las marcas que ya tienen una entrega de puesto registrada con quien recibe. */
    marcasConEntregaConRecibe: (marcaIds: number[]) => Promise<Set<number>>;
    /** «código - nombre» por id de empleado. */
    personas: (ids: number[]) => Promise<Map<number, string>>;
};

export type ResumenRevision = {
    revisadas: number;
    creados: number;
    duplicados: number;
    conRelevo: number;
    pendientes: number;
    errores: number;
    /** Qué se hizo con cada marca que generó (o ya tenía) un PNC, para el registro de la revisión. */
    detalle: { marcaId: number; resultado: ResultadoPnc }[];
};

const dayAdd = (ymdStr: string, n: number) => new Date(Date.parse(`${ymdStr}T00:00:00Z`) + n * 24 * 60 * MIN).toISOString().slice(0, 10);

/**
 * Revisa las salidas anticipadas recientes y registra el PNC de las que no tuvieron relevo. Pensada para correr cada pocos minutos. Nunca lanza:
 * ante un fallo devuelve lo que alcanzó a hacer con `errores` > 0.
 */
export async function revisarSalidasAnticipadas(pnc: PncAutoDeps, deps: SalidaAnticipadaDeps): Promise<ResumenRevision> {
    const r: ResumenRevision = { revisadas: 0, creados: 0, duplicados: 0, conRelevo: 0, pendientes: 0, errores: 0, detalle: [] };
    try {
        const ahoraMs = deps.ahoraMs();
        const esperaMin = await deps.esperaMin().catch(() => ESPERA_RELEVO_DEFECTO_MIN);
        // Solo turnos que cuentan según las normas de marcado: sin día libre, excepción ni ausencia con motivo.
        const candidatas = (await deps.candidatas()).filter((m) => wall(m.hora_salida_digitada) != null && turnoSeTrabaja(m));
        if (!candidatas.length) return r;

        const dias = candidatas.map((m) => ymd(m.fecha)).filter(Boolean).sort();
        // Las entradas posibles van desde el día anterior (turnos de noche) hasta el día siguiente a la última candidata.
        const otras = await deps.conEntradaEnPuestos({ puestoIds: [...new Set(candidatas.map((m) => Number(m.puesto_id)).filter((n) => n > 0))], desde: dayAdd(dias[0]!, -1), hasta: dayAdd(dias[dias.length - 1]!, 2) });
        const otrasPorPuesto = new Map<number, MarcaDia[]>();
        for (const o of otras) (otrasPorPuesto.get(Number(o.puesto_id)) ?? otrasPorPuesto.set(Number(o.puesto_id), []).get(Number(o.puesto_id))!).push(o);
        const conEntrega = await deps.marcasConEntregaConRecibe(candidatas.map((m) => Number(m.id)));
        const nombres = await deps.personas([...new Set(candidatas.map((m) => Number(m.empleadoReemplaza_id ?? m.empleadoFijo_id)).filter((n) => n > 0))]).catch(() => new Map<number, string>());

        for (const m of candidatas) {
            r.revisadas++;
            const ev = evaluarSalidaAnticipada({ marca: m, otras: otrasPorPuesto.get(Number(m.puesto_id)) ?? [], hayEntrega: conEntrega.has(Number(m.id)), ahoraMs, esperaMin });
            if (ev.estado === "pendiente") { r.pendientes++; continue; }
            if (ev.estado === "con_relevo") { r.conRelevo++; continue; }
            const salidaMs = wall(m.hora_salida_digitada)!;
            const resultado = await crearPncAutomatico(pnc, {
                regla: "SALIDA_ANTICIPADA_SIN_RELEVO",
                registro: { tabla: "c_marca_dia", id: Number(m.id), texto: textoRegistro("Marca de salida", Number(m.id), new Date(salidaMs)) },
                puestoId: Number(m.puesto_id),
                empleadoId: Number(m.empleadoReemplaza_id ?? m.empleadoFijo_id) || undefined,
                personaOrigino: nombres.get(Number(m.empleadoReemplaza_id ?? m.empleadoFijo_id)) ?? null,
                descripcion: descripcionSalidaSinRelevo({ persona: nombres.get(Number(m.empleadoReemplaza_id ?? m.empleadoFijo_id)), salidaMs, finMs: finProgramadoMs(m), esperaMin }),
                dia: ymd(m.fecha),
            });
            r.detalle.push({ marcaId: Number(m.id), resultado });
            if (resultado.status === "creado") r.creados++;
            else if (resultado.status === "duplicado") r.duplicados++;
            else r.errores++;
        }
    } catch (e) {
        console.error("[pnc-auto] revisión de salidas anticipadas:", e instanceof Error ? e.message : e);
        r.errores++;
    }
    return r;
}
