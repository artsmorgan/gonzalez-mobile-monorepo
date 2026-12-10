import { NextRequest, NextResponse } from "next/server";

import { prisma } from "../../../../utils/prismaClient";
import { verifyAccessTokenByApi } from "../../../../utils/verifyAccessTokenByApi";
import { reportError } from "../../../../utils/reportError";
import { aPared, fechaHoraPared } from "../../../../utils/zonaHoraria";

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    try {
        const { valid, expired, message } = await verifyAccessTokenByApi(req);

        if (!valid) { return NextResponse.json({ status: false, expired: expired, message: message }, { status: expired ? 401 : 403 }); }

        const resolvedParams = await context.params;

        const id = parseInt(resolvedParams.id);

        const marcaDia = await prisma.c_marca_dia.findUnique({ where: { id } });

        if (!marcaDia) {
            await reportError(req, "api/lunch-time/[id]", "GET", 404, "Marca no encontrada");
            return NextResponse.json({ message: "Marca no encontrada" }, { status: 404 });
        }

        if (!marcaDia.empleadoFijo_id) {
            await reportError(req, "api/lunch-time/[id]", "GET", 404, "Empleado no encontrado");
            return NextResponse.json(
                { status: false, message: "Empleado no encontrado" },
                { status: 404 }
            );
        }

        const now = aPared(new Date());
        const nowPlus15 = new Date(now.getTime() + 15 * 60 * 1000);
        const currentDate = new Date(now.toISOString().split("T")[0]);
        const currentTime = new Date("1970-01-01T" + now.toISOString().slice(11, 19) + "Z");

        const proximo = await prisma.c_marca_dia.findFirst({
            where: {
                empleadoFijo_id: marcaDia.empleadoFijo_id,
                OR: [
                    { fecha: { gt: now } },
                    { fecha: { equals: currentDate }, hora_inicio: { gte: currentTime } },
                ],
            },
            orderBy: [{ fecha: "asc" }, { hora_inicio: "asc" }],
        });

        let last_marca = null;
        if (proximo) {
            const proximoDateTime = fechaHoraPared(proximo.fecha, proximo.hora_inicio);
            if (proximoDateTime <= nowPlus15) {
                last_marca = proximo;
            }
        }

        if (!last_marca) {
            last_marca = await prisma.c_marca_dia.findFirst({
                where: {
                    empleadoFijo_id: marcaDia.empleadoFijo_id,
                    OR: [
                        { fecha: { lt: now } },
                        { fecha: { equals: currentDate }, hora_inicio: { lt: currentTime } },
                    ],
                },
                orderBy: [{ fecha: "desc" }, { hora_inicio: "desc" }],
            });
        }

        if (!last_marca) {
            await reportError(req, "api/lunch-time/[id]", "GET", 404, "No se encontró la última marca");
            return NextResponse.json({ message: "No se encontró la última marca" }, { status: 404 });
        }

        const horario = await prisma.c_horario.findUnique({ where: { id: marcaDia.horario_id ?? 0 } });

        if (!horario) {
            await reportError(req, "api/lunch-time/[id]", "GET", 404, "Horario no encontrado");
            return NextResponse.json({ message: "Horario no encontrado" }, { status: 404 });
        }

        return NextResponse.json({ status: true, minutos: horario.minutos_almuerzo ? horario.minutos_almuerzo : 0, tiene_almuerzo: horario.tiene_almuerzo != null ? horario.tiene_almuerzo : false }, { status: 200 });
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Error desconocido";
        await reportError(req, "api/lunch-time/[id]", "GET", 500, errorMessage);
        return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
    }
}
