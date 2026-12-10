import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import { apiServer } from '../utils/apiServer';
import authedFetch from './authedFetch';
import getHoraAccion from './getHoraAccion';
import { getFile } from './fileStorage';
import { pedirAccesoPlanillasDocs } from './planillasDocsPrompt';
import { tokenDocsVigente, type CambioDoc, type DocPlanillas } from './planillasDocumentosLogic';

/** Token ESPECIAL del sistema de Planillas para administrar documentos: se guarda aparte del token de la persona (`planillas_token`). */
export const PLANILLAS_DOCS_TOKEN_KEY = 'planillas_docs_token';
export const PLANILLAS_DOCS_TOKEN_EXPIRES_AT_KEY = 'planillas_docs_token_expires_at';

export async function readPlanillasDocsToken(): Promise<{ token: string; expiresAtMs: number } | null> {
  const [t, e] = await Promise.all([AsyncStorage.getItem(PLANILLAS_DOCS_TOKEN_KEY), AsyncStorage.getItem(PLANILLAS_DOCS_TOKEN_EXPIRES_AT_KEY)]);
  const token = String(t ?? '').trim();
  const expiresAtMs = Number(e);
  return token && Number.isFinite(expiresAtMs) && expiresAtMs > 0 ? { token, expiresAtMs } : null;
}

async function ahoraMs(): Promise<number> {
  try {
    const h = await getHoraAccion();
    if (h && Number.isFinite(Number(h))) return Number(h);
  } catch {
    /* ignore */
  }
  return Date.now();
}

/** El token guardado, solo si sigue vigente. */
export async function tokenPlanillasDocsVigente(): Promise<string | null> {
  const s = await readPlanillasDocsToken();
  return s && tokenDocsVigente(s.expiresAtMs, await ahoraMs()) ? s.token : null;
}

export async function clearPlanillasDocsToken(): Promise<void> {
  await Promise.all([AsyncStorage.removeItem(PLANILLAS_DOCS_TOKEN_KEY), AsyncStorage.removeItem(PLANILLAS_DOCS_TOKEN_EXPIRES_AT_KEY)]);
}

/** Inicia sesión con un usuario del sistema de Planillas y guarda el token. El servidor rechaza a quien no sea de tipo «sistema». */
export async function loginPlanillasDocs(p: { username: string; password: string; refreshAccessToken: () => Promise<boolean>; logout: () => Promise<unknown> }): Promise<{ success: true } | { success: false; message: string }> {
  const apiUrl = apiServer();
  if (!apiUrl) return { success: false, message: 'Server URL not configured' };
  try {
    const r = await authedFetch({
      url: `${apiUrl}/api/planillas-documentos/login`,
      init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: p.username, password: p.password }) },
      refreshAccessToken: p.refreshAccessToken,
      logout: p.logout,
    });
    if (!r) return { success: false, message: 'Sesión expirada' };
    const data = await r.json().catch(() => null);
    if (!r.ok || !data?.status || !data?.data?.token) return { success: false, message: String(data?.message ?? 'No se pudo validar el acceso a Planillas') };
    await Promise.all([AsyncStorage.setItem(PLANILLAS_DOCS_TOKEN_KEY, String(data.data.token)), AsyncStorage.setItem(PLANILLAS_DOCS_TOKEN_EXPIRES_AT_KEY, String(Number(data.data.expiresAt)))]);
    return { success: true };
  } catch (e) {
    console.error('loginPlanillasDocs:', e);
    return { success: false, message: 'Error al validar el acceso a Planillas' };
  }
}

const cabecera = (token: string) => ({ 'Planillas-Docs-Token': encodeURIComponent(token) });

export type ResultadoDocs = { ok: true; documentos: DocPlanillas[] } | { ok: false; tokenVencido: boolean; message: string };

