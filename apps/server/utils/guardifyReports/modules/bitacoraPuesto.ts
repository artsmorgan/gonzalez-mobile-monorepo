import { marcasDelDia } from "../../proveedorDatos/marcas";
import { findByIds, ubicacionTextos } from "../enrich";
import type { OutRow } from "../listing";
import { actividadesNoCumplidas, horasDeTurno } from "../../actividades/cumplimiento";
import { textoLlaveDevuelta } from "../../llaveDevuelta";
import { hoyEnZona } from "../../zonaHoraria";
import { fmtDt } from "../mappers";
import { buildNombre } from "../names";
import { loadPuestoHierarchy, matchesScope, puestosDelAlcance, type Hierarchy, type ScopeItem } from "../scope";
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
    /** Quién lo registró (empleado), distinto de `persona` (que a veces es el visitante o el responsable). */
    registradoPorId?: number | null;
    /** Cédula de quien registró, cuando el propio registro la trae (si no, se busca en el empleado). */
    registradoCedula?: string | null;
    /** D, M o N; vacío si no se puede saber. */
    turno?: string | null;
    estado?: string | null;
    /** Solo si alguien editó el registro (la columna `updated_by` tiene valor). */
    modificadoEn?: Date | null;
    modificadoPorId?: number | null;
    /** `id` de la fila cuando `cod` + `registroId` no alcanza para distinguirla (varias filas del mismo registro). */
    idUnico?: number;
};

type Db = { [tabla: string]: { findMany: (args?: any) => Promise<any[]> } };

