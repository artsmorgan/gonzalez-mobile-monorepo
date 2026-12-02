import { findByIds, ubicacionTextos } from "../enrich";
import type { OutRow } from "../listing";
import { fmtDt } from "../mappers";
import { loadPuestoHierarchy, matchesScope, type ScopeItem } from "../scope";
import type { GuardifyReportModule } from "../types";

/**
 * Ejecuciones de actividades sin turno (`ejecuciones_sin_turno`, #238): por actividad y puesto, cuántas ejecuciones MARCADAS en el periodo traen el turno (`marca_id`) y
 * cuántas no. El % de cumplimiento de actividades (`cumplimiento_actividades`) solo cuenta las que traen turno: las marcadas antes de que se guardara no se pueden
 * atribuir a un turno y no cuentan. Este reporte dice cuánto del historial queda fuera, para saber desde cuándo el % es confiable y cuánto pesa lo anterior.
 * Periodo por la hora en que se marcó (`updated_at`). Con el alcance de la estructura que pida Guardify.
 */
const MAX = 200000;

export async function buildEjecucionesSinTurnoRows(db: any, desde: string, hasta: string, scope: ScopeItem[] | null): Promise<OutRow[]> {
    let filas: any[] = [];
    try {
        filas = await db.e_actividades_puesto_plaza.findMany({
            where: { marcada: true, updated_at: { gte: new Date(`${desde}T00:00:00.000Z`), lt: new Date(`${hasta}T00:00:00.000Z`) } },
            select: { id: true, actividad_puesto_id: true, marca_id: true, updated_at: true },
            take: MAX,
        });
    } catch (e) {
        console.warn("[guardifyReports] ejecuciones_sin_turno: no se pudieron leer las ejecuciones (¿migración sin aplicar?)", (e as Error)?.message);
        return [];
    }
    if (!filas.length) return [];
    const ap = await findByIds<any>(db, "e_actividades_puesto", filas.map((f) => f.actividad_puesto_id), { puesto_id: true, actividad_id: true });
    const acts = await findByIds<any>(db, "e_actividades", [...ap.values()].map((a) => a.actividad_id), { nombre_actividad: true, tipo_formulario: true });
    const hier = await loadPuestoHierarchy(db, [...ap.values()].map((a) => Number(a.puesto_id)));

    type Acum = { apId: number; con: number; sin: number; ultima: Date | null };
    const porAp = new Map<number, Acum>();
    for (const f of filas) {
        const apId = Number(f.actividad_puesto_id);
        const a = ap.get(apId);
        if (!a) continue;
        const h = hier.get(Number(a.puesto_id)) ?? { puesto: Number(a.puesto_id) };
        if (scope && !matchesScope(h, scope)) continue;
        const x = porAp.get(apId) ?? { apId, con: 0, sin: 0, ultima: null };
        if (f.marca_id != null && Number(f.marca_id) > 0) x.con++;
        else x.sin++;
        const t = f.updated_at instanceof Date ? f.updated_at : f.updated_at ? new Date(f.updated_at) : null;
        if (t && !Number.isNaN(t.getTime()) && (!x.ultima || t > x.ultima)) x.ultima = t;
        porAp.set(apId, x);
    }
    if (!porAp.size) return [];
    const lista = [...porAp.values()];
    const ubic = await ubicacionTextos(db, lista.map((x) => hier.get(Number(ap.get(x.apId)!.puesto_id)) ?? { puesto: Number(ap.get(x.apId)!.puesto_id) }));
    return lista
        .map((x) => {
            const a = ap.get(x.apId)!;
            const h = hier.get(Number(a.puesto_id)) ?? { puesto: Number(a.puesto_id) };
            const u = ubic(h) as Record<string, string | null>;
            const total = x.con + x.sin;
            return {
                id: x.apId,
                actividad: String(acts.get(Number(a.actividad_id))?.nombre_actividad ?? "").trim() || null,
                tipo_formulario: acts.get(Number(a.actividad_id))?.tipo_formulario ?? null,
                marcadas: total,
                con_turno: x.con,
                sin_turno: x.sin,
                porcentaje_con_turno: total ? Math.round((x.con / total) * 1000) / 10 : null,
                ultima_marcada: fmtDt(x.ultima),
                empresa: u.empresa ?? null,
                cliente: u.cliente ?? null,
                division: u.division ?? null,
                contrato: u.contrato ?? null,
                sucursal: u.sucursal ?? null,
                puesto: u.puesto ?? null,
            } as OutRow;
        })
        .sort((a, b) => Number(b.sin_turno) - Number(a.sin_turno));
}

export const ejecucionesSinTurno: GuardifyReportModule = {
    id: "ejecuciones_sin_turno",
    supportsScope: true,
    searchKeys: ["actividad", "puesto", "sucursal", "contrato"],
    filterKeys: ["division", "empresa", "cliente", "contrato", "sucursal", "puesto", "tipo_formulario"],
    sortKeys: ["actividad", "marcadas", "con_turno", "sin_turno", "porcentaje_con_turno", "ultima_marcada", "division", "contrato", "sucursal", "puesto"],
    defaultSort: "sin_turno",
    async load(db, p) {
        return buildEjecucionesSinTurnoRows(db, p.from, p.to, p.scope);
    },
};
