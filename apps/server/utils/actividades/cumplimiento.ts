import { ocurreEnDia } from "../actividadFrecuencia";
import { actividadAplicaAlTurno, loadTiposTurnoFromDb } from "../actividadTipoTurno";
import { esCuandoAplica } from "../frecuenciaCuandoAplica";
import { loadPuestoHierarchy, matchesScope, type Hierarchy, type ScopeItem } from "../guardifyReports/scope";
import { marcasDelDia, type MarcaDia } from "../proveedorDatos/marcas";

/**
 * Cumplimiento de actividades según su frecuencia (#238). Una fila por PUESTO y DÍA.
 *  - Esperadas: por cada turno (marca de `c_marca_dia`) del puesto ese día, las actividades del puesto cuya frecuencia ocurre ese día y que aplican al tipo
 *    de turno. «Cuando aplica» no tiene esperado y no cuenta. Se excluyen los turnos de día de excepción y los de ausencia con motivo (supuestos a confirmar
 *    con el cliente: no se espera nada de un turno que no se trabaja).
 *  - Realizadas: ejecuciones marcadas con `marca_id` de ese turno (una por actividad y turno). Las marcadas antes de que existiera `marca_id` no se pueden
 *    atribuir a un turno y no cuentan: el historial anterior al cambio no es confiable.
 */

type Db = { [table: string]: { findMany: (args?: any) => Promise<any[]> } };

export type FilaActividades = {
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

/** Un turno que no se trabaja (día de excepción o ausencia con motivo) no espera actividades. */
export function turnoSeTrabaja(m: Pick<MarcaDia, "is_dia_excepcion" | "motivo_ausente">): boolean {
    return !m.is_dia_excepcion && !String(m.motivo_ausente ?? "").trim();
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
}): FilaActividades[] {
    const porClave = new Map<string, FilaActividades>();
    for (const m of p.marcas) {
        const puestoId = Number(m.puesto_id);
        const dia = ymd(m.fecha);
        if (!puestoId || !/^\d{4}-\d{2}-\d{2}$/.test(dia) || !turnoSeTrabaja(m)) continue;
        const h = p.hier.get(puestoId) ?? { puesto: puestoId };
        if (p.scope && !matchesScope(h, p.scope)) continue;
        const esperadas = esperadasDeTurno(p.actividadesPorPuesto.get(puestoId) ?? [], p.tiposPorActividad, m, dia);
        if (!esperadas.length) continue;
        const hechas = p.realizadasPorMarca.get(Number(m.id)) ?? new Set<number>();
        const realizadas = esperadas.filter((a) => hechas.has(a.actividadPuestoId)).length;
        const clave = `${puestoId}|${dia}`;
        const f: FilaActividades = porClave.get(clave) ?? { puestoId, dia, hier: h, turnos: 0, esperadas: 0, realizadas: 0, cumplidas: 0, estado: "Sin ejecutar" };
        f.turnos += 1;
        f.esperadas += esperadas.length;
        f.realizadas += realizadas;
        f.cumplidas += realizadas;
        porClave.set(clave, f);
    }
    for (const f of porClave.values()) {
        f.estado = f.dia >= p.hoy ? "En curso" : f.realizadas >= f.esperadas ? "Cumplido" : f.realizadas > 0 ? "Parcial" : "Sin ejecutar";
    }
    return [...porClave.values()].sort((a, b) => a.dia.localeCompare(b.dia) || a.puestoId - b.puestoId);
}

/** Carga los datos y arma las filas del rango `[desde, hasta)`. */
export async function calcularCumplimientoActividades(
    db: Db,
    p: { desde: string; hasta: string; hoy: string; scope: ScopeItem[] | null },
): Promise<FilaActividades[]> {
    const marcas = (await marcasDelDia(db as any, { desde: p.desde, hasta: p.hasta })).filter((m) => m.puesto_id && turnoSeTrabaja(m));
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
    return armarFilas({ marcas, hier, scope: p.scope, actividadesPorPuesto, tiposPorActividad, realizadasPorMarca, hoy: p.hoy });
}
