import { prisma } from "../prismaClient";

/**
 * Lectura de personas (#244, F3). Hoy salen de la base de Planillas (`c_empleado`) por Prisma; cuando las personas lleguen de Guardify, se cambia ESTE archivo y
 * no las ~140 lecturas repartidas por el servidor. Las rutas y utilidades piden la persona aquí en vez de leer `prisma.c_empleado` directo
 * (`lecturasDirectas.test.ts` impide que vuelvan a crecer las lecturas directas).
 */
export const empleadoPorId = (id: number) => prisma.c_empleado.findUnique({ where: { id } });
