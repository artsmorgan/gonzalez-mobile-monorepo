import { cargarReglasFrecuencia } from "../../supervision/cumplimiento";
import { reglaDePuesto } from "../../supervision/frecuencia";
import { ubicacionTextos } from "../enrich";
import type { OutRow } from "../listing";
import { loadPuestoHierarchy, matchesScope, type ScopeItem } from "../scope";
import type { GuardifyReportModule } from "../types";

/**
 * Puestos sin frecuencia de supervisión (`puestos_sin_frecuencia`, #235): los puestos ACTIVOS a los que no les aplica ninguna regla (ni por puesto, ni por
 * sucursal, ni por contrato). Esos puestos no salen en el tablero de cumplimiento de supervisiones ni se acusan en el PNC «Supervisión fuera de frecuencia»: sin esta
 * lista, un puesto sin regla es invisible. `supervisiones_periodo` cuenta los checklists de supervisión que tuvo en el periodo pedido: un puesto sin regla
 * pero con supervisiones es un candidato claro a recibir una. Con el alcance de la estructura que pida Guardify.
 */
async function contarSupervisiones(db: any, puestoIds: number[], desde: string, hasta: string): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    if (!puestoIds.length) return out;
    try {
        for (let i = 0; i < puestoIds.length; i += 500) {
            const filas: any[] = await db.c_checklist_supervision.findMany({
                where: { puesto_id: { in: puestoIds.slice(i, i + 500) }, fecha: { gte: new Date(`${desde}T00:00:00.000Z`), lt: new Date(`${hasta}T00:00:00.000Z`) }, isActive: true },
                select: { puesto_id: true },
            });
            for (const f of filas) out.set(Number(f.puesto_id), (out.get(Number(f.puesto_id)) ?? 0) + 1);
        }
    } catch (e) {
        console.warn("[guardifyReports] puestos_sin_frecuencia: no se pudieron contar las supervisiones", (e as Error)?.message);
    }
    return out;
}

export async function buildPuestosSinFrecuenciaRows(db: any, desde: string, hasta: string, scope: ScopeItem[] | null): Promise<OutRow[]> {
    const reglas = await cargarReglasFrecuencia(db);
    const todos: any[] = await db.e_estructura_puesto.findMany({ where: { deleted: null, fecha_inactivacion: null }, select: { id: true } });
    const ids = todos.map((p) => Number(p.id));
    const hier = await loadPuestoHierarchy(db, ids);
    const sinRegla: { id: number; h: any }[] = [];
    for (const id of ids) {
        const h = hier.get(id) ?? { puesto: id };
        if (scope && !matchesScope(h, scope)) continue;
        if (!reglaDePuesto({ puesto: id, corpo: h.corpo, contrato: h.contrato }, reglas)) sinRegla.push({ id, h });
    }
    if (!sinRegla.length) return [];
    const [ubic, conteo] = await Promise.all([ubicacionTextos(db, sinRegla.map((x) => x.h)), contarSupervisiones(db, sinRegla.map((x) => x.id), desde, hasta)]);
    return sinRegla.map(({ id, h }) => {
        const u = ubic(h) as Record<string, string | null>;
        return {
            id,
            empresa: u.empresa ?? null,
            cliente: u.cliente ?? null,
            division: u.division ?? null,
            contrato: u.contrato ?? null,
            sucursal: u.sucursal ?? null,
            puesto: u.puesto ?? null,
            supervisiones_periodo: conteo.get(id) ?? 0,
            motivo: reglas.length === 0 ? "No hay reglas cargadas" : "Ninguna regla le aplica",
        } as OutRow;
    });
}

export const puestosSinFrecuencia: GuardifyReportModule = {
    id: "puestos_sin_frecuencia",
    supportsScope: true,
    searchKeys: ["puesto", "sucursal", "contrato"],
    filterKeys: ["division", "empresa", "cliente", "contrato", "sucursal", "puesto", "motivo"],
    sortKeys: ["division", "contrato", "sucursal", "puesto", "supervisiones_periodo"],
    defaultSort: "puesto",
    async load(db, p) {
        return buildPuestosSinFrecuenciaRows(db, p.from, p.to, p.scope);
    },
};
