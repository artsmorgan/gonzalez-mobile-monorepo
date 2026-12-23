/**
 * Qué productos no conformes devuelve el listado. Módulo puro (sin base de datos) para probarlo.
 *
 * Se asignan al puesto y al ejecutivo de cuenta de su sucursal (el mismo criterio de las solicitudes de permiso, ver `permitVisibilidad.ts`):
 *   - los del puesto indicado (el de la jerarquía elegida o el de la marca actual); sin puesto, los de toda la sucursal;
 *   - y, si la persona es ejecutivo de cuenta (su id, o el de su `supervisor_id`, coincide con `ejecutivo_cuenta`), los que tiene asignados, de cualquier sucursal.
 */
export type PncVisibilityInput = { corpoId: number; puestoId: number | null; empleadoId: number; supervisorId: number | null };

export function pncVisibilityWhere({ corpoId, puestoId, empleadoId, supervisorId }: PncVisibilityInput): Record<string, unknown> {
    const delPuesto: Record<string, unknown> = puestoId && puestoId > 0 ? { corpo_id: corpoId, puesto_id: puestoId } : { corpo_id: corpoId };
    const ejecutivos = [empleadoId, supervisorId].filter((n): n is number => Number.isInteger(n) && (n as number) > 0);
    const ramas = [delPuesto, ...(ejecutivos.length ? [{ ejecutivo_cuenta: { in: [...new Set(ejecutivos)] } }] : [])];
    return { isActive: true, ...(ramas.length > 1 ? { OR: ramas } : delPuesto) };
}
