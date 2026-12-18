import { ocurreEnDia } from "../actividadFrecuencia";
import { actividadAplicaAlTurno, loadTiposTurnoFromDb } from "../actividadTipoTurno";
import { esCuandoAplica } from "../frecuenciaCuandoAplica";
import { loadPuestoHierarchy, matchesScope, type Hierarchy, type ScopeItem } from "../guardifyReports/scope";
import { marcaSinDatos } from "../marcasDelDia";
import { marcasDelDia, type MarcaDia } from "../proveedorDatos/marcas";

/**
 * Cumplimiento de actividades según su frecuencia (#238). Una fila por PLAZA y DÍA (decisión del cliente; una marca sin plaza se agrupa por puesto).
 *  - Esperadas: por cada turno (marca de `c_marca_dia`) de la plaza ese día, las actividades del puesto cuya frecuencia ocurre ese día y que aplican al tipo
 *    de turno. «Cuando aplica» no tiene esperado y no cuenta. Solo cuentan los turnos en los que el empleado puede marcar Ingreso y Salida (decisión del
 *    cliente): se excluyen los días libres (tipo «L» o marca sin datos), los de día de excepción y los de ausencia con motivo.
 *  - Realizadas: ejecuciones marcadas con `marca_id` de ese turno (una por actividad y turno), a mano o al llenar un formulario: cuentan igual (decisión del
 *    cliente). Las marcadas antes de que existiera `marca_id` no se pueden atribuir a un turno y no cuentan.
 *  - Desde cuándo: el % se calcula a partir de la fecha del despliegue (decisión del cliente): `desdeVigencia`, que el reporte toma de la variable de entorno
 *    `CUMPLIMIENTO_ACTIVIDADES_DESDE` (AAAA-MM-DD) o, si no está, del día de la primera ejecución guardada con turno. Antes de esa fecha no hay filas.
 */

type Db = { [table: string]: { findMany: (args?: any) => Promise<any[]> } };

export type FilaActividades = {
    /** Plaza del turno (0 si la marca no trae plaza: se agrupa por puesto). */
    plazaId: number;
    puestoId: number;
    dia: string;
    hier: Hierarchy;
    turnos: number;
    esperadas: number;
    realizadas: number;
    cumplidas: number;
    estado: "Cumplido" | "Parcial" | "Sin ejecutar" | "En curso";
};

const ymd = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? "")).slice(0, 10);

/** `motivo_ausente` que NO es una ausencia: una tardía (`TARD`) es una entrada tarde, la persona sí trabajó el turno (#238). */
const esMotivoTardia = (motivo: unknown) => /^tard/i.test(String(motivo ?? "").trim());
/** ¿El turno trae un motivo de ausencia real? (vacío o tardía = no). */
export const tieneMotivoDeAusencia = (motivo: unknown) => !!String(motivo ?? "").trim() && !esMotivoTardia(motivo);

/**
 * Un turno espera actividades solo si el empleado puede marcar Ingreso y Salida: no es día libre (tipo «L» o marca sin tipo, hora de inicio ni de fin), ni
 * día de excepción, ni ausencia con motivo.
 */
export function turnoSeTrabaja(m: Pick<MarcaDia, "is_dia_excepcion" | "motivo_ausente"> & Partial<Pick<MarcaDia, "tipo_turno" | "hora_inicio" | "hora_fin">>): boolean {
    if (m.is_dia_excepcion || tieneMotivoDeAusencia(m.motivo_ausente)) return false;
    if (String(m.tipo_turno ?? "").trim().toUpperCase() === "L") return false;
    // Una marca sin datos es un día libre. Si el llamador no manda ninguno de estos campos, solo se aplican las reglas de arriba.
    const traeCampos = "tipo_turno" in m || "hora_inicio" in m || "hora_fin" in m;
    return !(traeCampos && marcaSinDatos(m));
}

