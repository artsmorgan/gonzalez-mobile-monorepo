import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../../../utils/verifyAccessTokenByApi";
import { servirArchivoDeChecklist } from "../../../servirArchivo";

export const runtime = "nodejs";

export async function GET(req: NextRequest, context: { params: Promise<{ id: string; name: string }> }) {
  const { valid, expired, message } = await verifyAccessTokenByApi(req);
  if (!valid) return NextResponse.json({ status: false, expired, message }, { status: expired ? 401 : 403 });
  return servirArchivoDeChecklist(req, context.params, "audio", "api/checklist-supervision/[id]/get-audio/[name]");
}
