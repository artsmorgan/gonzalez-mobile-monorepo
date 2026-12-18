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

/**
 * Cuántas veces se realizó una actividad «cuando aplica» en el turno actual: las filas marcadas de la plaza desde el ingreso. «Cuando aplica» se puede hacer varias
 * veces, y como la lista solo trae la fila abierta, sin esto se ve siempre sin marcar aunque ya se haya hecho. Se cuenta por la hora en que se marcó (`updated_at`).
 */
export async function vecesRealizadaEnTurno(
    req: NextRequest,
    p: { actividadPuestoId: number; plazaId: number; desde: string },
): Promise<number> {
    const filas = await callDynamicPrisma({
        req,
        data: {
            action: "GET",
            table: "e_actividades_puesto_plaza",
            operation: "findMany",
            where: { actividad_puesto_id: p.actividadPuestoId, plaza_id: p.plazaId, marcada: true, updated_at: { gte: p.desde } },
            select: { id: true },
        },
    });
    return Array.isArray(filas) ? filas.length : 0;
}