export type ActividadDePuesto = {
    actividadPuestoId: number;
    actividadId: number;
    frecuencia: string;
    fechaInicio: Date | string;
    fechaFin: Date | string | null;
    tipoTurno: string | null;
    /** Nombre de la actividad (solo para mostrarlo en listas; no interviene en el cálculo). */
    nombre?: string | null;
};

/** Las actividades que se esperan en un turno (marca) del día. */
export function esperadasDeTurno(
    acts: readonly ActividadDePuesto[],
    tiposPorActividad: Map<number, string[]>,
    marca: Pick<MarcaDia, "tipo_turno">,
    dia: string,
): ActividadDePuesto[] {
    return acts.filter(
        (a) =>
            !esCuandoAplica(a.frecuencia) &&
            actividadAplicaAlTurno(tiposPorActividad.get(a.actividadId) ?? [], a.tipoTurno, marca.tipo_turno) &&
            ocurreEnDia({ fechaInicio: a.fechaInicio, fechaFin: a.fechaFin, frecuencia: a.frecuencia, dia }),
    );
}

/** Núcleo puro: arma las filas con datos ya cargados. `realizadasPorMarca`: marca → ids de `e_actividades_puesto` marcadas en ese turno. */
export function armarFilas(p: {
    marcas: readonly MarcaDia[];
    hier: Map<number, Hierarchy>;
    scope: ScopeItem[] | null;
    actividadesPorPuesto: Map<number, ActividadDePuesto[]>;
    tiposPorActividad: Map<number, string[]>;
    realizadasPorMarca: Map<number, Set<number>>;
    hoy: string;
    /** Primer día que cuenta (`AAAA-MM-DD`); los anteriores no generan filas. `null`: sin tope. */
    desdeVigencia?: string | null;
}): FilaActividades[] {
    const porClave = new Map<string, FilaActividades>();
    for (const m of p.marcas) {
        const puestoId = Number(m.puesto_id);
        const dia = ymd(m.fecha);
        if (!puestoId || !/^\d{4}-\d{2}-\d{2}$/.test(dia) || !turnoSeTrabaja(m)) continue;
        if (p.desdeVigencia && dia < p.desdeVigencia) continue;
        const plazaId = Number(m.plaza_id) || 0;
        const h = p.hier.get(puestoId) ?? { puesto: puestoId };
        if (p.scope && !matchesScope(h, p.scope)) continue;
        const esperadas = esperadasDeTurno(p.actividadesPorPuesto.get(puestoId) ?? [], p.tiposPorActividad, m, dia);
        if (!esperadas.length) continue;
        const hechas = p.realizadasPorMarca.get(Number(m.id)) ?? new Set<number>();
        const realizadas = esperadas.filter((a) => hechas.has(a.actividadPuestoId)).length;
        const clave = `${plazaId || `p${puestoId}`}|${dia}`;
        const f: FilaActividades = porClave.get(clave) ?? { plazaId, puestoId, dia, hier: h, turnos: 0, esperadas: 0, realizadas: 0, cumplidas: 0, estado: "Sin ejecutar" };
        f.turnos += 1;
        f.esperadas += esperadas.length;
        f.realizadas += realizadas;
        f.cumplidas += realizadas;
        porClave.set(clave, f);
    }
    for (const f of porClave.values()) {
        f.estado = f.dia >= p.hoy ? "En curso" : f.realizadas >= f.esperadas ? "Cumplido" : f.realizadas > 0 ? "Parcial" : "Sin ejecutar";
    }
    return [...porClave.values()].sort((a, b) => a.dia.localeCompare(b.dia) || a.puestoId - b.puestoId || a.plazaId - b.plazaId);
}

