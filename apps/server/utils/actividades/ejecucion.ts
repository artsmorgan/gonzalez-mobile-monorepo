import type { NextRequest } from "next/server";
import { callDynamicPrisma } from "../callDynamicPrisma";

/**
 * La fila de ejecución de una actividad del puesto para una plaza en el turno actual (`e_actividades_puesto_plaza`), creándola si falta (#240).
 * La usan `getActivities` (al abrir Actividades o marcar el ingreso) y `cumplirActividadesPorFormulario` (al guardar un formulario sin haber abierto Actividades),
 * para que haya UNA sola forma de buscarla y crearla.
 *  - «Cuando aplica»: la fila ABIERTA (sin marcar) de la plaza; no hay ventana de turno.
 *  - Las demás: la creada dentro del turno, desde `desde` (el ingreso real) y, si se indica, hasta `hasta`.
 */
export async function ensureEjecucion(
    req: NextRequest,
    p: { actividadPuestoId: number; plazaId: number; cuandoAplica: boolean; desde?: string | null; hasta?: string | null; ahora: string },
): Promise<any | null> {
    const ventana = p.desde || p.hasta ? { created_at: { ...(p.desde ? { gte: p.desde } : {}), ...(p.hasta ? { lte: p.hasta } : {}) } } : {};
    const existente = await callDynamicPrisma({
        req,
        data: {
            action: "GET",
            table: "e_actividades_puesto_plaza",
            operation: "findFirst",
            where: p.cuandoAplica
                ? { actividad_puesto_id: p.actividadPuestoId, plaza_id: p.plazaId, marcada: false }
                : { actividad_puesto_id: p.actividadPuestoId, plaza_id: p.plazaId, ...ventana },
            orderBy: { id: "desc" },
        },
    });
    if (existente) return existente;
    return callDynamicPrisma({
        req,
        data: {
            action: "POST",
            table: "e_actividades_puesto_plaza",
            data: { actividad_puesto_id: p.actividadPuestoId, plaza_id: p.plazaId, bitacora: "-", articles: null, marcada: false, created_at: p.ahora, updated_at: p.ahora },
        },
    });
}