/** Los documentos del empleado (id de empleado = el de Planillas). */
export async function fetchDocumentosEmpleado(p: { empleadoId: number; token: string; refreshAccessToken: () => Promise<boolean>; logout: () => Promise<unknown> }): Promise<ResultadoDocs> {
  const apiUrl = apiServer();
  if (!apiUrl) return { ok: false, tokenVencido: false, message: 'Server URL not configured' };
  try {
    const r = await authedFetch({ url: `${apiUrl}/api/planillas-documentos/empleados/${p.empleadoId}`, init: { method: 'GET', headers: cabecera(p.token) }, refreshAccessToken: p.refreshAccessToken, logout: p.logout });
    if (!r) return { ok: false, tokenVencido: false, message: 'Sesión expirada' };
    const data = await r.json().catch(() => null);
    if (!r.ok || !data?.status) return { ok: false, tokenVencido: data?.code === 'PLANILLAS_DOCS_TOKEN', message: String(data?.message ?? 'No se pudieron obtener los documentos') };
    return { ok: true, documentos: Array.isArray(data?.data?.documentos) ? data.data.documentos : [] };
  } catch (e) {
    console.error('fetchDocumentosEmpleado:', e);
    return { ok: false, tokenVencido: false, message: 'No se pudieron obtener los documentos. Revisa tu conexión.' };
  }
}

/** Prefijos de los archivos que solo se descargan para VER (cache de la app): se borran al confirmar o descartar el checklist. */
export const PREFIJO_CACHE_DOC_PLANILLAS = 'planillas_doc_';
export const PREFIJO_CACHE_DOC_CHECKLIST = 'checklist_doc_';

/**
 * Descarga una URL del servidor al almacenamiento temporal (cache) con `authedFetch`, igual que el resto de módulos: así la petición lleva las mismas
 * cabeceras de la app (versión, equipo, sesión) y el servidor no la rechaza con 403 como pasaba con la descarga nativa, que no las manda.
 * Si el archivo ya está en el cache lo reutiliza. Devuelve la ruta local (`file://`).
 */
export async function descargarUrlACache(p: { url: string; init?: RequestInit; nombreLocal: string; refreshAccessToken: () => Promise<boolean>; logout: () => Promise<unknown> }): Promise<{ ok: true; uri: string } | { ok: false; message: string }> {
  try {
    const dest = new File(Paths.cache, p.nombreLocal);
    if (dest.exists) return { ok: true, uri: dest.uri };
    const r = await authedFetch({ url: p.url, init: p.init ?? { method: 'GET' }, refreshAccessToken: p.refreshAccessToken, logout: p.logout });
    if (!r) return { ok: false, message: 'Sesión no válida' };
    if (!r.ok) {
      let message = `No se pudo descargar el archivo (HTTP ${r.status})`;
      try {
        const j = await r.json();
        if (j?.message) message = String(j.message);
      } catch {
        /* cuerpo binario o vacío */
      }
      return { ok: false, message };
    }
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length === 0) return { ok: false, message: 'El archivo llegó vacío' };
    dest.create({ overwrite: true });
    dest.write(bytes);
    return { ok: true, uri: dest.uri };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'No se pudo descargar el archivo' };
  }
}

const nombreLocalSeguro = (nombre: string, respaldo: string) => String(nombre || respaldo).replace(/[^a-zA-Z0-9._-]/g, '_');

/** Descarga un archivo del documento (Planillas) al almacenamiento temporal de la app y devuelve su ruta (`file://`). */
export async function descargarArchivoDocumento(p: { empleadoId: number; documentoId: number; archivoId: number; nombre: string; token: string; refreshAccessToken: () => Promise<boolean>; logout: () => Promise<unknown> }): Promise<{ ok: true; uri: string } | { ok: false; message: string }> {
  const apiUrl = apiServer();
  if (!apiUrl) return { ok: false, message: 'Server URL not configured' };
  return descargarUrlACache({
    url: `${apiUrl}/api/planillas-documentos/empleados/${p.empleadoId}/${p.documentoId}/archivos/${p.archivoId}`,
    init: { method: 'GET', headers: cabecera(p.token) },
    nombreLocal: `${PREFIJO_CACHE_DOC_PLANILLAS}${p.documentoId}_${p.archivoId}_${nombreLocalSeguro(p.nombre, `archivo_${p.archivoId}`)}`,
    refreshAccessToken: p.refreshAccessToken,
    logout: p.logout,
  });
}

