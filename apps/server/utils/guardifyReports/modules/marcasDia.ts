import { marcasDelDia, type MarcaDia } from "../../proveedorDatos/marcas";
import { findByIds, ubicacionTextos } from "../enrich";
import type { OutRow } from "../listing";
import { buildNombre } from "../names";
import { loadPuestoHierarchy, matchesScope, type ScopeItem } from "../scope";
import type { GuardifyReportModule } from "../types";
import { aPared } from "../../zonaHoraria";

/**
 * Turnos del día (`marcas_dia`, #228): una fila por turno planificado (`c_marca_dia`), con su estado de asistencia y las columnas numéricas
 * `esperado`, `asistio` y `a_tiempo` (0 o 1) que el tablero de Guardify suma por división, contrato o día. Las marcas se leen SOLO por
 * `proveedorDatos/marcas.ts`.
 *
 * Reglas (decisiones del 25 de noviembre; los supuestos del cliente son configurables en `n_mobile_variables`):
 *  - Asistió: el turno tiene entrada digitada, con o sin tardía (`asistencia_cuenta_tardia`, por defecto sí). Si lo cubrió un reemplazo y entró, cuenta.
 *  - A tiempo: entrada hasta el inicio más la tolerancia de tardía (`monitoring_post_minutes`, la misma de hoy).
 *  - Esperado: todo turno planificado, salvo ausencias justificadas (`asistencia_excluye_justificadas`, por defecto sí) y días de excepción.
 *  - Ausencia justificada: una acción de personal del titular que cubre el día y es de un tipo de la lista (`asistencia_acciones_justificadas`:
 *    permiso con o sin goce, incapacidades, vacaciones y licencias), o una ausencia (AUS) registrada como justificada (`c_ausencia.tipo = JUS`).
 *  - Turno que todavía no pasa del inicio más la tolerancia: `Pendiente`, con `esperado = 0`.
 */

export const ESTADOS_MARCA = ["Asistió", "Asistió con tardía", "Ausente justificado", "Ausente", "No cubierto", "Pendiente"] as const;
export type EstadoMarca = (typeof ESTADOS_MARCA)[number];

export type ConfigAsistencia = {
    /** Minutos después del inicio en que la entrada todavía es «a tiempo». */
    toleranciaMin: number;
    cuentaTardia: boolean;
    excluyeJustificadas: boolean;
    /** Códigos de `c_tipo_accion` que justifican una ausencia. */
    accionesJustificadas: string[];
};

export const VARIABLES_ASISTENCIA = {
    tolerancia: "monitoring_post_minutes",
    cuentaTardia: "asistencia_cuenta_tardia",
    excluyeJustificadas: "asistencia_excluye_justificadas",
    accionesJustificadas: "asistencia_acciones_justificadas",
} as const;

export const CONFIG_ASISTENCIA_DEFECTO: ConfigAsistencia = {
    toleranciaMin: 0,
    cuentaTardia: true,
    excluyeJustificadas: true,
    // PCG/PSG permiso con y sin goce · ICCSS/IINS incapacidad CCSS e INS · VCD vacaciones · LM/LFT licencias (catálogo `c_tipo_accion`)
    accionesJustificadas: ["PCG", "PSG", "ICCSS", "IINS", "VCD", "LM", "LFT"],
};

const NO = new Set(["0", "false", "no", "off", "n", "falso"]);
const bool = (v: unknown, defecto: boolean): boolean => {
    const s = String(v ?? "").trim().toLowerCase();
    return s === "" ? defecto : !NO.has(s);
};

