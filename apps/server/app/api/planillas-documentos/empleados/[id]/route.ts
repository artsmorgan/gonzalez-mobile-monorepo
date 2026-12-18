import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../../utils/verifyAccessTokenByApi";
import { listarDocumentos } from "../../../../../utils/planillasDocumentos/planillasDocumentos";

export const runtime = "nodejs";

/** Documentos del empleado en Planillas. El token del sistema viaja en `Planillas-Docs-Token`. */
export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    const { valid, expired, message } = await verifyAccessTokenByApi(req);
    if (!valid) return NextResponse.json({ status: false, expired, message }, { status: expired ? 401 : 403 });

    const { id } = await context.params;
    const empleadoId = parseInt(id, 10);
    const token = decodeURIComponent(req.headers.get("planillas-docs-token") ?? "").trim();
    if (!(empleadoId > 0)) return NextResponse.json({ status: false, message: "Empleado inválido" }, { status: 400 });
    if (!token) return NextResponse.json({ status: false, code: "PLANILLAS_DOCS_TOKEN", message: "Falta el acceso a Planillas" }, { status: 400 });

    const r = await listarDocumentos(token, empleadoId);
    if (!r.ok) {
        // El token de Planillas vencido NO es una sesión vencida de la app: se avisa con un código propio.
        const vencido = r.status === 401 || r.status === 403;
        return NextResponse.json({ status: false, code: vencido ? "PLANILLAS_DOCS_TOKEN" : undefined, message: vencido ? "El acceso a Planillas venció" : r.message }, { status: vencido ? 400 : 502 });
    }
    return NextResponse.json({ status: true, data: { documentos: r.documentos } }, { status: 200 });
}
