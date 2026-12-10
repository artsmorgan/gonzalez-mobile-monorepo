/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Archivos del checklist de supervisión (#documentos): fotos de la evaluación y archivos de los documentos del empleado en Planillas.
 *
 * Se guardan en el bucket (Railway) bajo `checklist-supervision/{id}/` y cada uno se registra en `c_archivos_checklist_supervision` (mismo molde que
 * `c_archivos_solicitud_permiso`), para poder localizarlos al consultar. Los registros anteriores siguen en `c_imagenes_checklist_supervision`.
 */

export type TipoArchivoChecklist = "image" | "video" | "audio" | "file";

export type ArchivoChecklistGuardado = {
  name: string;
  type: TipoArchivoChecklist;
  extension: string;
  original_name: string;
  mime: string;
};

/** Quita el prefijo `data:...;base64,` si lo trae. */
export function sinPrefijoDataUrl(raw: unknown): string {
  const s = String(raw ?? "").trim();
  const i = s.indexOf("base64,");
  return s.startsWith("data:") && i >= 0 ? s.slice(i + 7) : s;
}

export function tipoDeArchivoPorMime(mime: unknown, extension?: unknown): TipoArchivoChecklist {
  const m = String(mime ?? "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  const e = String(extension ?? "").toLowerCase().replace(".", "");
  if (["jpg", "jpeg", "png", "gif", "webp", "heic", "bmp"].includes(e)) return "image";
  if (["mp4", "mov", "m4v", "webm", "3gp", "avi"].includes(e)) return "video";
  if (["mp3", "m4a", "aac", "wav", "ogg", "amr", "caf"].includes(e)) return "audio";
  return "file";
}

const EXTENSION_POR_MIME: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/gif": "gif",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/3gpp": "3gp",
  "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/3gpp": "3gp",
  "application/pdf": "pdf", "text/plain": "txt",
  "application/msword": "doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

/** Extensión (sin punto): la del nombre si la tiene; si no, la del tipo MIME; si no, `bin`. */
export function extensionDeArchivo(nombre: unknown, mime: unknown): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(nombre ?? "").trim());
  if (m) return m[1].toLowerCase().replace("jpeg", "jpg");
  return EXTENSION_POR_MIME[String(mime ?? "").toLowerCase()] ?? "bin";
}

type SubirArchivos = (params: any) => Promise<any>;
type LlamarDynamicPrisma = (params: any) => Promise<any>;

/**
 * Sube a Railway los archivos de los cambios «editar» y los registra. Devuelve los archivos guardados por documento.
 * Nunca lanza: un archivo que falle se omite (y queda en `errores`) para no impedir el checklist.
 */
export async function guardarArchivosDeDocumentos(params: {
  req: unknown;
  checklistId: number;
  cambios: unknown;
  subir: SubirArchivos;
  llamar: LlamarDynamicPrisma;
}): Promise<{ porDocumento: Map<number, ArchivoChecklistGuardado[]>; errores: string[] }> {
  const porDocumento = new Map<number, ArchivoChecklistGuardado[]>();
  const errores: string[] = [];
  const lista = Array.isArray(params.cambios) ? params.cambios : [];
  for (const c of lista as any[]) {
    if (c?.tipo !== "editar") continue;
    const documentoId = Number(c?.documentoId);
    if (!(documentoId > 0) || !Array.isArray(c?.archivos)) continue;
    for (const a of c.archivos as any[]) {
      try {
        const base64 = sinPrefijoDataUrl(a?.file_base64);
        if (!base64) continue;
        const nombre = String(a?.nombre ?? "").trim();
        const mime = String(a?.mime ?? "").trim() || "application/octet-stream";
        const extension = extensionDeArchivo(nombre, mime);
        const type = tipoDeArchivoPorMime(mime, extension);
        const resp = await params.subir({
          req: params.req,
          folderPath: `checklist-supervision/${params.checklistId}`,
          files: [{ type, extension, original_name: nombre || `documento.${extension}`, mime_type: mime, file_base64: base64 }],
        });
        const subido = Array.isArray(resp?.files) ? resp.files[0] : null;
        const stored = String(subido?.name ?? "").trim();
        if (!stored) {
          errores.push(`No se pudo guardar «${nombre || "archivo"}» del documento ${documentoId}`);
          continue;
        }
        const original = String(subido?.original_name ?? nombre ?? stored) || stored;
        await params.llamar({
          req: params.req,
          data: {
            action: "POST",
            table: "c_archivos_checklist_supervision",
            operation: "create",
            data: { name: stored, type, extension, checklist_id: params.checklistId, original_name: original, is_main: false, origen: "documento", documento_id: documentoId },
          },
        });
        const prev = porDocumento.get(documentoId) ?? [];
        prev.push({ name: stored, type, extension, original_name: original, mime });
        porDocumento.set(documentoId, prev);
      } catch (e) {
        errores.push(e instanceof Error ? e.message : "Error al guardar un archivo del documento");
      }
    }
  }
  return { porDocumento, errores };
}

