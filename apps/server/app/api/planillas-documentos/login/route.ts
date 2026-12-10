import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../utils/verifyAccessTokenByApi";
import { loginSistema } from "../../../../utils/planillasDocumentos/planillasDocumentos";

export const runtime = "nodejs";

/** Inicia sesión en Planillas con un usuario del SISTEMA para administrar documentos. No guarda nada: devuelve el token a la app. */
export async function POST(req: NextRequest) {
    const { valid, expired, message } = await verifyAccessTokenByApi(req);
    if (!valid) return NextResponse.json({ status: false, expired, message }, { status: expired ? 401 : 403 });

    const body = await req.json().catch(() => ({}));
    const username = String(body?.username ?? "").trim();
    const password = String(body?.password ?? "");
    if (!username || !password) return NextResponse.json({ status: false, message: "Ingresa el usuario y la contraseña" }, { status: 400 });

    const r = await loginSistema(username, password);
    if (!r.ok) {
        // 401 de la app significa «sesión vencida»: el mensaje de credenciales va con 400/403 para no cerrar la sesión de la persona.
        return NextResponse.json({ status: false, message: r.message }, { status: r.status === 401 ? 400 : r.status });
    }
    return NextResponse.json({ status: true, data: { token: r.token, expiresAt: r.expiresAtMs, usuario: r.usuario } }, { status: 200 });
}
