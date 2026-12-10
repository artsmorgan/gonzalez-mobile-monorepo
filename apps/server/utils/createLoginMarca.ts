import { callDynamicPrisma } from "./callDynamicPrisma";
import { NextRequest } from "next/server";

import { prisma } from "./prismaClient";
import { auditCreateFields } from "./auditFields";
import { aPared } from "./zonaHoraria";
import { empleadoPorId } from "./proveedorDatos/personas";

export async function createLoginMarca(req: NextRequest, id: number, now: Date, deviceName: string, sessionId: string, cords: { lat: string | null, lng: string | null }) {
    try {
        const now = aPared(new Date());

        const empleado = await empleadoPorId(id);
        if (!empleado) {
            return { status: false, message: "Empleado no encontrado" };
        }

        const loginMarca = await callDynamicPrisma({
            req,
            data: { action: "POST", table: "c_login_marca_almuerzo", operation: "create", data: {
                nombre_empleado: empleado.nombre + " " + empleado.primer_apellido + " " + empleado.segundo_apellido,
                cedula_empleado: empleado.cedula,
                fecha_hora: now,
                device: deviceName,
                session_id: sessionId,
                lat: cords.lat,
                lng: cords.lng,
                ...auditCreateFields({ id }, ["created_at", "created_by"]),
            } }
        });

        return loginMarca;
    } catch (error: unknown) {
        console.error("Error al crear la marca de login", error);
        return null;
    }
}