const t = (v: unknown): string | null => {
  const s = String(v ?? "").trim();
  return s ? s : null;
};

/**
 * La sección «documentos» de la evaluación: lo que se mostró en pantalla (tipo, subtipos, datos, estado, cambios hechos) más los archivos nuevos guardados
 * (con su nombre en el bucket, para pedirlos por `get-image` / `get-video` / `get-audio` / `get-file`). `motivoRechazo` solo si el estado es RECHAZADO.
 * Sin documentos devuelve null (la evaluación queda como estaba).
 */
export function construirSeccionDocumentos(params: {
  empleadoId: number | null;
  documentos: unknown;
  archivosGuardados: Map<number, ArchivoChecklistGuardado[]>;
  cambios?: unknown;
}): any | null {
  const docs = Array.isArray(params.documentos) ? (params.documentos as any[]) : [];
  if (docs.length === 0) return null;
  const cambios = Array.isArray(params.cambios) ? (params.cambios as any[]) : [];
  return {
    id: "documentos",
    title: "Documentos",
    isPredefined: true,
    subsections: [],
    empleado_id: params.empleadoId,
    documentos: docs.map((d) => {
      const id = Number(d?.id) || 0;
      const estado = String(d?.estado ?? "").trim();
      return {
        id,
        tipo: { codigo: String(d?.tipo?.codigo ?? ""), nombre: String(d?.tipo?.nombre ?? "") },
        subtipos: (Array.isArray(d?.subtipos) ? d.subtipos : []).map((s: any) => ({ codigo: String(s?.codigo ?? ""), nombre: String(s?.nombre ?? "") })),
        numero: t(d?.numero),
        emision: t(d?.emision),
        vence: t(d?.vence),
        estado,
        activo: d?.activo !== false,
        origen: t(d?.origen),
        fijado: Boolean(d?.fijado),
        motivo_rechazo: estado.toUpperCase() === "RECHAZADO" ? t(d?.motivoRechazo) : null,
        anulado: d?.anulado ? { motivo: String(d.anulado?.motivo ?? "") } : null,
        cambios: (Array.isArray(d?.pendientes) ? d.pendientes : []).map((x: unknown) => String(x)),
        observaciones: t(cambios.find((c) => c?.tipo === "editar" && Number(c?.documentoId) === id)?.observaciones),
        archivos_planillas: (Array.isArray(d?.archivos) ? d.archivos : []).map((a: any) => ({ id: Number(a?.id) || 0, nombre: String(a?.nombre ?? ""), mime: String(a?.mime ?? ""), tamano: Number(a?.tamano) || 0 })),
        archivos: (params.archivosGuardados.get(id) ?? []).map((a) => ({ name: a.name, type: a.type, extension: a.extension, original_name: a.original_name, mime: a.mime })),
      };
    }),
  };
}

/** Pone la sección «documentos» al final de la evaluación (reemplaza una anterior). La evaluación sigue siendo la misma lista de secciones. */
export function agregarSeccionDocumentos(evaluacion: unknown, seccion: any | null): unknown {
  if (!seccion || !Array.isArray(evaluacion)) return evaluacion;
  return [...evaluacion.filter((s: any) => String(s?.id ?? "").toLowerCase() !== "documentos"), seccion];
}
