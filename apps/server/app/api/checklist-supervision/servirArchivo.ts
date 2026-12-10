import { NextRequest, NextResponse } from "next/server";
import { fetchDynamicFile } from "../../../utils/callDynamicFilesApi";
import { callDynamicPrisma } from "../../../utils/callDynamicPrisma";
import { reportError } from "../../../utils/reportError";

export type TipoServido = "image" | "video" | "audio" | "file";
const ETIQUETA: Record<TipoServido, string> = { image: "Imagen", video: "Video", audio: "Audio", file: "Archivo" };

/**
 * Entrega un archivo del checklist de supervisión (imagen, video, audio o archivo para descargar). Se busca en `c_archivos_checklist_supervision`; las
 * imágenes anteriores a esa tabla se siguen buscando en `c_imagenes_checklist_supervision`. El token puede ir en `?token=` (para `Image source`, etc.).
 */
export async function servirArchivoDeChecklist(req: NextRequest, params: Promise<{ id: string; name: string }>, tipo: TipoServido, ruta: string) {
  try {
    const { id, name: nameRaw } = await params;
    const checklistId = parseInt(String(id), 10);
    const name = decodeURIComponent(String(nameRaw ?? "").trim());
    if (!checklistId || !name) {
      await reportError(req, ruta, "GET", 400, "ID o nombre de archivo no especificado");
      return NextResponse.json({ status: false, message: "ID o nombre de archivo no especificado" }, { status: 400 });
    }
    const token = req.nextUrl.searchParams.get("token") || undefined;

    const checklist = await callDynamicPrisma({ req, token, data: { action: "GET", table: "c_checklist_supervision", operation: "findUnique", where: { id: checklistId } } });
    if (!checklist) {
      await reportError(req, ruta, "GET", 404, "Checklist no encontrado");
      return NextResponse.json({ status: false, message: "Checklist no encontrado" }, { status: 404 });
    }

    let registro = await callDynamicPrisma({
      req,
      token,
      data: { action: "GET", table: "c_archivos_checklist_supervision", operation: "findFirst", where: { checklist_id: checklistId, name, type: tipo } },
    });
    if (!registro && tipo === "image") {
      registro = await callDynamicPrisma({
        req,
        token,
        data: { action: "GET", table: "c_imagenes_checklist_supervision", operation: "findFirst", where: { checklist_id: checklistId, name } },
      });
    }
    if (!registro) {
      await reportError(req, ruta, "GET", 404, `${ETIQUETA[tipo]} no encontrado`);
      return NextResponse.json({ status: false, message: `${ETIQUETA[tipo]} no encontrado` }, { status: 404 });
    }

    const fetched = await fetchDynamicFile({ req, type: tipo, url: `checklist-supervision/${checklistId}/${name}`, download: tipo === "file" });
    return new NextResponse(fetched.buffer, {
      headers: {
        "Content-Type": fetched.headers.contentType,
        ...(fetched.headers.contentDisposition ? { "Content-Disposition": fetched.headers.contentDisposition } : {}),
        "Cache-Control": fetched.headers.cacheControl,
      },
    });
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Error desconocido";
    console.error(`Error in GET /${ruta}:`, errorMessage);
    await reportError(req, ruta, "GET", 500, errorMessage);
    return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
  }
}
