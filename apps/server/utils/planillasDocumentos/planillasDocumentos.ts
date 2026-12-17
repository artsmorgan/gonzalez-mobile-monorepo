import axios from "axios";
import { aPared } from "../zonaHoraria";

/**
 * Documentos del empleado en Planillas (carnés, licencias…) para el checklist de supervisión.
 *
 * Se usan con un token ESPECIAL: el de un usuario del SISTEMA de Planillas (no el de la persona que entró a la app). La app no habla con Planillas
 * directo: pasa por el servidor, que lo llama con `PLANILLAS_URL`. Módulo sin base de datos: se prueba en Node con `axios`/`fetch` inyectables.
 */

export type DocumentoPlanillas = {
    id: number;
    tipo: { codigo: string; nombre: string };
    subtipos: { codigo: string; nombre: string }[];
    numero: string | null;
    emision: string | null;
    vence: string | null;
    estado: string;
    activo: boolean;
    origen: string | null;
    motivoRechazo: string | null;
    archivos: { id: number; nombre: string; mime: string; tamano: number; orden: number; descripcion: string | null }[];
    fijado: boolean;
    anulado: unknown;
};

export const ACCIONES_SIMPLES = ["validar", "fijar", "liberar"] as const;
export const ACCIONES_CON_MOTIVO = ["rechazar", "anular"] as const;
export type AccionDocumento = (typeof ACCIONES_SIMPLES)[number] | (typeof ACCIONES_CON_MOTIVO)[number];

/** Solo un usuario de tipo «sistema» (cualquier mayúscula) puede administrar documentos. */
export function esUsuarioSistema(data: unknown): boolean {
    const t = (data as any)?.data?.user?.type ?? (data as any)?.user?.type;
    return String(t ?? "").trim().toLowerCase() === "sistema";
}

export type ResultadoLogin = { ok: true; token: string; expiresAtMs: number; usuario: string } | { ok: false; status: number; message: string };

/** Lee la respuesta del login de Planillas: valida el tipo de usuario y calcula el vencimiento en hora de pared (la escala que usa la app). */
export function interpretarLoginSistema(data: any, ahoraPared: number): ResultadoLogin {
    if (!data?.success || !data?.data?.token) return { ok: false, status: 401, message: "Usuario o contraseña incorrectos" };
    if (!esUsuarioSistema(data)) return { ok: false, status: 403, message: "Las credenciales no corresponden a un usuario de planillas válido" };
    const exp = Number(data.data.expires_in);
    return { ok: true, token: String(data.data.token), expiresAtMs: ahoraPared + (Number.isFinite(exp) && exp > 0 ? exp : 3600) * 1000, usuario: String(data.data.user?.username ?? "") };
}

const base = (): string => {
    const url = process.env.PLANILLAS_URL;
    if (!url) throw new Error("PLANILLAS_URL no configurado");
    return url.replace(/\/+$/, "");
};
/** Documentos del empleado (lista, edición, archivos y acciones): `PLANILLAS_URL_V11` si está definida; si no, `PLANILLAS_URL`. El login usa siempre `base()`. */
const baseDocumentos = (): string => process.env.PLANILLAS_URL_V11?.trim().replace(/\/+$/, "") || base();
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const mensajeDe = (e: any, defecto: string): { status: number; message: string } => ({
    status: Number(e?.response?.status) || 502,
    message: String(e?.response?.data?.message ?? e?.response?.data?.error?.message ?? e?.message ?? defecto) || defecto,
});

export async function loginSistema(username: string, password: string): Promise<ResultadoLogin> {
    try {
        const r = await axios.post(`${base()}/login`, { username, password }, { headers: { "Content-Type": "application/json" } });
        return interpretarLoginSistema(r.data, aPared(new Date()).getTime());
    } catch (e: any) {
        const m = mensajeDe(e, "No se pudo iniciar sesión en Planillas");
        return { ok: false, status: m.status === 401 ? 401 : m.status, message: m.status === 401 ? "Usuario o contraseña incorrectos" : m.message };
    }
}

export async function listarDocumentos(token: string, empleadoId: number): Promise<{ ok: true; documentos: DocumentoPlanillas[] } | { ok: false; status: number; message: string }> {
    try {
        const r = await axios.get(`${baseDocumentos()}/empleados/${empleadoId}/documentos`, { headers: auth(token) });
        const docs = Array.isArray(r.data?.data?.documentos) ? r.data.data.documentos : [];
        return { ok: true, documentos: docs };
    } catch (e: any) {
        return { ok: false, ...mensajeDe(e, "No se pudieron obtener los documentos") };
    }
}