/** Lee la configuración de las filas de `n_mobile_variables`; lo que falta o no es válido usa el valor por defecto. */
export function parseConfigAsistencia(rows: ReadonlyArray<{ variable_name?: unknown; variable_value?: unknown }>): ConfigAsistencia {
    const v = new Map(rows.map((r) => [String(r.variable_name ?? "").trim(), r.variable_value] as const));
    const tol = Number(String(v.get(VARIABLES_ASISTENCIA.tolerancia) ?? "").trim());
    const codigos = String(v.get(VARIABLES_ASISTENCIA.accionesJustificadas) ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
    return {
        toleranciaMin: Number.isFinite(tol) && tol >= 0 ? Math.floor(tol) : CONFIG_ASISTENCIA_DEFECTO.toleranciaMin,
        cuentaTardia: bool(v.get(VARIABLES_ASISTENCIA.cuentaTardia), CONFIG_ASISTENCIA_DEFECTO.cuentaTardia),
        excluyeJustificadas: bool(v.get(VARIABLES_ASISTENCIA.excluyeJustificadas), CONFIG_ASISTENCIA_DEFECTO.excluyeJustificadas),
        accionesJustificadas: codigos.length ? codigos : CONFIG_ASISTENCIA_DEFECTO.accionesJustificadas,
    };
}

export async function cargarConfigAsistencia(db: any): Promise<ConfigAsistencia> {
    try {
        const rows = await db.n_mobile_variables.findMany({ where: { variable_name: { in: Object.values(VARIABLES_ASISTENCIA) } } });
        return parseConfigAsistencia(Array.isArray(rows) ? rows : []);
    } catch (e) {
        console.warn("[guardifyReports] marcas_dia: no se pudo leer la configuración de asistencia, se usan los valores por defecto", (e as Error)?.message);
        return CONFIG_ASISTENCIA_DEFECTO;
    }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Horas: `c_marca_dia` guarda la hora de pared de Costa Rica dentro de campos UTC, así que se leen con los getters UTC.

const MIN = 60_000;
const DIA_MS = 24 * 60 * MIN;

function utcDate(v: unknown): Date | null {
    if (v == null || v === "") return null;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
    const s = String(v).trim();
    const iso = /^\d{2}:\d{2}(:\d{2})?$/.test(s) ? `1970-01-01T${s.length === 5 ? `${s}:00` : s}Z` : /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s) && !/(Z|[+-]\d{2}:?\d{2})$/.test(s) ? `${s.replace(" ", "T")}Z` : s;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
}
/** Día de la marca + hora del turno, como milisegundos de «hora de pared». */
function turnoMs(fecha: unknown, hora: unknown): number | null {
    const f = utcDate(fecha), h = utcDate(hora);
    if (!f || !h) return null;
    return Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate(), h.getUTCHours(), h.getUTCMinutes(), h.getUTCSeconds());
}
const iso = (ms: number | null): string | null => (ms == null ? null : new Date(ms).toISOString().slice(0, 19));
const ymd = (v: unknown): string => utcDate(v)?.toISOString().slice(0, 10) ?? "";

const TURNOS: Record<string, string> = { D: "Diurno", M: "Mixto", N: "Nocturno" };

/** ¿Es un turno planificado que cuenta para la asistencia? Un día libre, de excepción o sin horario, o una plaza sin titular, no. */
export function esTurnoPlanificado(m: MarcaDia): boolean {
    if (m.is_dia_excepcion) return false;
    if (!TURNOS[String(m.tipo_turno ?? "").trim().toUpperCase()]) return false;
    if (!utcDate(m.hora_inicio) || !utcDate(m.hora_fin)) return false;
    return m.empleadoFijo_id != null || m.empleadoReemplaza_id != null || !!m.is_puesto_no_cubierto;
}

export type Clasificacion = {
    estado: EstadoMarca;
    esperado: 0 | 1;
    asistio: 0 | 1;
    a_tiempo: 0 | 1;
    minutos_tardia: number;
    inicioMs: number;
    finMs: number;
    entradaMs: number | null;
    salidaMs: number | null;
};

