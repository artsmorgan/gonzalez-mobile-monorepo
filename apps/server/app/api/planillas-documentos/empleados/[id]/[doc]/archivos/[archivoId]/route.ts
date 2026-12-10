import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../../../../../utils/verifyAccessTokenByApi";
import { descargarArchivo } from "../../../../../../../../utils/planillasDocumentos/planillasDocumentos";

export const runtime = "nodejs";

/** Un archivo de un documento del empleado (binario). El token del sistema viaja en `Planillas-Docs-Token`. */
export async function GET(req: NextRequest, context: { params: Promise<{ id: string; doc: string; archivoId: string }> }) {
    const { valid, expired, message } = await verifyAccessTokenByApi(req);
    if (!valid) return NextResponse.json({ status: false, expired, message }, { status: expired ? 401 : 403 });

    const p = await context.params;
    const [empleadoId, doc, archivo] = [parseInt(p.id, 10), parseInt(p.doc, 10), parseInt(p.archivoId, 10)];
    const token = decodeURIComponent(req.headers.get("planillas-docs-token") ?? "").trim();
    if (!(empleadoId > 0) || !(doc > 0) || !(archivo > 0)) return NextResponse.json({ status: false, message: "Datos inválidos" }, { status: 400 });
    if (!token) return NextResponse.json({ status: false, code: "PLANILLAS_DOCS_TOKEN", message: "Falta el acceso a Planillas" }, { status: 400 });

    const r = await descargarArchivo(token, empleadoId, doc, archivo);
    if (!r.ok) return NextResponse.json({ status: false, message: r.message }, { status: r.status === 401 || r.status === 403 ? 400 : 502 });
    return new NextResponse(new Uint8Array(r.data), { status: 200, headers: { "Content-Type": r.contentType, ...(r.disposition ? { "Content-Disposition": r.disposition } : {}) } });
}
