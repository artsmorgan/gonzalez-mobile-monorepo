/* Rotación de sesión: refresh_token y c_login_marca_almuerzo (invocado desde /api/auth/refresh-token). */
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "../../../../../utils/prismaClient";
import { limpiarSesionesAntiguas } from "../../../../../utils/limpiarSesionesAntiguas";
import { rotarRefreshToken } from "../../../../../utils/rotarRefreshToken";

type DynamicRefreshTokenBody = {
    empleadoId?: number;
    oldRefreshToken?: string;
    newRefreshToken?: string;
    oldSessionId?: string;
    newSessionId?: string;
    deviceName?: string;
    loginMarca?: {
        nombre_empleado?: string;
        cedula_empleado?: string;
        fecha_hora?: string | Date;
    };
};

export async function POST(request: NextRequest) {
    try {
        const body = (await request.json()) as DynamicRefreshTokenBody;
        const empleadoId = Number(body.empleadoId);
        const oldRefreshToken = String(body.oldRefreshToken ?? "").trim();
        const newRefreshToken = String(body.newRefreshToken ?? "").trim();
        const oldSessionId = String(body.oldSessionId ?? "").trim();
        const newSessionId = String(body.newSessionId ?? "").trim();
        const deviceName = body.deviceName != null ? String(body.deviceName) : null;

        if (!Number.isFinite(empleadoId) || empleadoId <= 0) {
            return NextResponse.json({ status: false, message: "empleadoId inválido" }, { status: 400 });
        }
        if (!oldRefreshToken || !newRefreshToken || !oldSessionId || !newSessionId) {
            return NextResponse.json(
                { status: false, message: "Tokens y sessionId son requeridos" },
                { status: 400 },
            );
        }

        // Rotación atómica con margen de gracia (ver utils/rotarRefreshToken.ts).
        const result = await rotarRefreshToken(prisma, {
            empleadoId,
            oldRefreshToken,
            newRefreshToken,
            oldSessionId,
            newSessionId,
            deviceName,
            loginMarca: body.loginMarca ?? {},
        });
        if (result.status !== 200) return NextResponse.json(result.body, { status: result.status });
        void limpiarSesionesAntiguas(prisma);

        return NextResponse.json(result.body, { status: 200 });
    } catch (error) {
        console.error("Error en refresh-token (dynamic-prisma/auth):", error);
        return NextResponse.json({ status: false, message: "Error interno del servidor" }, { status: 500 });
    }
}