const DIA_MS = 86_400_000;
const comoFecha = (v: unknown): Date | null => {
    if (v == null || v === "") return null;
    const d = v instanceof Date ? v : new Date(String(v));
    return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Cuándo empieza y termina un turno (`c_marca_dia`): el día está en `fecha` y `hora_inicio` / `hora_fin` son SOLO la hora del día (guardada con fecha 1970-01-01,
 * en hora de pared, así que se leen con los getters UTC). Si el fin queda antes del inicio, el turno cruza la medianoche y termina al día siguiente.
 */
export function horasDeTurno(m: { fecha?: unknown; hora_inicio?: unknown; hora_fin?: unknown }): { inicio: Date | null; fin: Date | null } {
    const f = comoFecha(m.fecha);
    const juntar = (hora: unknown): Date | null => {
        const h = comoFecha(hora);
        if (!h) return null;
        return f ? new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate(), h.getUTCHours(), h.getUTCMinutes(), h.getUTCSeconds())) : h;
    };
    const inicio = juntar(m.hora_inicio);
    let fin = juntar(m.hora_fin);
    if (inicio && fin && fin.getTime() <= inicio.getTime()) fin = new Date(fin.getTime() + DIA_MS);
    return { inicio, fin };
}

export type ActividadFaltante = {
    marcaId: number;
    puestoId: number;
    plazaId: number;
    dia: string;
    tipoTurno: string;
    horaInicio: Date | null;
    horaFin: Date | null;
    actividadPuestoId: number;
    actividadId: number;
    nombre: string | null;
};

type DatosCumplimiento = Pick<Parameters<typeof armarFilas>[0], "marcas" | "actividadesPorPuesto" | "tiposPorActividad" | "realizadasPorMarca" | "hoy" | "desdeVigencia">;

/**
 * Las actividades esperadas y NO realizadas de cada turno, una por una (la misma regla que `armarFilas`, que solo cuenta cuántas). Solo días que ya terminaron
 * (antes de `hoy`) y desde la vigencia; el día de hoy está en curso y no se acusa nada.
 */
export function faltantesDeMarcas(p: DatosCumplimiento): ActividadFaltante[] {
    const out: ActividadFaltante[] = [];
    for (const m of p.marcas) {
        const puestoId = Number(m.puesto_id);
        const dia = ymd(m.fecha);
        if (!puestoId || !/^\d{4}-\d{2}-\d{2}$/.test(dia) || !turnoSeTrabaja(m) || dia >= p.hoy) continue;
        if (p.desdeVigencia && dia < p.desdeVigencia) continue;
        const hechas = p.realizadasPorMarca.get(Number(m.id)) ?? new Set<number>();
        const { inicio, fin } = horasDeTurno(m);
        for (const a of esperadasDeTurno(p.actividadesPorPuesto.get(puestoId) ?? [], p.tiposPorActividad, m, dia)) {
            if (hechas.has(a.actividadPuestoId)) continue;
            out.push({ marcaId: Number(m.id), puestoId, plazaId: Number(m.plaza_id) || 0, dia, tipoTurno: String(m.tipo_turno ?? "").trim(), horaInicio: inicio, horaFin: fin, actividadPuestoId: a.actividadPuestoId, actividadId: a.actividadId, nombre: a.nombre ?? null });
        }
    }
    return out;
}

/**
 * Primer día que cuenta para el %: la variable de entorno `CUMPLIMIENTO_ACTIVIDADES_DESDE` (AAAA-MM-DD) si es válida; si no, el día de la primera
 * ejecución guardada con turno (`marca_id`), que es cuando empezó a poder atribuirse. `null` si todavía no hay ninguna.
 */
