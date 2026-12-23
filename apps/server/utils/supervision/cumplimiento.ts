import { loadPuestoHierarchy, matchesScope, type Hierarchy, type ScopeItem } from "../guardifyReports/scope";
import {
    cumplimientoDe,
    normalizarReglas,
    periodosEnRango,
    reglaDePuesto,
    type Cumplimiento,
    type PeriodoCalendario,
    type ReglaFrecuencia,
} from "./frecuencia";

/**
 * Cumplimiento de la frecuencia de supervisión por puesto y periodo (#235). Lo comparten el reporte `cumplimiento_supervisiones` (el tablero de Guardify) y la
 * regla de PNC automático «Supervisión fuera de frecuencia» (#237). Esperado = la `cantidad` de la regla que le toca al puesto; realizado = checklists de
 * supervisión (`c_checklist_supervision`, activos) de ese puesto con fecha dentro del periodo.
 */

type Db = { [table: string]: { findMany: (args?: any) => Promise<any[]> } };

/** Las reglas activas y válidas. Si la tabla todavía no existe (migración sin aplicar) o la consulta falla, no hay reglas: nada se espera y nada se acusa. */
export async function cargarReglasFrecuencia(db: Db): Promise<ReglaFrecuencia[]> {
    try {
        return normalizarReglas(await db.n_frecuencia_supervision!.findMany({ where: { activo: true } }));
    } catch (e) {
        console.warn("[supervision] frecuencia de supervisión no disponible (¿migración sin aplicar?):", (e as Error)?.message);
        return [];
    }
}

const activo = (p: any) => p?.deleted == null && p?.fecha_inactivacion == null;
const unicos = (xs: unknown[]) => [...new Set(xs.map(Number).filter((n) => Number.isFinite(n) && n > 0))];

/** Los puestos activos a los que aplica alguna regla: los nombrados, los de las sucursales nombradas y los de los contratos nombrados. */
export async function puestosDeReglas(db: Db, reglas: readonly ReglaFrecuencia[]): Promise<number[]> {
    const ids = (nivel: ReglaFrecuencia["nivel"]) => unicos(reglas.filter((r) => r.nivel === nivel).map((r) => r.referencia_id));
    const out = new Set<number>();
    const porPuesto = ids("puesto");
    if (porPuesto.length) for (const p of await db.e_estructura_puesto!.findMany({ where: { id: { in: porPuesto }, deleted: null, fecha_inactivacion: null }, select: { id: true, deleted: true, fecha_inactivacion: true } })) if (activo(p)) out.add(Number(p.id));
    const sucursales = new Set(ids("sucursal"));
    const porContrato = ids("contrato");
    if (porContrato.length) for (const s of await db.e_estructura_sucursal!.findMany({ where: { contrato_id: { in: porContrato } }, select: { id: true, contrato_id: true } })) sucursales.add(Number(s.id));
    if (sucursales.size) for (const p of await db.e_estructura_puesto!.findMany({ where: { sucursal_id: { in: [...sucursales] }, deleted: null, fecha_inactivacion: null }, select: { id: true, sucursal_id: true, deleted: true, fecha_inactivacion: true } })) if (activo(p)) out.add(Number(p.id));
    return [...out];
}

export type FilaCumplimiento = {
    puestoId: number;
    hier: Hierarchy;
    regla: ReglaFrecuencia;
    periodo: PeriodoCalendario;
    cumplimiento: Cumplimiento;
};

/** Cuántos checklists de supervisión tuvo cada puesto en cada día del rango `[desde, hasta)`: `puestoId → (YYYY-MM-DD → cantidad)`. */
async function supervisionesPorDia(db: Db, puestoIds: number[], desde: string, hasta: string): Promise<Map<number, Map<string, number>>> {
    const out = new Map<number, Map<string, number>>();
    for (let i = 0; i < puestoIds.length; i += 500) {
        const filas = await db.c_checklist_supervision!.findMany({
            where: { puesto_id: { in: puestoIds.slice(i, i + 500) }, fecha: { gte: new Date(`${desde}T00:00:00.000Z`), lt: new Date(`${hasta}T00:00:00.000Z`) }, isActive: true },
            select: { puesto_id: true, fecha: true },
        });
        for (const f of filas) {
            const dia = f.fecha instanceof Date ? f.fecha.toISOString().slice(0, 10) : String(f.fecha ?? "").slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) continue;
            const porDia = out.get(Number(f.puesto_id)) ?? out.set(Number(f.puesto_id), new Map()).get(Number(f.puesto_id))!;
            porDia.set(dia, (porDia.get(dia) ?? 0) + 1);
        }
    }
    return out;
}

/**
 * Cumplimiento de cada puesto con regla en los periodos que tocan `[desde, hasta)` (`hasta` exclusivo). `scope` restringe por estructura (null = todo).
 * Un puesto sin regla no aparece. `hoy` (`YYYY-MM-DD`) decide qué periodos ya terminaron.
 */
export async function calcularCumplimiento(db: Db, reglas: readonly ReglaFrecuencia[], p: { desde: string; hasta: string; hoy: string; scope: ScopeItem[] | null }): Promise<FilaCumplimiento[]> {
    if (!reglas.length) return [];
    const puestoIds = await puestosDeReglas(db, reglas);
    if (!puestoIds.length) return [];
    const hier = await loadPuestoHierarchy(db, puestoIds);
    const conRegla: { puestoId: number; hier: Hierarchy; regla: ReglaFrecuencia }[] = [];
    for (const id of puestoIds) {
        const h = hier.get(id) ?? { puesto: id };
        if (p.scope && !matchesScope(h, p.scope)) continue;
        const regla = reglaDePuesto({ puesto: id, corpo: h.corpo, contrato: h.contrato }, reglas);
        if (regla) conRegla.push({ puestoId: id, hier: h, regla });
    }
    if (!conRegla.length) return [];

    const periodosPorTipo = { semanal: periodosEnRango(p.desde, p.hasta, "semanal"), mensual: periodosEnRango(p.desde, p.hasta, "mensual") };
    const todos = [...periodosPorTipo.semanal, ...periodosPorTipo.mensual];
    if (!todos.length) return [];
    const minDesde = todos.reduce((a, x) => (x.desde < a ? x.desde : a), todos[0]!.desde);
    const maxHasta = todos.reduce((a, x) => (x.hasta > a ? x.hasta : a), todos[0]!.hasta);
    const dias = await supervisionesPorDia(db, conRegla.map((c) => c.puestoId), minDesde, maxHasta);

    const filas: FilaCumplimiento[] = [];
    for (const c of conRegla) {
        const porDia = dias.get(c.puestoId) ?? new Map<string, number>();
        for (const periodo of periodosPorTipo[c.regla.periodo]) {
            let realizadas = 0;
            for (const [dia, n] of porDia) if (dia >= periodo.desde && dia < periodo.hasta) realizadas += n;
            filas.push({ puestoId: c.puestoId, hier: c.hier, regla: c.regla, periodo, cumplimiento: cumplimientoDe(c.regla, realizadas, periodo, p.hoy) });
        }
    }
    return filas;
}
