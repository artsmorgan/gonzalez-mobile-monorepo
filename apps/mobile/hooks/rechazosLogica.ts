/**
 * Motivo por el que el servidor no aceptó un envío pendiente, para mostrarlo en «Sincronizaciones». Módulo PURO (se prueba en Node).
 *
 * Cómo se reconoce cada pendiente: por el identificador de su sello de evidencia (viaja como `X-Evidence-Id` al reenviarlo); las marcas, que no
 * llevan sello, por marca y tipo; los cambios de artículos, por su `uid`. Un pendiente sin ninguno de ellos se muestra como «pendiente de envío».
 */
import { isStampId, stampIdOf } from './evidenceQueue';

/** No termina en `_actions`: no es una cola. */
export const RECHAZOS_KEY = 'queue_rejections_v1' as const;
export const MAX_RECHAZOS = 200;
const MAX_MOTIVO = 300;

export type Rechazo = { motivo: string; at: number; intentos: number };
export type Rechazos = Record<string, Rechazo>;

export function claveDeAccion(cola: string, accion: any): string | null {
  if (cola === 'attendance_actions') {
    const tipo = { salida: 'salida', absent_reason: 'absent-reason', revert_leaving: 'revert-leaving' }[String(accion?.type)];
    return tipo && accion?.marcaId ? `att:${accion.marcaId}:${tipo}` : null;
  }
  if (cola === 'articulos_puesto_cambios_actions') return accion?.uid ? `cambio:${accion.uid}` : null;
  const id = stampIdOf(accion);
  return id ? `sello:${id}` : null;
}

/** Clave del pendiente al que corresponde una petición saliente, si es de alguno. */
export function claveDePeticion(p: { url: string; method: string; body: unknown; stampId: string | null }): string | null {
  if (isStampId(p.stampId)) return `sello:${p.stampId}`;
  if (p.method.toUpperCase() !== 'PUT') return null;
  const m = /\/api\/attendance\/(\d+)(?:\/(absent-reason|revert-leaving))?(?:\?|$)/.exec(p.url);
  if (!m) return null;
  if (m[2]) return `att:${m[1]}:${m[2]}`;
  try {
    const tipo = JSON.parse(String(p.body))?.type;
    return tipo ? `att:${m[1]}:${tipo}` : null;
  } catch {
    return null;
  }
}

/** Texto para la persona: el del servidor si se entiende; si es un error técnico o no viene, uno según el código. */
export function motivoLegible(status: number, mensaje: unknown): string {
  const texto = typeof mensaje === 'string' ? mensaje.trim() : '';
  const tecnico = /prisma|invalid `|invocation|typeerror|referenceerror|syntaxerror|cannot read|undefined|internal server error|\bat\s+\S+:\d+|permission_denied/i;
  if (texto && texto.length <= MAX_MOTIVO && !tecnico.test(texto)) return texto;
  if (status === 403) return 'No tienes permiso para realizar esta acción.';
  if (status === 404) return 'El registro ya no existe en el servidor.';
  if (status === 413) return 'El envío es demasiado grande para el servidor.';
  if (status >= 500 || status < 300) return 'El servidor tuvo un fallo al procesarlo. No es un problema de tu teléfono.';
  return `El servidor no lo aceptó (código ${status}).`;
}

export type Veredicto = { tipo: 'aceptado' } | { tipo: 'ignorar' } | { tipo: 'rechazado'; motivo: string };

/** Sesión vencida, versión vieja o servidor no disponible no son un rechazo del pendiente: se reintenta solo. */
const PASAJEROS: readonly number[] = [401, 408, 425, 426, 429, 502, 503, 504];

export function veredicto(status: number, cuerpo: any): Veredicto {
  if (PASAJEROS.includes(status)) return { tipo: 'ignorar' };
  const ok = status >= 200 && status < 300;
  if (ok && (cuerpo?.status !== false || cuerpo?.already_synced === true)) return { tipo: 'aceptado' };
  if (/ya has marcado la (salida|entrada)/i.test(String(cuerpo?.message ?? ''))) return { tipo: 'aceptado' };
  return { tipo: 'rechazado', motivo: motivoLegible(status, cuerpo?.message) };
}

export function parseRechazos(raw: string | null | undefined): Rechazos {
  try {
    const v = JSON.parse(raw || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Rechazos) : {};
  } catch {
    return {};
  }
}

/** `motivo: null` = se aceptó. Devuelve `null` si no hay nada que cambiar. */
export function actualizarRechazos(raw: string | null | undefined, cambios: [string, string | null][], ahora: number): string | null {
  const todos = parseRechazos(raw);
  let cambio = false;
  for (const [clave, motivo] of cambios) {
    if (motivo === null) {
      if (!todos[clave]) continue;
      delete todos[clave];
    } else {
      todos[clave] = { motivo, at: ahora, intentos: (Number(todos[clave]?.intentos) || 0) + 1 };
    }
    cambio = true;
  }
  if (!cambio) return null;
  const recientes = Object.entries(todos).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_RECHAZOS);
  return JSON.stringify(Object.fromEntries(recientes));
}