/** Nombre local (en el cache) de un archivo guardado del checklist que se descarga para verlo. */
export const nombreLocalArchivoChecklist = (nombre: string): string => `${PREFIJO_CACHE_DOC_CHECKLIST}${nombreLocalSeguro(nombre, 'archivo')}`;

/**
 * Borra del cache las descargas que solo servían para visualizar documentos (de Planillas y del checklist). Se llama al confirmar el formulario o al
 * descartarlo; son solo para ver, así que no importa que se vuelvan a descargar. Nunca lanza.
 */
export function borrarDescargasDocumentos(): void {
  try {
    for (const entrada of Paths.cache.list()) {
      if (!(entrada instanceof File)) continue;
      if (!entrada.name.startsWith(PREFIJO_CACHE_DOC_PLANILLAS) && !entrada.name.startsWith(PREFIJO_CACHE_DOC_CHECKLIST)) continue;
      try {
        if (entrada.exists) entrada.delete();
      } catch {
        /* idempotente */
      }
    }
  } catch {
    /* sin cache disponible: nada que borrar */
  }
}

/**
 * Cambios listos para enviar al servidor: cada archivo del dispositivo se lee y va en base64. Si un archivo ya no existe, se omite (el resto del cambio sigue).
 * No incluye el token: lo agrega `documentosParaEnvio`.
 */
export async function cambiosParaEnvio(cambios: readonly CambioDoc[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const c of cambios) {
    if (c.tipo !== 'editar') {
      out.push(c);
      continue;
    }
    const archivos: { nombre: string; mime: string; file_base64: string }[] = [];
    for (const a of c.archivos) {
      try {
        const f = await getFile(a.storedFileName);
        archivos.push({ nombre: a.nombre, mime: a.mime, file_base64: f.base64 });
      } catch (e) {
        console.warn('[planillasDocumentos] archivo local no disponible:', a.storedFileName, e);
      }
    }
    out.push({ tipo: 'editar', documentoId: c.documentoId, emision: c.emision, vence: c.vence, numero: c.numero, observaciones: c.observaciones, archivos });
  }
  return out;
}

/**
 * Lo que viaja con el checklist: `{ empleado_id, cambios }`, y el token vigente. Si no hay token vigente se pide otra vez en la ventana flotante; si la persona
 * no ingresa, devuelve `{ falta: true }` para que la acción pendiente se conserve y se reintente después.
 */
export async function documentosParaEnvio(raw: { empleado_id: number; cambios: CambioDoc[]; documentos?: unknown[] } | null | undefined): Promise<{ falta: true } | { falta: false; valor: { empleado_id: number; token?: string; cambios: unknown[]; documentos: unknown[] } | undefined }> {
  if (!raw || !Array.isArray(raw.cambios)) return { falta: false, valor: undefined };
  const documentos = Array.isArray(raw.documentos) ? raw.documentos : [];
  // Sin cambios no hay nada que aplicar en Planillas (no hace falta el acceso): solo viaja lo que se mostró, para guardarlo en la evaluación.
  if (raw.cambios.length === 0) return documentos.length > 0 ? { falta: false, valor: { empleado_id: raw.empleado_id, cambios: [], documentos } } : { falta: false, valor: undefined };
  let token = await tokenPlanillasDocsVigente();
  if (!token) {
    const ingreso = await pedirAccesoPlanillasDocs();
    token = ingreso ? await tokenPlanillasDocsVigente() : null;
  }
  if (!token) return { falta: true };
  return { falta: false, valor: { empleado_id: raw.empleado_id, token, cambios: await cambiosParaEnvio(raw.cambios), documentos } };
}
