import { marcasDelDia } from "../../proveedorDatos/marcas";
import { nombresEmpleado, ubicacionTextos } from "../enrich";
import type { OutRow } from "../listing";
import { fmtDt } from "../mappers";
import { loadPuestoHierarchy, matchesScope, type Hierarchy, type ScopeItem } from "../scope";
import type { GuardifyReportModule } from "../types";

/**
 * Bitácora del puesto (`bitacora_puesto`, #236): una LÍNEA DE TIEMPO con todo lo que pasó en un puesto en el periodo, unida desde las tablas de cada módulo.
 * Cada fila es un evento: fecha y hora, tipo, persona, resumen y el enlace al registro (`tabla` + `registro_id`). Es la base del «Libro del puesto» de Guardify
 * (vista por día y turno y PDF con el formato del libro físico: folio y firmas de apertura y cierre, que dependen de la muestra del libro que falta del cliente).
 *
 * Fuentes: turnos y ausencias (`c_marca_dia`: turno planificado, ingreso, salida, ausencia, puesto no cubierto), novedades, entrega de puesto, apertura y cierre,
 * visitantes, visitas y vehículos detenidos, movimientos de llaves y de llaveros, incidentes, tiempo de alimentación y actividades cumplidas. Rondas (Vigicontrol) no
 * existe todavía. Los ingresos y salidas salen de la marca (`c_marca_dia`), no de `c_login_marca_almuerzo`, para no contar dos veces el mismo hecho.
 * Solo el resumen de cada módulo: los datos sensibles (firmas, adjuntos, contenido completo) no se exponen; se abren con el enlace.
 */

export type EventoBitacora = {
    cod: number;
    tabla: string;
    registroId: number;
    puestoId: number | null;
    fecha: Date;
    tipo: string;
    personaId?: number | null;
    persona?: string | null;
    resumen: string;
};

type Db = { [tabla: string]: { findMany: (args?: any) => Promise<any[]> } };

