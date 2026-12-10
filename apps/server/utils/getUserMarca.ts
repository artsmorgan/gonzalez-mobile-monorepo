import { NextRequest } from "next/server";

import { callDynamicPrisma } from "./callDynamicPrisma";
import { getMonitoringPreviousMinutes } from "./getMonitoringPreviousMinutes";
import { prisma } from "./prismaClient";
import { aPared, fechaHoraPared } from "./zonaHoraria";

export async function getUserMarca(req: NextRequest, id: number) {
    try {
        const now = aPared(new Date());
        const monitoringPreviousMinutes = await getMonitoringPreviousMinutes(req);
        const nowPlusMonitoringWindow = new Date(now.getTime() + monitoringPreviousMinutes * 60 * 1000);

        // Paso 1: Buscar si existe un registro dentro de la ventana previa al inicio
        const proximo = await prisma.c_marca_dia.findFirst({
            where: {
                empleadoFijo_id: id,
                OR: [
                    {
                            fecha: {
                                gt: now, // fecha futura
                            },
                        },
                        {
                            fecha: {
                                equals: new Date(now.toISOString().split("T")[0]),
                            },
                            hora_inicio: {
                                gte: new Date("1970-01-01T" + now.toISOString().slice(11, 19) + "Z"),
                            },
                        },
                    ],
                },
                orderBy: { fecha: "asc", hora_inicio: "asc" },
        });

        console.log("Primer paso");

        // Si existe uno futuro, validar si está dentro del rango configurado
        if (proximo) {
            // Convertimos la fecha + hora_inicio en un solo Date
            const proximoDateTime = fechaHoraPared(proximo.fecha, proximo.hora_inicio);

            if (proximoDateTime <= nowPlusMonitoringWindow) {
                return proximo;
            }
        }

        // Paso 2: Si no hay ninguno dentro de la ventana, tomar el último anterior
        const ultimo = await prisma.c_marca_dia.findFirst({
            where: {
                empleadoFijo_id: id,
                OR: [
                        {
                            fecha: {
                                lt: now, // fecha pasada
                            },
                        },
                        {
                            fecha: {
                                equals: new Date(now.toISOString().split("T")[0]),
                            },
                            hora_inicio: {
                                lt: new Date("1970-01-01T" + now.toISOString().slice(11, 19) + "Z"),
                            },
                        },
                    ],
            },
            orderBy: { fecha: "desc", hora_inicio: "desc" },
        });

        console.log("Segundo paso");

        if (!ultimo) {
            return null;
        }

        return ultimo;
    } catch (error) {
        console.error("Error al obtener la marca del usuario", error);
        return null;
    }
}