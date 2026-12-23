import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../utils/verifyAccessTokenByApi";
import { datosDeDespliegue } from "../../../utils/despliegue";
import { reportError } from "../../../utils/reportError";

export const runtime = "nodejs";

/**
 * Rama y commit con los que corre este servidor (los define Railway en cada despliegue). Sirve para comparar, en cualquier momento, lo que está en
 * producción con `origin/production-branch`. Solo lectura y con sesión; no expone secretos.
 */
export async function GET(req: NextRequest) {
  try {
    const { valid, expired, message } = await verifyAccessTokenByApi(req);
    if (!valid) return NextResponse.json({ status: false, expired, message }, { status: expired ? 401 : 403 });
    return NextResponse.json({ status: true, ...datosDeDespliegue() }, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Error desconocido";
    await reportError(req, "api/version-servidor", "GET", 500, errorMessage);
    return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
  }
}
