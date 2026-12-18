/**
 * Rol base de una persona en MonitoreApp según su categoría (#243, F2).
 *
 * Hoy el rol sale de la categoría del empleado de Planillas (`pg_categoria_empleado.codigo`, vía la categoría salarial de su plaza). Esa regla estaba COPIADA en cinco sitios
 * (login, check-permissions, getRoleDivision, sendNotification y el reporte de personas y roles). Aquí queda en uno solo; cuando el rol base salga del rol por app de Guardify
 * se cambia únicamente este archivo.
 *  - ADM → ADMINISTRATIVO
 *  - COO y SUP → SUPERVISOR
 *  - cualquier otra categoría (OFI, MIS, OFC, sin categoría…) → OPERATIVO
 */
export type RolBase = "OPERATIVO" | "SUPERVISOR" | "ADMINISTRATIVO";

export const ROL_BASE_POR_DEFECTO: RolBase = "OPERATIVO";

export function rolBaseDeCategoria(codigo: string | null | undefined): RolBase {
    switch (String(codigo ?? "").trim().toUpperCase()) {
        case "ADM":
            return "ADMINISTRATIVO";
        case "COO":
        case "SUP":
            return "SUPERVISOR";
        default:
            return ROL_BASE_POR_DEFECTO;
    }
}