const MAX_POR_FUENTE = 20000;
const txt = (v: unknown): string => String(v ?? "").trim();
const corto = (v: unknown, n = 240): string => (txt(v).length > n ? `${txt(v).slice(0, n - 1)}…` : txt(v));
const hhmm = (d: unknown): string | null => {
    const f = fmtDt(d as any);
    return f ? f.slice(11, 16) : null;
};
const num = (v: unknown): number | null => (v != null && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
const dia = (ymd: string): Date => new Date(`${ymd}T00:00:00.000Z`);
const valida = (d: unknown): d is Date => d instanceof Date && !Number.isNaN(d.getTime());

/** Fuentes con una sola hora de evento y `puesto_id` propio. `activo`: la tabla tiene `isActive`. */
const FUENTES_SIMPLES: {
    cod: number; tabla: string; campo: string; activo: boolean; select: string[];
    tipo: (r: any) => string; personaId?: (r: any) => unknown; persona?: (r: any) => unknown; resumen: (r: any) => string;
}[] = [
    { cod: 11, tabla: "c_puesto_notas", campo: "created_at", activo: true, select: ["titulo", "relevancia"], tipo: () => "Novedad", resumen: (r) => `${corto(r.titulo, 200)}${txt(r.relevancia) ? ` (relevancia ${txt(r.relevancia)})` : ""}` },
    { cod: 12, tabla: "e_registro_entrega_puesto", campo: "created_at", activo: false, select: ["created_by", "hora_entrada_recibe", "hora_salida_recibe"], tipo: () => "Entrega de puesto", personaId: (r) => r.created_by, resumen: () => "Entrega y recibo del puesto entre turnos" },
    {
        cod: 13, tabla: "c_apertura_cierre_puesto", campo: "created_at", activo: true, select: ["tipo", "created_by", "nombre_representante_cliente"],
        tipo: (r) => (/cierre/i.test(txt(r.tipo)) ? "Cierre de puesto" : "Apertura de puesto"), personaId: (r) => r.created_by,
        resumen: (r) => (txt(r.nombre_representante_cliente) ? `Representante del cliente: ${corto(r.nombre_representante_cliente, 120)}` : "Sin representante del cliente"),
    },
    { cod: 14, tabla: "e_registro_personas", campo: "hora_entrada", activo: true, select: ["nombre", "razon_visita", "hora_salida"], tipo: () => "Visitante", persona: (r) => r.nombre, resumen: (r) => `${corto(r.razon_visita, 160)}${hhmm(r.hora_salida) ? ` · salió a las ${hhmm(r.hora_salida)}` : ""}` },
    { cod: 15, tabla: "e_registro_vehiculos", campo: "hora_entrada", activo: true, select: ["tipo", "placa", "nombre", "razon_visita", "hora_salida"], tipo: () => "Visita de vehículo", persona: (r) => r.nombre, resumen: (r) => `${txt(r.tipo)} ${txt(r.placa)} · ${corto(r.razon_visita, 140)}${hhmm(r.hora_salida) ? ` · salió a las ${hhmm(r.hora_salida)}` : ""}`.trim() },
    { cod: 16, tabla: "c_bitacora_vehiculo_detenido", campo: "created_at", activo: true, select: ["tipo", "created_by"], tipo: () => "Vehículo detenido", personaId: (r) => r.created_by, resumen: (r) => `Vehículo detenido (${txt(r.tipo) || "sin tipo"})` },
    { cod: 17, tabla: "c_incidente", campo: "created_at", activo: true, select: ["nombre_responsable", "descripcion", "estado"], tipo: () => "Incidente", persona: (r) => r.nombre_responsable, resumen: (r) => corto(r.descripcion, 220) },
    { cod: 18, tabla: "c_empleado_almuerzo", campo: "inicio", activo: true, select: ["empleado_nombre", "fin"], tipo: () => "Tiempo de alimentación", persona: (r) => r.empleado_nombre, resumen: (r) => (hhmm(r.fin) ? `Hasta las ${hhmm(r.fin)}` : "Tiempo de alimentación") },
];

async function leer(db: Db, tabla: string, args: Record<string, unknown>): Promise<any[]> {
    try {
        return (await db[tabla]!.findMany({ ...args, take: MAX_POR_FUENTE })) ?? [];
    } catch (e) {
        // Una tabla que no se pueda leer no tumba el reporte: esa fuente sale vacía.
        console.warn(`[guardifyReports] bitacora_puesto: no se pudo leer ${tabla}`, (e as Error)?.message);
        return [];
    }
}

export function eventosSimples(filas: any[], f: (typeof FUENTES_SIMPLES)[number]): EventoBitacora[] {
    const out: EventoBitacora[] = [];
    for (const r of filas) {
        const fecha = r[f.campo];
        if (!valida(fecha)) continue;
        out.push({ cod: f.cod, tabla: f.tabla, registroId: Number(r.id), puestoId: num(r.puesto_id), fecha, tipo: f.tipo(r), personaId: f.personaId ? num(f.personaId(r)) : null, persona: f.persona ? txt(f.persona(r)) || null : null, resumen: f.resumen(r) });
    }
    return out;
}

/** Turnos y ausencias: del turno planificado salen el turno, el ingreso, la salida, la ausencia y el puesto no cubierto. */
export function eventosDeMarcas(marcas: any[]): EventoBitacora[] {
    const out: EventoBitacora[] = [];
    for (const m of marcas) {
        const base = { tabla: "c_marca_dia", registroId: Number(m.id), puestoId: num(m.puesto_id), personaId: num(m.empleadoReemplaza_id) ?? num(m.empleadoFijo_id) };
        const turno = txt(m.tipo_turno);
        if (valida(m.hora_inicio)) out.push({ ...base, cod: 21, fecha: m.hora_inicio, tipo: "Turno planificado", resumen: `Turno ${turno || "sin tipo"}: ${hhmm(m.hora_inicio) ?? "?"} a ${hhmm(m.hora_fin) ?? "?"}` });
        if (valida(m.hora_entrada_digitada)) out.push({ ...base, cod: 22, fecha: m.hora_entrada_digitada, tipo: "Ingreso", resumen: `Ingreso al turno ${turno || "sin tipo"}` });
        if (valida(m.hora_salida_digitada)) out.push({ ...base, cod: 23, fecha: m.hora_salida_digitada, tipo: "Salida", resumen: `Salida del turno ${turno || "sin tipo"}` });
        if (txt(m.motivo_ausente)) {
            const f = valida(m.hora_inicio) ? m.hora_inicio : valida(m.fecha) ? m.fecha : null;
            if (f) out.push({ ...base, cod: 24, fecha: f, tipo: "Ausencia", resumen: `Ausencia: ${corto(m.motivo_ausente, 120)}` });
        }
        if (m.is_puesto_no_cubierto) {
            const f = valida(m.hora_inicio) ? m.hora_inicio : valida(m.fecha) ? m.fecha : null;
            if (f) out.push({ ...base, cod: 25, fecha: f, tipo: "Puesto no cubierto", resumen: `Turno ${turno || "sin tipo"} sin cubrir` });
        }
    }
    return out;
}

/** Fecha y hora de un movimiento de llave (`fecha` y `hora` son dos columnas de tipo fecha-hora). */
const fechaHoraMovimiento = (fecha: unknown, hora: unknown): Date | null => {
    if (!valida(fecha)) return null;
    const h = valida(hora) ? hora.toISOString().slice(11, 19) : "00:00:00";
    const d = new Date(`${fecha.toISOString().slice(0, 10)}T${h}.000Z`);
    return valida(d) ? d : null;
};

async function eventosDeLlaves(db: Db, desde: string, hasta: string): Promise<EventoBitacora[]> {
    const out: EventoBitacora[] = [];
    for (const [cod, tabla, padre, fk, tipo, rotulo] of [
        [31, "e_movimiento_llave", "e_llave", "llave_id", "Movimiento de llave", "numero_llave"],
        [32, "e_movimiento_llavero", "e_llavero", "llavero_id", "Uso de llavero", "numero_llavero"],
    ] as const) {
        const movs = await leer(db, tabla, { where: { fecha: { gte: dia(desde), lt: dia(hasta) } } });
        if (!movs.length) continue;
        const ids = [...new Set(movs.map((m) => Number(m[fk])).filter(Boolean))];
        const padres = new Map<number, any>();
        for (let i = 0; i < ids.length; i += 1000) for (const p of await leer(db, padre, { where: { id: { in: ids.slice(i, i + 1000) } }, select: { id: true, puesto_id: true, [rotulo]: true } })) padres.set(Number(p.id), p);
        for (const m of movs) {
            const p = padres.get(Number(m[fk]));
            const fecha = fechaHoraMovimiento(m.fecha, m.hora);
            if (!p || !fecha) continue;
            out.push({ cod, tabla, registroId: Number(m.id), puestoId: num(p.puesto_id), fecha, tipo, persona: txt(m.nombre_persona_entrega) || null, resumen: `${tipo === "Uso de llavero" ? "Llavero" : "Llave"} ${txt(p[rotulo])}: entrega ${corto(m.nombre_persona_entrega, 80)}, recibe ${corto(m.nombre_persona_recibe, 80)}` });
        }
    }
    return out;
}

async function eventosDeActividades(db: Db, desde: string, hasta: string): Promise<EventoBitacora[]> {
    const filas = await leer(db, "e_actividades_puesto_plaza", { where: { marcada: true, updated_at: { gte: dia(desde), lt: dia(hasta) } }, select: { id: true, actividad_puesto_id: true, marcada_at: true, updated_at: true, marcada_por: true, registro_tabla: true, registro_id: true } });
    if (!filas.length) return [];
    const apIds = [...new Set(filas.map((f) => Number(f.actividad_puesto_id)).filter(Boolean))];
    const aps = new Map<number, any>();
    for (let i = 0; i < apIds.length; i += 1000) for (const a of await leer(db, "e_actividades_puesto", { where: { id: { in: apIds.slice(i, i + 1000) } }, select: { id: true, puesto_id: true, actividad_id: true } })) aps.set(Number(a.id), a);
    const actIds = [...new Set([...aps.values()].map((a) => Number(a.actividad_id)).filter(Boolean))];
    const acts = new Map<number, any>();
    for (let i = 0; i < actIds.length; i += 1000) for (const a of await leer(db, "e_actividades", { where: { id: { in: actIds.slice(i, i + 1000) } }, select: { id: true, nombre_actividad: true, tipo_formulario: true } })) acts.set(Number(a.id), a);
    const out: EventoBitacora[] = [];
    for (const f of filas) {
        const ap = aps.get(Number(f.actividad_puesto_id));
        const fecha = valida(f.marcada_at) ? f.marcada_at : f.updated_at;
        if (!ap || !valida(fecha)) continue;
        const act = acts.get(Number(ap.actividad_id));
        out.push({
            cod: 41, tabla: "e_actividades_puesto_plaza", registroId: Number(f.id), puestoId: num(ap.puesto_id), fecha, tipo: "Actividad cumplida", personaId: num(f.marcada_por),
            resumen: `${corto(act?.nombre_actividad, 160) || "Actividad"}${f.registro_id ? ` · cumplida con el formulario ${txt(f.registro_tabla)} N.º ${f.registro_id}` : ""}`,
        });
    }
    return out;
}

/** Une todos los eventos del periodo `[desde, hasta)` (`hasta` exclusivo, `YYYY-MM-DD`). */
export async function cargarEventos(db: Db, desde: string, hasta: string): Promise<EventoBitacora[]> {
    const rango = { gte: dia(desde), lt: dia(hasta) };
    const lotes = await Promise.all([
        ...FUENTES_SIMPLES.map(async (f) => eventosSimples(await leer(db, f.tabla, { where: { [f.campo]: rango, ...(f.activo ? { isActive: true } : {}) } }), f)),
        marcasDelDia(db as any, { desde, hasta }).then(eventosDeMarcas).catch((e) => { console.warn("[guardifyReports] bitacora_puesto: marcas", (e as Error)?.message); return [] as EventoBitacora[]; }),
        eventosDeLlaves(db, desde, hasta),
        eventosDeActividades(db, desde, hasta),
    ]);
    return lotes.flat();
}

/** Arma las filas: alcance, nombres de las personas, ubicación y orden cronológico. */
export async function buildBitacoraRows(db: any, desde: string, hasta: string, scope: ScopeItem[] | null): Promise<OutRow[]> {
    const eventos = (await cargarEventos(db, desde, hasta)).filter((e) => e.puestoId != null);
    if (!eventos.length) return [];
    const hier = await loadPuestoHierarchy(db, [...new Set(eventos.map((e) => e.puestoId as number))]);
    const visibles = eventos.filter((e) => !scope || matchesScope(hier.get(e.puestoId as number) ?? {}, scope));
    if (!visibles.length) return [];
    const nombres = await nombresEmpleado(db, visibles.map((e) => e.personaId));
    const ubic = await ubicacionTextos(db, visibles.map((e) => hier.get(e.puestoId as number) ?? ({ puesto: e.puestoId } as Hierarchy)));
    return visibles
        .sort((a, b) => a.fecha.getTime() - b.fecha.getTime() || a.cod - b.cod)
        .map((e) => {
            const u = ubic(hier.get(e.puestoId as number) ?? ({ puesto: e.puestoId } as Hierarchy)) as Record<string, string | null>;
            return {
                id: Number(`${e.cod}${e.registroId}`),
                fecha: fmtDt(e.fecha),
                tipo_evento: e.tipo,
                persona: e.persona ?? (e.personaId ? nombres.get(e.personaId) ?? null : null),
                resumen: e.resumen,
                tabla: e.tabla,
                registro_id: e.registroId,
                empresa: u.empresa ?? null,
                cliente: u.cliente ?? null,
                division: u.division ?? null,
                contrato: u.contrato ?? null,
                sucursal: u.sucursal ?? null,
                puesto: u.puesto ?? null,
            } as OutRow;
        });
}

export const bitacoraPuesto: GuardifyReportModule = {
    id: "bitacora_puesto",
    supportsScope: true,
    searchKeys: ["resumen", "persona", "tipo_evento", "puesto"],
    filterKeys: ["tipo_evento", "tabla", "empresa", "cliente", "division", "contrato", "sucursal", "puesto"],
    sortKeys: ["fecha", "tipo_evento", "persona", "tabla", "division", "contrato", "sucursal", "puesto"],
    defaultSort: "fecha",
    async load(db, p) {
        return buildBitacoraRows(db, p.from, p.to, p.scope);
    },
};
