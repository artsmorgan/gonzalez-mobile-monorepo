/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Campos que existen en la API dinámica (dynamic-prisma) pero NO en el `schema.prisma` local.
 *
 * El `schema.prisma` de este repo se regenera desde la base real y solo sirve para los tipos; las consultas de los reportes se ejecutan por la API dinámica.
 * `puesto_salida_id` (puesto por el que sale una persona o un vehículo) vive en la API dinámica y no en el esquema local: si el filtro se escribe con ese
 * nombre dentro de un `where` tipado, `next build` falla («does not exist in type …WhereInput») cada vez que el esquema local se regenera.
 * Construir el filtro aquí lo mantiene fuera de la comprobación de tipos, en un solo lugar fácil de buscar.
 */

/**
 * Filtro de puesto de un registro con ingreso y salida: coincide si el puesto es el de ingreso (`puesto_id`) o el de salida (`puesto_salida_id`).
 * Devuelve `any[]` a propósito: se asigna a `where.OR` de cualquier modelo sin que el compilador valide el campo de salida.
 */
export function filtroPuestoIngresoOSalida(puestoIds: readonly number[]): any[] {
    return [{ puesto_id: { in: [...puestoIds] } }, { puesto_salida_id: { in: [...puestoIds] } }];
}