const MAX_POR_FUENTE = 20000;
/** Con más puestos que esto en el alcance (p. ej. una empresa entera) el filtro de la consulta casi no recorta nada: se lee todo y se filtra después. */
const MAX_PUESTOS_EN_FILTRO = 2000;
const porLotes = <T,>(xs: T[], n = 1000): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));
const txt = (v: unknown): string => String(v ?? "").trim();
const corto = (v: unknown, n = 240): string => (txt(v).length > n ? `${txt(v).slice(0, n - 1)}…` : txt(v));
const hhmm = (d: unknown): string | null => {
    const f = fmtDt(d as any);
    return f ? f.slice(11, 16) : null;
};
const num = (v: unknown): number | null => (v != null && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
const dia = (ymd: string): Date => new Date(`${ymd}T00:00:00.000Z`);
const valida = (d: unknown): d is Date => d instanceof Date && !Number.isNaN(d.getTime());
/** `Diurno`/`Mixto`/`Nocturno` o ya la letra → `D`/`M`/`N`; cualquier otro texto no se adivina. */
const turnoLetra = (v: unknown): string | null => {
    const t = txt(v).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    return ({ d: "D", diurno: "D", m: "M", mixto: "M", n: "N", nocturno: "N" } as Record<string, string>)[t] ?? null;
};

type Fuente = {
    cod: number; tabla: string; campo: string; activo: boolean;
    /** Columnas que se leen además de `id`, `puesto_id` y `campo`. Todas deben existir en el esquema (lo comprueba una prueba). */
    select: string[];
    tipo: (r: any) => string; personaId?: (r: any) => unknown; persona?: (r: any) => unknown; resumen: (r: any) => string;
    registra?: (r: any) => unknown; cedula?: (r: any) => unknown; turno?: (r: any) => unknown; estado?: (r: any) => string | null;
    /** ¿Una edición es una corrección? No en visitantes, vehículos ni alimentación: ahí `updated_*` cambia al registrar la salida. */
    modificable?: boolean;
};

/** Fuentes con una sola hora de evento y `puesto_id` propio. `activo`: la tabla tiene `isActive`. */
export const FUENTES_SIMPLES: Fuente[] = [
    { cod: 11, tabla: "c_puesto_notas", campo: "created_at", activo: true, select: ["titulo", "relevancia", "created_by", "updated_by", "updated_at"], tipo: () => "Novedad", registra: (r) => r.created_by, modificable: true, resumen: (r) => `${corto(r.titulo, 200)}${txt(r.relevancia) ? ` (relevancia ${txt(r.relevancia)})` : ""}` },
    {
        cod: 12, tabla: "e_registro_entrega_puesto", campo: "created_at", activo: false, select: ["created_by", "oficial_entrega", "oficial_recibe", "turno_entrega", "turno_recibe", "updated_by", "updated_at"],
        tipo: () => "Entrega de puesto", personaId: (r) => r.created_by, registra: (r) => r.created_by, modificable: true,
        // El turno de la fila es el que entrega: el asiento se hace al terminar ese turno.
        turno: (r) => txt(r.turno_entrega) || txt(r.turno_recibe),
        resumen: (r) => {
            if (!txt(r.oficial_entrega) && !txt(r.oficial_recibe)) return "Entrega y recibo del puesto entre turnos";
            const de = (n: unknown, t: unknown) => `${corto(n, 80) || "sin nombre"}${txt(t) ? ` (turno ${txt(t)})` : ""}`;
            return `Entrega ${de(r.oficial_entrega, r.turno_entrega)} · recibe ${de(r.oficial_recibe, r.turno_recibe)}`;
        },
    },
    {
        cod: 13, tabla: "c_apertura_cierre_puesto", campo: "created_at", activo: true, select: ["tipo", "created_by", "nombre_representante_cliente", "updated_by", "updated_at"],
        tipo: (r) => (/cierre/i.test(txt(r.tipo)) ? "Cierre de puesto" : "Apertura de puesto"), personaId: (r) => r.created_by, registra: (r) => r.created_by, modificable: true,
        resumen: (r) => (txt(r.nombre_representante_cliente) ? `Representante del cliente: ${corto(r.nombre_representante_cliente, 120)}` : "Sin representante del cliente"),
    },
    { cod: 14, tabla: "e_registro_personas", campo: "hora_entrada", activo: true, select: ["nombre", "razon_visita", "hora_salida", "created_by"], tipo: () => "Visitante", persona: (r) => r.nombre, registra: (r) => r.created_by, resumen: (r) => `${corto(r.razon_visita, 160)}${hhmm(r.hora_salida) ? ` · salió a las ${hhmm(r.hora_salida)}` : ""}` },
    { cod: 15, tabla: "e_registro_vehiculos", campo: "hora_entrada", activo: true, select: ["tipo", "placa", "nombre", "razon_visita", "hora_salida", "created_by"], tipo: () => "Visita de vehículo", persona: (r) => r.nombre, registra: (r) => r.created_by, resumen: (r) => `${txt(r.tipo)} ${txt(r.placa)} · ${corto(r.razon_visita, 140)}${hhmm(r.hora_salida) ? ` · salió a las ${hhmm(r.hora_salida)}` : ""}`.trim() },
    { cod: 16, tabla: "c_bitacora_vehiculo_detenido", campo: "created_at", activo: true, select: ["tipo", "created_by", "updated_by", "updated_at"], tipo: () => "Vehículo detenido", personaId: (r) => r.created_by, registra: (r) => r.created_by, modificable: true, resumen: (r) => `Vehículo detenido (${txt(r.tipo) || "sin tipo"})` },
    // `estado` verdadero = solucionado (así lo muestra el reporte de incidentes).
    { cod: 17, tabla: "c_incidente", campo: "created_at", activo: true, select: ["nombre_responsable", "descripcion", "estado", "created_by", "updated_by", "updated_at"], tipo: () => "Incidente", persona: (r) => r.nombre_responsable, registra: (r) => r.created_by, modificable: true, estado: (r) => (r.estado ? "Cerrado" : "Abierto"), resumen: (r) => corto(r.descripcion, 220) },
    // Supervisiones. El periodo se aplica a `fecha`, como en sus reportes. Solo el resumen: nunca la evaluación, los colaboradores ni las firmas.
    {
        cod: 51, tabla: "c_checklist_supervision", campo: "fecha", activo: true, select: ["empleado_nombre", "hora_inicio", "hora_fin", "created_by", "updated_by", "updated_at"],
        tipo: () => "Supervisión", persona: (r) => r.empleado_nombre, registra: (r) => r.created_by, modificable: true,
        resumen: (r) => `Supervisión${txt(r.empleado_nombre) ? ` de ${corto(r.empleado_nombre, 80)}` : ""}${hhmm(r.hora_inicio) ? ` · ${hhmm(r.hora_inicio)}${hhmm(r.hora_fin) ? ` a ${hhmm(r.hora_fin)}` : ""}` : ""}`,
    },
    {
        cod: 52, tabla: "c_control_asistencia", campo: "fecha", activo: true, select: ["turno", "total_presentes", "total_empleados_turno", "nombre_supervisor", "created_by", "updated_by", "updated_at"],
        tipo: () => "Control de asistencia", registra: (r) => r.created_by, modificable: true, turno: (r) => turnoLetra(r.turno),
        resumen: (r) => `Presentes ${txt(r.total_presentes) || "?"} de ${txt(r.total_empleados_turno) || "?"}${txt(r.nombre_supervisor) ? ` · supervisor ${corto(r.nombre_supervisor, 80)}` : ""}`,
    },
    { cod: 18, tabla: "c_empleado_almuerzo", campo: "inicio", activo: true, select: ["empleado_nombre", "fin", "empleadoId", "cedula_empleado"], tipo: () => "Tiempo de alimentación", persona: (r) => r.empleado_nombre, registra: (r) => r.empleadoId, cedula: (r) => r.cedula_empleado, resumen: (r) => (hhmm(r.fin) ? `Hasta las ${hhmm(r.fin)}` : "Tiempo de alimentación") },
];

/** Tablas de origen de las filas de la bitácora: sirve para buscar la evidencia de cada fila (`tabla` + `registro_id`). */
export const TABLAS_DE_LA_BITACORA: string[] = [...FUENTES_SIMPLES.map((f) => f.tabla), "c_marca_dia", "e_movimiento_llave", "e_movimiento_llavero", "e_actividades_puesto_plaza"];

const FECHA_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/**
 * Las tablas que se leen por la API dinámica llegan como JSON: las fechas vienen como texto ISO, no como `Date` (las que se leen por Prisma sí son `Date`).
 * Todo el módulo trabaja con `Date`, así que se convierten aquí; si no, esos eventos se descartaban sin avisar.
 */
export function conFechasDate<T extends Record<string, any>>(fila: T): T {
    const out: Record<string, any> = { ...fila };
    for (const [k, v] of Object.entries(out)) if (typeof v === "string" && FECHA_ISO.test(v)) out[k] = new Date(v);
    return out as T;
}

async function leer(db: Db, tabla: string, args: Record<string, unknown>): Promise<any[]> {
    try {
        return ((await db[tabla]!.findMany({ ...args, take: MAX_POR_FUENTE })) ?? []).map(conFechasDate);
    } catch (e) {
        // Una tabla que no se pueda leer no tumba el reporte: esa fuente sale vacía.
        console.warn(`[guardifyReports] bitacora_puesto: no se pudo leer ${tabla}`, (e as Error)?.message);
        return [];
    }
}

export function eventosSimples(filas: any[], f: Fuente): EventoBitacora[] {
    const out: EventoBitacora[] = [];
    for (const r of filas) {
        const fecha = r[f.campo];
        if (!valida(fecha)) continue;
        const editor = f.modificable && num(r.updated_by) && valida(r.updated_at) ? { en: r.updated_at as Date, por: num(r.updated_by) } : null;
        out.push({
            cod: f.cod, tabla: f.tabla, registroId: Number(r.id), puestoId: num(r.puesto_id), fecha, tipo: f.tipo(r), personaId: f.personaId ? num(f.personaId(r)) : null, persona: f.persona ? txt(f.persona(r)) || null : null, resumen: f.resumen(r),
            registradoPorId: f.registra ? num(f.registra(r)) : null, registradoCedula: f.cedula ? txt(f.cedula(r)) || null : null, turno: f.turno ? txt(f.turno(r)) || null : null,
            estado: f.estado ? f.estado(r) : null, modificadoEn: editor?.en ?? null, modificadoPorId: editor?.por ?? null,
        });
    }
    return out;
}

/** Turnos y ausencias: del turno planificado salen el turno, el ingreso, la salida, la ausencia y el puesto no cubierto. */
export function eventosDeMarcas(marcas: any[]): EventoBitacora[] {
    const out: EventoBitacora[] = [];
    for (const m of marcas) {
        const base = { tabla: "c_marca_dia", registroId: Number(m.id), puestoId: num(m.puesto_id), personaId: num(m.empleadoReemplaza_id) ?? num(m.empleadoFijo_id), registradoPorId: num(m.empleadoReemplaza_id) ?? num(m.empleadoFijo_id), turno: turnoLetra(m.tipo_turno) };
        const turno = txt(m.tipo_turno);
        // `hora_inicio` es solo la hora del día: el inicio real del turno es el día de la marca más esa hora.
        const { inicio } = horasDeTurno(m);
        if (inicio) out.push({ ...base, cod: 21, fecha: inicio, tipo: "Turno planificado", resumen: `Turno ${turno || "sin tipo"}: ${hhmm(m.hora_inicio) ?? "?"} a ${hhmm(m.hora_fin) ?? "?"}` });
        if (valida(m.hora_entrada_digitada)) out.push({ ...base, cod: 22, fecha: m.hora_entrada_digitada, tipo: "Ingreso", resumen: `Ingreso al turno ${turno || "sin tipo"}` });
        if (valida(m.hora_salida_digitada)) out.push({ ...base, cod: 23, fecha: m.hora_salida_digitada, tipo: "Salida", resumen: `Salida del turno ${turno || "sin tipo"}` });
        if (txt(m.motivo_ausente)) {
            const f = inicio ?? (valida(m.fecha) ? m.fecha : null);
            if (f) out.push({ ...base, cod: 24, fecha: f, tipo: "Ausencia", resumen: `Ausencia: ${corto(m.motivo_ausente, 120)}` });
        }
        if (m.is_puesto_no_cubierto) {
            const f = inicio ?? (valida(m.fecha) ? m.fecha : null);
            if (f) out.push({ ...base, cod: 25, fecha: f, tipo: "Puesto no cubierto", resumen: `Turno ${turno || "sin tipo"} sin cubrir` });
        }
    }
    return out;
}

type TurnoPlanificado = { puesto_id?: unknown; fecha?: unknown; hora_inicio?: unknown; hora_fin?: unknown; tipo_turno?: unknown };

/**
 * Pone el turno (D, M o N) a los eventos que no lo traen: el del turno planificado del puesto que contiene la hora del evento (`hora_fin` exclusiva).
 * Si ningún turno la contiene, o la contienen dos turnos distintos, queda vacío: no se adivina.
 */
export function asignarTurnos(eventos: EventoBitacora[], marcas: TurnoPlanificado[]): EventoBitacora[] {
    const porPuesto = new Map<number, { desde: number; hasta: number; turno: string }[]>();
    for (const m of marcas) {
        // Solo D, M y N son turnos: un día libre («L») o cualquier otro tipo no sirve para ubicar el turno de un evento.
        const puesto = num(m.puesto_id), turno = turnoLetra(m.tipo_turno);
        const { inicio, fin } = horasDeTurno(m);
        if (!puesto || !turno || !inicio || !fin) continue;
        (porPuesto.get(puesto) ?? porPuesto.set(puesto, []).get(puesto)!).push({ desde: inicio.getTime(), hasta: fin.getTime(), turno });
    }
    return eventos.map((e) => {
        if (e.turno || e.puestoId == null) return e;
        const t = e.fecha.getTime();
        const turnos = new Set((porPuesto.get(e.puestoId) ?? []).filter((x) => t >= x.desde && t < x.hasta).map((x) => x.turno));
        return { ...e, turno: turnos.size === 1 ? [...turnos][0]! : null };
    });
}

/** Fecha y hora de un movimiento de llave (`fecha` y `hora` son dos columnas de tipo fecha-hora). */
const fechaHoraMovimiento = (fecha: unknown, hora: unknown): Date | null => {
    if (!valida(fecha)) return null;
    const h = valida(hora) ? hora.toISOString().slice(11, 19) : "00:00:00";
    const d = new Date(`${fecha.toISOString().slice(0, 10)}T${h}.000Z`);
    return valida(d) ? d : null;
};

async function eventosDeLlaves(db: Db, desde: string, hasta: string, puestoIds?: number[]): Promise<EventoBitacora[]> {
    const out: EventoBitacora[] = [];
    for (const [cod, tabla, padre, fk, tipo, rotulo] of [
        [31, "e_movimiento_llave", "e_llave", "llave_id", "Movimiento de llave", "numero_llave"],
        [32, "e_movimiento_llavero", "e_llavero", "llavero_id", "Uso de llavero", "numero_llavero"],
    ] as const) {
        const fecha = { gte: dia(desde), lt: dia(hasta) };
        const padres = new Map<number, any>();
        let movs: any[];
        if (puestoIds) {
            // El movimiento no tiene puesto: se buscan primero las llaves (o llaveros) del puesto y solo sus movimientos.
            for (const lote of porLotes(puestoIds)) for (const p of await leer(db, padre, { where: { puesto_id: { in: lote } }, select: { id: true, puesto_id: true, [rotulo]: true } })) padres.set(Number(p.id), p);
            movs = [];
            for (const lote of porLotes([...padres.keys()])) movs.push(...(await leer(db, tabla, { where: { fecha, [fk]: { in: lote } } })));
        } else {
            movs = await leer(db, tabla, { where: { fecha } });
            const ids = [...new Set(movs.map((m) => Number(m[fk])).filter(Boolean))];
            for (const lote of porLotes(ids)) for (const p of await leer(db, padre, { where: { id: { in: lote } }, select: { id: true, puesto_id: true, [rotulo]: true } })) padres.set(Number(p.id), p);
        }
        for (const m of movs) {
            const p = padres.get(Number(m[fk]));
            const f = fechaHoraMovimiento(m.fecha, m.hora);
            if (!p || !f) continue;
            // Solo los movimientos de llave tienen la casilla «llave devuelta» (opcional: NULL = no se indicó, y entonces no se dice nada).
            const devuelta = cod === 31 ? textoLlaveDevuelta(m.llave_devuelta) : null;
            out.push({
                cod, tabla, registroId: Number(m.id), puestoId: num(p.puesto_id), fecha: f, tipo, persona: txt(m.nombre_persona_entrega) || null,
                estado: devuelta ? devuelta.replace("Llave ", "").replace(/^./, (c) => c.toUpperCase()) : null,
                resumen: `${tipo === "Uso de llavero" ? "Llavero" : "Llave"} ${txt(p[rotulo])}: entrega ${corto(m.nombre_persona_entrega, 80)}, recibe ${corto(m.nombre_persona_recibe, 80)}${devuelta ? ` · ${devuelta.toLowerCase()}` : ""}`,
            });
        }
    }
    return out;
}

async function eventosDeActividades(db: Db, desde: string, hasta: string, puestoIds?: number[]): Promise<EventoBitacora[]> {
    const rango = { gte: dia(desde), lt: dia(hasta) };
    const aps = new Map<number, any>();
    // Con alcance, primero las actividades asignadas a esos puestos y solo sus marcas.
    if (puestoIds) for (const lote of porLotes(puestoIds)) for (const a of await leer(db, "e_actividades_puesto", { where: { puesto_id: { in: lote } }, select: { id: true, puesto_id: true, actividad_id: true } })) aps.set(Number(a.id), a);
    // La hora de una actividad es la de `marcada_at` (cuando se marcó), no `updated_at` (que cambia al sincronizar o editar). Las filas viejas sin `marcada_at` siguen saliendo por `updated_at`.
    const cuando = { OR: [{ marcada_at: rango }, { marcada_at: null, updated_at: rango }] };
    const select = { id: true, actividad_puesto_id: true, marcada_at: true, updated_at: true, marcada_por: true, registro_tabla: true, registro_id: true };
    const filas: any[] = [];
    if (puestoIds) for (const lote of porLotes([...aps.keys()])) filas.push(...(await leer(db, "e_actividades_puesto_plaza", { where: { marcada: true, actividad_puesto_id: { in: lote }, ...cuando }, select })));
    else filas.push(...(await leer(db, "e_actividades_puesto_plaza", { where: { marcada: true, ...cuando }, select })));
    if (!filas.length) return [];
    if (!puestoIds) {
        const apIds = [...new Set(filas.map((f) => Number(f.actividad_puesto_id)).filter(Boolean))];
        for (const lote of porLotes(apIds)) for (const a of await leer(db, "e_actividades_puesto", { where: { id: { in: lote } }, select: { id: true, puesto_id: true, actividad_id: true } })) aps.set(Number(a.id), a);
    }
    const actIds = [...new Set([...aps.values()].map((a) => Number(a.actividad_id)).filter(Boolean))];
    const acts = new Map<number, any>();
    for (const lote of porLotes(actIds)) for (const a of await leer(db, "e_actividades", { where: { id: { in: lote } }, select: { id: true, nombre_actividad: true, tipo_formulario: true } })) acts.set(Number(a.id), a);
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

/**
 * Actividades esperadas y no cumplidas, una fila por actividad y turno (misma regla que `faltantes` del reporte de cumplimiento: solo turnos que se trabajan,
 * días ya terminados y desde la vigencia). La fila es del momento en que terminó el turno y enlaza a ese turno (`c_marca_dia`).
 */
async function eventosDeActividadesNoCumplidas(db: Db, desde: string, hasta: string, hoy: string, puestoIds?: number[]): Promise<EventoBitacora[]> {
    try {
        const faltantes = await actividadesNoCumplidas(db, { desde, hasta, hoy, puestoIds });
        return faltantes.map((f) => {
            const fecha = f.horaFin ?? f.horaInicio ?? dia(f.dia);
            // Id propio: el turno (hasta 8 cifras) y la actividad (6 cifras) bajo el prefijo 42, que cabe en un entero seguro.
            const unico = Number(`42${f.marcaId}${String(f.actividadPuestoId).padStart(6, "0")}`);
            return {
                cod: 42, tabla: "c_marca_dia", registroId: f.marcaId, idUnico: Number.isSafeInteger(unico) ? unico : undefined, puestoId: f.puestoId, fecha, tipo: "Actividad no cumplida", turno: turnoLetra(f.tipoTurno),
                resumen: `${corto(f.nombre, 160) || "Actividad"} · no se cumplió en el turno ${f.tipoTurno || "sin tipo"}`,
            } as EventoBitacora;
        });
    } catch (e) {
        console.warn("[guardifyReports] bitacora_puesto: actividades no cumplidas", (e as Error)?.message);
        return [];
    }
}

/**
 * Une todos los eventos del periodo `[desde, hasta)` (`hasta` exclusivo, `YYYY-MM-DD`). Con `puestoIds`, cada fuente se lee solo de esos puestos
 * (si son demasiados, se lee todo y el filtro final lo hace `buildBitacoraRows`).
 */
export async function cargarEventos(db: Db, desde: string, hasta: string, puestoIds?: number[], hoy: string = hoyEnZona()): Promise<EventoBitacora[]> {
    const filtro = puestoIds && puestoIds.length <= MAX_PUESTOS_EN_FILTRO ? puestoIds : undefined;
    const rango = { gte: dia(desde), lt: dia(hasta) };
    // Los turnos planificados se leen desde el día anterior: el turno de noche que empezó ayer cubre las primeras horas de hoy. Esas marcas solo sirven para ubicar el turno.
    const diaAnterior = new Date(dia(desde).getTime() - 86400000).toISOString().slice(0, 10);
    const marcasP = marcasDelDia(db as any, { desde: diaAnterior, hasta, ...(filtro ? { puestoIds: filtro } : {}) }).catch((e) => { console.warn("[guardifyReports] bitacora_puesto: marcas", (e as Error)?.message); return [] as any[]; });
    const [marcas, lotes] = await Promise.all([
        marcasP,
        Promise.all([
            ...FUENTES_SIMPLES.map(async (f) => eventosSimples(await leer(db, f.tabla, { where: { [f.campo]: rango, ...(f.activo ? { isActive: true } : {}), ...(filtro ? { puesto_id: { in: filtro } } : {}) }, select: Object.fromEntries(["id", "puesto_id", f.campo, ...f.select].map((c) => [c, true])) }), f)),
            eventosDeLlaves(db, desde, hasta, filtro),
            eventosDeActividades(db, desde, hasta, filtro),
            eventosDeActividadesNoCumplidas(db, desde, hasta, hoy, filtro),
        ]),
    ]);
    const inicio = dia(desde).getTime();
    const delPeriodo = marcas.filter((m: any) => { const f = m.fecha instanceof Date ? m.fecha : new Date(m.fecha); return Number.isNaN(f.getTime()) || f.getTime() >= inicio; });
    return asignarTurnos([...lotes.flat(), ...eventosDeMarcas(delPeriodo)], marcas);
}

/** Arma las filas: alcance, nombres de las personas, ubicación y orden cronológico. */
export async function buildBitacoraRows(db: any, desde: string, hasta: string, scope: ScopeItem[] | null, hoy?: string): Promise<OutRow[]> {
    // Con alcance se resuelven primero sus puestos y se lee solo de ellos; sin alcance (toda la empresa) se lee todo.
    const puestoIds = scope ? await puestosDelAlcance(db, scope) : undefined;
    if (puestoIds && !puestoIds.length) return [];
    const eventos = (await cargarEventos(db, desde, hasta, puestoIds, hoy)).filter((e) => e.puestoId != null);
    if (!eventos.length) return [];
    const hier = await loadPuestoHierarchy(db, [...new Set(eventos.map((e) => e.puestoId as number))]);
    const visibles = eventos.filter((e) => !scope || matchesScope(hier.get(e.puestoId as number) ?? {}, scope));
    if (!visibles.length) return [];
    const empleados = await findByIds<any>(db, "c_empleado", visibles.flatMap((e) => [e.personaId, e.registradoPorId, e.modificadoPorId]), { nombre: true, primer_apellido: true, segundo_apellido: true, cedula: true });
    const nombreDe = (id: number | null | undefined): string | null => (id ? buildNombre(empleados.get(id) ?? {}) || null : null);
    const ubic = await ubicacionTextos(db, visibles.map((e) => hier.get(e.puestoId as number) ?? ({ puesto: e.puestoId } as Hierarchy)));
    return visibles
        .sort((a, b) => a.fecha.getTime() - b.fecha.getTime() || a.cod - b.cod)
        .map((e) => {
            const u = ubic(hier.get(e.puestoId as number) ?? ({ puesto: e.puestoId } as Hierarchy)) as Record<string, string | null>;
            return {
                id: e.idUnico ?? Number(`${e.cod}${e.registroId}`),
                fecha: fmtDt(e.fecha),
                tipo_evento: e.tipo,
                persona: e.persona ?? nombreDe(e.personaId),
                registrado_por: nombreDe(e.registradoPorId),
                registrado_por_cedula: e.registradoCedula ?? (e.registradoPorId ? txt(empleados.get(e.registradoPorId)?.cedula) || null : null),
                turno: e.turno ?? null,
                estado: e.estado ?? null,
                modificado: e.modificadoEn ? fmtDt(e.modificadoEn) : null,
                modificado_por: nombreDe(e.modificadoPorId),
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
    searchKeys: ["resumen", "persona", "registrado_por", "tipo_evento", "puesto"],
    filterKeys: ["tipo_evento", "tabla", "turno", "estado", "registrado_por", "modificado_por", "empresa", "cliente", "division", "contrato", "sucursal", "puesto"],
    sortKeys: ["fecha", "tipo_evento", "persona", "registrado_por", "turno", "tabla", "division", "contrato", "sucursal", "puesto"],
    defaultSort: "fecha",
    async load(db, p) {
        return buildBitacoraRows(db, p.from, p.to, p.scope);
    },
};