/** Estado y números de asistencia de un turno. `ahoraMs` es la hora de pared de Costa Rica (ms). `null` si no es un turno planificado. */
export function clasificarMarca(m: MarcaDia, ctx: { cfg: ConfigAsistencia; ahoraMs: number; justificada: boolean }): Clasificacion | null {
    if (!esTurnoPlanificado(m)) return null;
    const inicioMs = turnoMs(m.fecha, m.hora_inicio)!;
    let finMs = turnoMs(m.fecha, m.hora_fin)!;
    if (finMs <= inicioMs) finMs += DIA_MS; // el turno cruza la medianoche
    const entradaMs = utcDate(m.hora_entrada_digitada)?.getTime() ?? null;
    const salidaMs = utcDate(m.hora_salida_digitada)?.getTime() ?? null;
    const limite = inicioMs + ctx.cfg.toleranciaMin * MIN;
    const base = { inicioMs, finMs, entradaMs, salidaMs };

    if (entradaMs != null) {
        const tarde = entradaMs > limite;
        return {
            ...base,
            estado: tarde ? "Asistió con tardía" : "Asistió",
            esperado: 1,
            asistio: tarde && !ctx.cfg.cuentaTardia ? 0 : 1,
            a_tiempo: tarde ? 0 : 1,
            minutos_tardia: tarde ? Math.round((entradaMs - inicioMs) / MIN) : 0,
        };
    }
    if (ctx.justificada) return { ...base, estado: "Ausente justificado", esperado: ctx.cfg.excluyeJustificadas ? 0 : 1, asistio: 0, a_tiempo: 0, minutos_tardia: 0 };
    if (ctx.ahoraMs < limite) return { ...base, estado: "Pendiente", esperado: 0, asistio: 0, a_tiempo: 0, minutos_tardia: 0 };
    return { ...base, estado: m.is_puesto_no_cubierto ? "No cubierto" : "Ausente", esperado: 1, asistio: 0, a_tiempo: 0, minutos_tardia: 0 };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Ausencias justificadas

/**
 * Ids de las marcas SIN entrada que tienen una ausencia justificada: una acción de personal vigente (no revertida) que la marca referencia
 * (`accionPersonal_id`) o del titular que cubre el día, de un tipo de la lista o una ausencia (AUS) registrada como justificada (JUS).
 * Las condiciones se vuelven a comprobar aquí: no se depende de que la base filtre.
 */
export async function marcasJustificadas(db: any, marcas: MarcaDia[], cfg: ConfigAsistencia): Promise<Set<number>> {
    const out = new Set<number>();
    const candidatas = marcas.filter((m) => m.hora_entrada_digitada == null && esTurnoPlanificado(m));
    if (!candidatas.length) return out;
    const dias = candidatas.map((m) => ymd(m.fecha)).filter(Boolean).sort();
    const desde = dias[0]!, hasta = dias[dias.length - 1]!;
    const accionIds = [...new Set(candidatas.map((m) => Number(m.accionPersonal_id)).filter((n) => n > 0))];
    const titulares = [...new Set(candidatas.map((m) => Number(m.empleadoFijo_id)).filter((n) => n > 0))];

    const tipos: any[] = await db.c_tipo_accion.findMany({ where: { codigo: { in: [...cfg.accionesJustificadas, "AUS"] } }, select: { id: true, codigo: true } });
    const codigoDeTipo = new Map<number, string>(tipos.map((t) => [Number(t.id), String(t.codigo ?? "").trim().toUpperCase()]));
    const acciones: any[] = await db.c_accion_personal.findMany({
        where: {
            OR: [
                ...(accionIds.length ? [{ id: { in: accionIds } }] : []),
                ...(titulares.length && codigoDeTipo.size ? [{ empleado_id: { in: titulares }, tipoAccion_id: { in: [...codigoDeTipo.keys()] }, fecha_inicio: { lte: new Date(`${hasta}T00:00:00.000Z`) }, OR: [{ fecha_fin: null }, { fecha_fin: { gte: new Date(`${desde}T00:00:00.000Z`) } }] }] : []),
            ],
        },
        select: { id: true, empleado_id: true, tipoAccion_id: true, ausencia_id: true, fecha_inicio: true, fecha_fin: true, fecha_reversion: true },
    });
    const ausenciaIds = [...new Set(acciones.map((a) => Number(a.ausencia_id)).filter((n) => n > 0))];
    const ausencias = new Map<number, string>();
    if (ausenciaIds.length) for (const a of await db.c_ausencia.findMany({ where: { id: { in: ausenciaIds } }, select: { id: true, tipo: true } })) ausencias.set(Number(a.id), String(a.tipo ?? "").trim().toUpperCase());

    const justifica = (a: any): boolean => {
        if (a.fecha_reversion != null) return false; // la acción se revirtió
        const codigo = codigoDeTipo.get(Number(a.tipoAccion_id));
        if (!codigo) return false;
        if (codigo === "AUS") return ausencias.get(Number(a.ausencia_id)) === "JUS";
        return cfg.accionesJustificadas.includes(codigo);
    };
    for (const m of candidatas) {
        const d = ymd(m.fecha);
        const si = acciones.some((a) => {
            if (!justifica(a)) return false;
            if (m.accionPersonal_id != null && Number(a.id) === Number(m.accionPersonal_id)) return true;
            const ini = ymd(a.fecha_inicio), fin = a.fecha_fin == null ? "9999-12-31" : ymd(a.fecha_fin);
            return m.empleadoFijo_id != null && Number(a.empleado_id) === Number(m.empleadoFijo_id) && ini <= d && d <= fin;
        });
        if (si) out.add(Number(m.id));
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------

const txt = (v: unknown): string | null => {
    const s = String(v ?? "").trim();
    return s ? s : null;
};
const conCodigo = (codigo: unknown, nombre: string): string => (txt(codigo) ? `${txt(codigo)} - ${nombre}` : nombre);

type Persona = { codigo?: unknown; cedula?: unknown; nombre?: string | null; primer_apellido?: string | null; segundo_apellido?: string | null };

/** La fila del reporte: una por turno planificado. */
export function mapMarcaDiaRow(m: MarcaDia, c: Clasificacion, extra: { fijo?: Persona; reemplazo?: Persona; plaza?: { nombre?: unknown; codigo_plaza?: unknown }; ubicacion?: Record<string, string | null> }): OutRow {
    const nombre = (p?: Persona) => (p ? conCodigo(p.codigo, buildNombre(p)) : null);
    const titular = extra.fijo ?? extra.reemplazo;
    const hayReemplazo = m.empleadoFijo_id != null && m.empleadoReemplaza_id != null && m.empleadoFijo_id !== m.empleadoReemplaza_id;
    const reemplazo = hayReemplazo ? nombre(extra.reemplazo) : null;
    const u = extra.ubicacion ?? {};
    return {
        id: Number(m.id),
        fecha: `${ymd(m.fecha)}T00:00:00`,
        turno: TURNOS[String(m.tipo_turno).trim().toUpperCase()] ?? null,
        hora_inicio: iso(c.inicioMs),
        hora_fin: iso(c.finMs),
        empleado: nombre(titular),
        cedula: txt(titular?.cedula),
        estado: c.estado,
        entrada: iso(c.entradaMs),
        salida: iso(c.salidaMs),
        minutos_tardia: c.minutos_tardia,
        salida_anticipada: m.hora_salida_anticipada != null ? "Sí" : "No",
        reemplazo,
        // Cédula de quien cubre (#228): Guardify la une con el empleado aunque quien cubre no tenga turno propio ese día. Vacía si no hubo reemplazo.
        reemplazo_cedula: hayReemplazo ? txt(extra.reemplazo?.cedula) : null,
        motivo_ausencia: txt(m.motivo_ausente),
        esperado: c.esperado,
        asistio: c.asistio,
        a_tiempo: c.a_tiempo,
        empresa: u.empresa ?? null,
        cliente: u.cliente ?? null,
        division: u.division ?? null,
        contrato: u.contrato ?? null,
        sucursal: u.sucursal ?? null,
        puesto: u.puesto ?? null,
        plaza: extra.plaza ? (txt(extra.plaza.nombre) ?? txt(extra.plaza.codigo_plaza)) : null,
    };
}

/** Clasifica, filtra por alcance y arma las filas. Separada de `load` para probarla sin la consulta original. */
export async function buildMarcasDiaRows(db: any, marcas: MarcaDia[], scope: ScopeItem[] | null, ahoraMs: number): Promise<OutRow[]> {
    const planificadas = marcas.filter(esTurnoPlanificado);
    const hier = await loadPuestoHierarchy(db, planificadas.map((m) => Number(m.puesto_id)));
    const kept = planificadas.filter((m) => !scope || matchesScope(hier.get(Number(m.puesto_id)) ?? {}, scope));
    if (!kept.length) return [];
    const cfg = await cargarConfigAsistencia(db);
    const justificadas = await marcasJustificadas(db, kept, cfg);
    const [personas, plazas, ubic] = await Promise.all([
        findByIds<Persona>(db, "c_empleado", kept.flatMap((m) => [m.empleadoFijo_id, m.empleadoReemplaza_id]), { codigo: true, cedula: true, nombre: true, primer_apellido: true, segundo_apellido: true }),
        findByIds<any>(db, "e_estructura_plazas", kept.map((m) => m.plaza_id), { nombre: true, codigo_plaza: true }),
        ubicacionTextos(db, kept.map((m) => hier.get(Number(m.puesto_id)) ?? {})),
    ]);
    const rows: OutRow[] = [];
    for (const m of kept) {
        const c = clasificarMarca(m, { cfg, ahoraMs, justificada: justificadas.has(Number(m.id)) });
        if (!c) continue;
        rows.push(mapMarcaDiaRow(m, c, {
            fijo: m.empleadoFijo_id != null ? personas.get(Number(m.empleadoFijo_id)) : undefined,
            reemplazo: m.empleadoReemplaza_id != null ? personas.get(Number(m.empleadoReemplaza_id)) : undefined,
            plaza: m.plaza_id != null ? plazas.get(Number(m.plaza_id)) : undefined,
            ubicacion: ubic(hier.get(Number(m.puesto_id)) ?? {}) as Record<string, string | null>,
        }));
    }
    return rows;
}

/**
 * Turnos planificados de Planillas (`c_marca_dia`), uno por fila. Periodo: la fecha del turno. La ubicación se deduce del puesto. Solo lectura.
 * El tablero de Guardify suma `esperado`, `asistio` y `a_tiempo` agrupando por `division`, `contrato` o por día de `fecha`.
 */
export const marcasDia: GuardifyReportModule = {
    id: "marcas_dia",
    supportsScope: true,
    searchKeys: ["empleado", "cedula", "puesto", "plaza", "sucursal", "contrato"],
    filterKeys: ["division", "estado", "turno", "empleado", "empresa", "cliente", "contrato", "sucursal", "puesto", "salida_anticipada"],
    sortKeys: ["fecha", "turno", "empleado", "estado", "division", "contrato", "sucursal", "puesto", "plaza", "minutos_tardia", "esperado", "asistio", "a_tiempo"],
    defaultSort: "fecha",
    async load(db, p) {
        const marcas = await marcasDelDia(db as any, { desde: p.from, hasta: p.to });
        // Hora de pared de Costa Rica «como UTC», igual que están guardadas las marcas (UTC-6 todo el año, sin horario de verano).
        return buildMarcasDiaRows(db, marcas, p.scope, aPared(new Date()).getTime());
    },
};
