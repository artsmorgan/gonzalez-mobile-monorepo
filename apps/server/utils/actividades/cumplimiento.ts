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

/**
 * Un turno espera actividades solo si el empleado puede marcar Ingreso y Salida: no es día libre (tipo «L» o marca sin tipo, hora de inicio ni de fin), ni
 * día de excepción, ni ausencia con motivo.
 */
export function turnoSeTrabaja(m: Pick<MarcaDia, "is_dia_excepcion" | "motivo_ausente"> & Partial<Pick<MarcaDia, "tipo_turno" | "hora_inicio" | "hora_fin">>): boolean {
    if (m.is_dia_excepcion || String(m.motivo_ausente ?? "").trim()) return false;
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

/** Carga los datos y arma las filas del rango `[desde, hasta)`. */
export async function calcularCumplimientoActividades(
    db: Db,
    p: { desde: string; hasta: string; hoy: string; scope: ScopeItem[] | null; desdeVigencia?: string | null },
): Promise<FilaActividades[]> {
    const desdeVigencia = p.desdeVigencia !== undefined ? p.desdeVigencia : await diaDesdeVigencia(db);
    // Sin fecha de despliegue (todavía no se guardó ninguna ejecución con turno) no hay nada que medir.
    if (!desdeVigencia) return [];
    const marcas =(await marcasDelDia(db as any, { desde: p.desde, hasta: p.hasta })).filter((m) => m.puesto_id && turnoSeTrabaja(m));
    if (!marcas.length) return [];
    const puestoIds = [...new Set(marcas.map((m) => Number(m.puesto_id)))];
    const hier = await loadPuestoHierarchy(db as any, puestoIds);

    const aps: any[] = [];
    for (let i = 0; i < puestoIds.length; i += 500) {
        aps.push(...(await db.e_actividades_puesto!.findMany({ where: { puesto_id: { in: puestoIds.slice(i, i + 500) } }, select: { id: true, puesto_id: true, actividad_id: true } })));
    }
    const ids = [...new Set(aps.map((ap) => Number(ap.actividad_id)))];
    const acts = new Map<number, any>();
    for (let i = 0; i < ids.length; i += 500) {
        const filas = await db.e_actividades!.findMany({ where: { id: { in: ids.slice(i, i + 500) } }, select: { id: true, frecuencia: true, fecha_inicio: true, fecha_fin: true, tipo_turno: true } });
        for (const a of filas) acts.set(Number(a.id), a);
    }
    const actividadesPorPuesto = new Map<number, ActividadDePuesto[]>();
    for (const ap of aps) {
        const a = acts.get(Number(ap.actividad_id));
        if (!a) continue;
        const lista = actividadesPorPuesto.get(Number(ap.puesto_id)) ?? [];
        lista.push({ actividadPuestoId: Number(ap.id), actividadId: Number(a.id), frecuencia: String(a.frecuencia ?? ""), fechaInicio: a.fecha_inicio, fechaFin: a.fecha_fin ?? null, tipoTurno: a.tipo_turno ?? null });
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
    return armarFilas({ marcas, hier, scope: p.scope, actividadesPorPuesto, tiposPorActividad, realizadasPorMarca, hoy: p.hoy, desdeVigencia });
}
