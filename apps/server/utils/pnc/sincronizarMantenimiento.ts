import type { NextRequest } from "next/server";
import { callDynamicPrisma } from "../callDynamicPrisma";

/**
 * Cuando a un registro de mantenimiento (`c_articulo_mantenimiento`) se le registra la acción o la fecha de solución, el PNC que lo originó
 * (`mantenimiento_ids` contiene su id) copia `accion_implementada` y `fecha_solucion`. Nunca lanza: no debe impedir guardar el mantenimiento.
 * Solo toca lo que llegó con valor: no borra lo que el PNC ya tenía.
 */
export function datosPncDeMantenimiento(m: { accion?: unknown; fecha_solucion?: unknown }): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const accion = String(m.accion ?? "").trim();
    if (accion) out.accion_implementada = accion;
    const f = m.fecha_solucion == null || m.fecha_solucion === "" ? null : new Date(m.fecha_solucion as any);
    if (f && !Number.isNaN(f.getTime())) out.fecha_solucion = f.toISOString();
    return out;
}

export async function sincronizarPncDeMantenimiento(req: NextRequest, mantenimientoId: number, m: { accion?: unknown; fecha_solucion?: unknown }): Promise<number> {
    try {
        const data = datosPncDeMantenimiento(m);
        if (!Object.keys(data).length || !(Number(mantenimientoId) > 0)) return 0;
        const pncs = await callDynamicPrisma({ req, data: { action: "GET", table: "c_producto_no_conforme", operation: "findMany", where: { mantenimiento_ids: { contains: `,${Number(mantenimientoId)},` }, isActive: true }, select: { id: true } } as any }) as any;
        let n = 0;
        for (const p of Array.isArray(pncs) ? pncs : []) {
            await callDynamicPrisma({ req, data: { action: "UPDATE", table: "c_producto_no_conforme", operation: "update", where: { id: Number(p.id) }, data, returning: false } as any });
            n++;
        }
        return n;
    } catch (e) {
        console.error("[pnc] no se pudo sincronizar el PNC del mantenimiento", mantenimientoId, e instanceof Error ? e.message : e);
        return 0;
    }
}
