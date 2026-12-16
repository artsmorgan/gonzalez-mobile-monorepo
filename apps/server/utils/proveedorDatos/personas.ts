import { prisma } from "../prismaClient";

/**
 * Lectura de personas (#244, F3). Hoy salen de la base de Planillas (`c_empleado`) por Prisma; cuando las personas lleguen de Guardify, se cambia ESTE archivo y
 * no las ~140 lecturas repartidas por el servidor. Las rutas y utilidades piden la persona aquí en vez de leer `prisma.c_empleado` directo
 * (`lecturasDirectas.test.ts` impide que vuelvan a crecer las lecturas directas).
 */
export const empleadoPorId = (id: number) => prisma.c_empleado.findUnique({ where: { id } });

/** Personas por lista de ids, con los campos que pida quien llama. */
export const empleadosPorIds = (ids: number[], select?: Record<string, boolean>) =>
    prisma.c_empleado.findMany({ where: { id: { in: ids } }, ...(select ? { select } : {}) });
/** Personas a cargo de un supervisor (por ejemplo, las del ejecutivo de cuenta). */
export const empleadosPorSupervisor = (supervisorId: number) => prisma.c_empleado.findMany({ where: { supervisor_id: supervisorId } });
