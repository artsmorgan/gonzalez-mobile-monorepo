import { prisma } from "../prismaClient";

/**
 * Lectura de la estructura (#244, F3): empresa, cliente, división, contrato, sucursal, puesto y plaza. Hoy salen de la base de Planillas (`e_estructura_*`) por Prisma;
 * cuando la jerarquía llegue de Guardify, se cambia ESTE archivo y no las ~470 lecturas repartidas por el servidor
 * (`lecturasDirectas.test.ts` impide que vuelvan a crecer las lecturas directas).
 */
export const empresaPorId = (id: number) => prisma.e_estructura_empresa.findUnique({ where: { id } });
export const clientePorId = (id: number) => prisma.e_estructura_cliente.findUnique({ where: { id } });
export const contratoPorId = (id: number) => prisma.e_estructura_contrato.findUnique({ where: { id } });
export const sucursalPorId = (id: number) => prisma.e_estructura_sucursal.findUnique({ where: { id } });
export const puestoPorId = (id: number) => prisma.e_estructura_puesto.findUnique({ where: { id } });
export const plazaPorId = (id: number) => prisma.e_estructura_plazas.findUnique({ where: { id } });