export async function diaDesdeVigencia(db: Db, env: Record<string, string | undefined> = process.env): Promise<string | null> {
    const manual = String(env.CUMPLIMIENTO_ACTIVIDADES_DESDE ?? "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(manual)) return manual;
    const primera = await db.e_actividades_puesto_plaza!.findMany({ where: { marca_id: { not: null } }, orderBy: { created_at: "asc" }, take: 1, select: { created_at: true } });
    return primera.length ? ymd(primera[0].created_at) : null;
}

/** Carga los datos del cálculo para el rango `[desde, hasta)` (con `puestoIds`, solo de esos puestos). */
async function cargarDatosCumplimiento(db: Db, p: { desde: string; hasta: string; puestoIds?: number[] }) {
    const marcas = (await marcasDelDia(db as any, { desde: p.desde, hasta: p.hasta, ...(p.puestoIds ? { puestoIds: p.puestoIds } : {}) })).filter((m) => m.puesto_id && turnoSeTrabaja(m));
    if (!marcas.length) return null;
    const puestoIds = [...new Set(marcas.map((m) => Number(m.puesto_id)))];
    const hier = await loadPuestoHierarchy(db as any, puestoIds);

    const aps: any[] = [];
    for (let i = 0; i < puestoIds.length; i += 500) {
        aps.push(...(await db.e_actividades_puesto!.findMany({ where: { puesto_id: { in: puestoIds.slice(i, i + 500) } }, select: { id: true, puesto_id: true, actividad_id: true } })));
    }
    const ids = [...new Set(aps.map((ap) => Number(ap.actividad_id)))];
    const acts = new Map<number, any>();
    for (let i = 0; i < ids.length; i += 500) {
        const filas = await db.e_actividades!.findMany({ where: { id: { in: ids.slice(i, i + 500) } }, select: { id: true, nombre_actividad: true, frecuencia: true, fecha_inicio: true, fecha_fin: true, tipo_turno: true } });
        for (const a of filas) acts.set(Number(a.id), a);
    }
    const actividadesPorPuesto = new Map<number, ActividadDePuesto[]>();
    for (const ap of aps) {
        const a = acts.get(Number(ap.actividad_id));
        if (!a) continue;
        const lista = actividadesPorPuesto.get(Number(ap.puesto_id)) ?? [];
        lista.push({ actividadPuestoId: Number(ap.id), actividadId: Number(a.id), frecuencia: String(a.frecuencia ?? ""), fechaInicio: a.fecha_inicio, fechaFin: a.fecha_fin ?? null, tipoTurno: a.tipo_turno ?? null, nombre: a.nombre_actividad ?? null });
        actividadesPorPuesto.set(Number(ap.puesto_id), lista);
    }
    const tiposPorActividad = (await loadTiposTurnoFromDb(db, ids)) as Map<number, string[]>;

    const realizadasPorMarca = new Map<number, Set<number>>();
    const marcaIds = marcas.map((m) => Number(m.id));
    for (let i = 0; i < marcaIds.length; i += 500) {
        const filas = await db.e_actividades_puesto_plaza!.findMany({
            where: { marca_id: { in: marcaIds.slice(i, i + 500) }, marcada: true },
            select: { marca_id: true, actividad_puesto_id: true },
        });
        for (const f of filas) {
            const marca = Number(f.marca_id);
            const s = realizadasPorMarca.get(marca) ?? new Set<number>();
            s.add(Number(f.actividad_puesto_id));
            realizadasPorMarca.set(marca, s);
        }
    }
    return { marcas, hier, actividadesPorPuesto, tiposPorActividad, realizadasPorMarca };
}

/** Carga los datos y arma las filas del rango `[desde, hasta)`. */
export async function calcularCumplimientoActividades(
    db: Db,
    p: { desde: string; hasta: string; hoy: string; scope: ScopeItem[] | null; desdeVigencia?: string | null },
): Promise<FilaActividades[]> {
    const desdeVigencia = p.desdeVigencia !== undefined ? p.desdeVigencia : await diaDesdeVigencia(db);
    // Sin fecha de despliegue (todavía no se guardó ninguna ejecución con turno) no hay nada que medir.
    if (!desdeVigencia) return [];
    const datos = await cargarDatosCumplimiento(db, p);
    if (!datos) return [];
    return armarFilas({ ...datos, scope: p.scope, hoy: p.hoy, desdeVigencia });
}

/** Las actividades esperadas y no realizadas, una por una, del rango `[desde, hasta)` (con `puestoIds`, solo de esos puestos). Mismas reglas que el reporte de cumplimiento. */
export async function actividadesNoCumplidas(db: Db, p: { desde: string; hasta: string; hoy: string; puestoIds?: number[]; desdeVigencia?: string | null }): Promise<ActividadFaltante[]> {
    const desdeVigencia = p.desdeVigencia !== undefined ? p.desdeVigencia : await diaDesdeVigencia(db);
    if (!desdeVigencia) return [];
    const datos = await cargarDatosCumplimiento(db, p);
    return datos ? faltantesDeMarcas({ ...datos, hoy: p.hoy, desdeVigencia }) : [];
}

/**
 * Diagnóstico (`?debug=1` en el reporte): explica paso a paso qué ve el servidor para una plaza (o para los primeros turnos del periodo) y por qué un turno
 * genera o no una fila: variable de vigencia, turnos del periodo, motivo de descarte de cada turno, actividades del puesto (cuáles se esperan y por qué)
 * y qué devuelve la lectura de ejecuciones marcadas. Solo lectura; no cambia el cálculo del reporte.
 */
export async function diagnosticarCumplimientoActividades(
    db: Db,
    p: { desde: string; hasta: string; hoy: string; plazaId: number | null; env?: Record<string, string | undefined> },
) {
    const env = p.env ?? process.env;
    const crudo = String(env.CUMPLIMIENTO_ACTIVIDADES_DESDE ?? "").trim();
    const out: Record<string, unknown> = { parametros: { desde: p.desde, hasta: p.hasta, hoy: p.hoy, plaza_id: p.plazaId } };
    let desdeVigencia: string | null = null;
    try { desdeVigencia = await diaDesdeVigencia(db, env); } catch (e) { out.error_vigencia = e instanceof Error ? e.message : String(e); }
    out.vigencia = { variable: crudo || null, variable_valida: /^\d{4}-\d{2}-\d{2}$/.test(crudo), desde_vigencia: desdeVigencia };

    const todas = await marcasDelDia(db as any, { desde: p.desde, hasta: p.hasta });
    out.turnos_en_periodo = todas.length;
    out.plazas_con_turno_muestra = [...new Set(todas.map((m) => Number(m.plaza_id)))].slice(0, 30);
    const marcas = (p.plazaId != null ? todas.filter((m) => Number(m.plaza_id) === p.plazaId) : todas).slice(0, 20);
    out.turnos_analizados = marcas.length;
    if (p.plazaId != null && !marcas.length) out.aviso = `No hay ningún turno (c_marca_dia) de la plaza ${p.plazaId} con fecha en [${p.desde}, ${p.hasta}).`;

    const motivoDescarte = (m: MarcaDia, dia: string): string | null => {
        if (!Number(m.puesto_id)) return "el turno no tiene puesto";
        if (m.is_dia_excepcion) return "día de excepción";
        if (tieneMotivoDeAusencia(m.motivo_ausente)) return `ausencia con motivo («${String(m.motivo_ausente).trim()}»)`;
        if (String(m.tipo_turno ?? "").trim().toUpperCase() === "L") return "día libre (tipo L)";
        if (marcaSinDatos(m)) return "marca sin datos (sin tipo de turno, hora de inicio ni de fin): se trata como día libre";
        if (desdeVigencia && dia < desdeVigencia) return `anterior a la vigencia (${desdeVigencia})`;
        if (!desdeVigencia) return "sin fecha de vigencia (ni variable ni ejecuciones con turno): el reporte sale vacío";
        return null;
    };

    const aptos = marcas.filter((m) => motivoDescarte(m, ymd(m.fecha)) === null);
    const puestoIds = [...new Set(aptos.map((m) => Number(m.puesto_id)))];
    const aps = puestoIds.length ? await db.e_actividades_puesto!.findMany({ where: { puesto_id: { in: puestoIds } }, select: { id: true, puesto_id: true, actividad_id: true } }) : [];
    const actIds = [...new Set(aps.map((ap: any) => Number(ap.actividad_id)))];
    const acts = new Map<number, any>();
    if (actIds.length) for (const a of await db.e_actividades!.findMany({ where: { id: { in: actIds } }, select: { id: true, frecuencia: true, fecha_inicio: true, fecha_fin: true, tipo_turno: true } })) acts.set(Number(a.id), a);
    const tipos = (actIds.length ? await loadTiposTurnoFromDb(db, actIds) : new Map()) as Map<number, string[]>;

    // Lectura de las ejecuciones marcadas tal como la hace el reporte (más lo que hay de la plaza), para ver si `marca_id` llega.
    const marcaIds = marcas.map((m) => Number(m.id));
    const lectura: Record<string, unknown> = {};
    try {
        const porMarca = marcaIds.length ? await db.e_actividades_puesto_plaza!.findMany({ where: { marca_id: { in: marcaIds }, marcada: true }, select: { id: true, marca_id: true, actividad_puesto_id: true } }) : [];
        lectura.marcadas_con_marca_id = { filas: porMarca.length, detalle: porMarca.slice(0, 50) };
        if (p.plazaId != null) {
            const deLaPlaza = await db.e_actividades_puesto_plaza!.findMany({ where: { plaza_id: p.plazaId, marcada: true }, orderBy: { id: "desc" }, take: 30, select: { id: true, actividad_puesto_id: true, marca_id: true, marcada_at: true } });
            lectura.ultimas_marcadas_de_la_plaza = deLaPlaza;
        }
    } catch (e) {
        lectura.error = e instanceof Error ? e.message : String(e);
    }
    out.lectura_ejecuciones = lectura;
    const hechas = new Set<string>(((lectura.marcadas_con_marca_id as any)?.detalle ?? []).map((f: any) => `${Number(f.marca_id)}|${Number(f.actividad_puesto_id)}`));

    out.turnos = marcas.map((m) => {
        const dia = ymd(m.fecha);
        const descarte = motivoDescarte(m, dia);
        const base = { marca_id: Number(m.id), plaza_id: Number(m.plaza_id), puesto_id: Number(m.puesto_id), fecha: dia, tipo_turno: m.tipo_turno ?? null, hora_inicio: m.hora_inicio ?? null, hora_fin: m.hora_fin ?? null };
        if (descarte) return { ...base, genera_fila: false, motivo: descarte };
        const actividades = aps.filter((ap: any) => Number(ap.puesto_id) === Number(m.puesto_id)).map((ap: any) => {
            const a = acts.get(Number(ap.actividad_id));
            if (!a) return { actividad_puesto_id: Number(ap.id), actividad_id: Number(ap.actividad_id), esperada: false, motivo: "la actividad no existe" };
            const cuando = esCuandoAplica(String(a.frecuencia ?? ""));
            const turnoOk = actividadAplicaAlTurno(tipos.get(Number(a.id)) ?? [], a.tipo_turno ?? null, m.tipo_turno);
            const ocurre = ocurreEnDia({ fechaInicio: a.fecha_inicio, fechaFin: a.fecha_fin ?? null, frecuencia: String(a.frecuencia ?? ""), dia });
            const esperada = !cuando && turnoOk && ocurre;
            return {
                actividad_puesto_id: Number(ap.id), actividad_id: Number(a.id), frecuencia: a.frecuencia, tipo_turno_actividad: a.tipo_turno ?? null, tipos_turno: tipos.get(Number(a.id)) ?? [],
                cuando_aplica: cuando, aplica_al_turno: turnoOk, ocurre_ese_dia: ocurre, esperada,
                realizada: esperada ? hechas.has(`${Number(m.id)}|${Number(ap.id)}`) : null,
                motivo: esperada ? null : cuando ? "«Cuando aplica» no cuenta" : !turnoOk ? "no aplica al tipo de turno" : "su frecuencia o vigencia no cae ese día",
            };
        });
        const esperadas = actividades.filter((x) => x.esperada);
        return { ...base, genera_fila: esperadas.length > 0, motivo: esperadas.length ? null : "ninguna actividad del puesto se espera en este turno", esperadas: esperadas.length, realizadas: esperadas.filter((x) => x.realizada).length, actividades };
    });
    return out;
}