export async function descargarArchivo(token: string, empleadoId: number, documentoId: number, archivoId: number): Promise<{ ok: true; data: Buffer; contentType: string; disposition: string | null } | { ok: false; status: number; message: string }> {
    try {
        const r = await axios.get(`${baseDocumentos()}/empleados/${empleadoId}/documentos/${documentoId}/archivos/${archivoId}`, { headers: auth(token), responseType: "arraybuffer" });
        return { ok: true, data: Buffer.from(r.data), contentType: String(r.headers["content-type"] ?? "application/octet-stream"), disposition: (r.headers["content-disposition"] as string) ?? null };
    } catch (e: any) {
        return { ok: false, ...mensajeDe(e, "No se pudo descargar el archivo") };
    }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Cambios (se aplican al crear el checklist)

export type ArchivoEnvio = { nombre: string; mime?: string; file_base64: string };
export type CambioDocumento =
    | { tipo: "editar"; documentoId: number; emision?: string | null; vence?: string | null; numero?: string | null; observaciones?: string | null; archivos?: ArchivoEnvio[] }
    | { tipo: (typeof ACCIONES_SIMPLES)[number]; documentoId: number }
    | { tipo: (typeof ACCIONES_CON_MOTIVO)[number]; documentoId: number; motivo: string };

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Valida un cambio recibido de la app; devuelve el motivo si es inválido. */
export function validarCambio(c: any): string | null {
    const id = Number(c?.documentoId);
    if (!Number.isInteger(id) || id <= 0) return "documento inválido";
    if (c?.tipo === "editar") {
        for (const k of ["emision", "vence"] as const) if (c[k] != null && c[k] !== "" && !FECHA.test(String(c[k]))) return `la fecha de ${k === "emision" ? "emisión" : "vencimiento"} debe ser AAAA-MM-DD`;
        return null;
    }
    if ((ACCIONES_SIMPLES as readonly string[]).includes(c?.tipo)) return null;
    if ((ACCIONES_CON_MOTIVO as readonly string[]).includes(c?.tipo)) return String(c?.motivo ?? "").trim() ? null : "el motivo es obligatorio";
    return "acción desconocida";
}

export type ResultadoCambio = { documentoId: number; tipo: string; ok: boolean; message?: string };

/** Ejecuta UN cambio contra Planillas. Lanza si Planillas lo rechaza. */
export async function ejecutarCambio(token: string, empleadoId: number, c: CambioDocumento): Promise<void> {
    const url = `${baseDocumentos()}/empleados/${empleadoId}/documentos/${c.documentoId}`;
    if (c.tipo === "editar") {
        const form = new FormData();
        if (c.emision) form.append("emision", c.emision);
        if (c.vence) form.append("vence", c.vence);
        if (c.numero != null && String(c.numero).trim() !== "") form.append("numero", String(c.numero));
        if (c.observaciones != null && String(c.observaciones).trim() !== "") form.append("observaciones", String(c.observaciones));
        for (const a of c.archivos ?? []) {
            if (!a?.file_base64) continue;
            form.append("archivos[]", new Blob([Buffer.from(a.file_base64, "base64")], { type: a.mime || "application/octet-stream" }), a.nombre || "archivo");
        }
        await axios.post(url, form, { headers: auth(token), maxBodyLength: Infinity, maxContentLength: Infinity });
        return;
    }
    const body = c.tipo === "rechazar" || c.tipo === "anular" ? { motivo: String(c.motivo).trim() } : {};
    await axios.post(`${url}/${c.tipo}`, body, { headers: { ...auth(token), "Content-Type": "application/json" } });
}

/**
 * Aplica los cambios uno por uno. Un fallo (de un cambio o de Planillas) NO detiene los demás ni el checklist: se devuelve por cambio. Nunca lanza.
 * `ejecutar` se inyecta para probarlo sin red.
 */
export async function aplicarCambiosDocumentos(
    cambios: unknown,
    ejecutar: (c: CambioDocumento) => Promise<void>,
): Promise<ResultadoCambio[]> {
    const out: ResultadoCambio[] = [];
    for (const c of Array.isArray(cambios) ? cambios : []) {
        const tipo = String(c?.tipo ?? "");
        const documentoId = Number(c?.documentoId) || 0;
        const invalido = validarCambio(c);
        if (invalido) {
            out.push({ documentoId, tipo, ok: false, message: invalido });
            continue;
        }
        try {
            await ejecutar(c as CambioDocumento);
            out.push({ documentoId, tipo, ok: true });
        } catch (e: any) {
            out.push({ documentoId, tipo, ok: false, message: mensajeDe(e, "Planillas rechazó el cambio").message });
        }
    }
    return out;
}
