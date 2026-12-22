/**
 * Evidencia en TODAS las peticiones a la API (issues #146 y #152).
 *
 * `authedFetch` ya manda `X-Device-Uid` y `X-Evidence-*`, pero muchas funciones (p. ej. `evaluationFunctions.ts`, con ~180 llamadas) usan
 * `fetch` directo con su propio token. En vez de tocarlas una por una, este módulo envuelve `fetch`: a toda petición hacia `API_SERVER` le
 * agrega `X-Device-Uid` y, si guarda datos (POST/PUT/PATCH/DELETE), las cabeceras de evidencia, sin pisar las que ya traiga.
 * Se importa en `index.js`, después de `installSecureStorage`. Nunca hace fallar la petición: ante un error envía la original sin cambios.
 */
import { apiServer } from '../utils/apiServer';
import { getEvidenceHeaders, isMutatingMethod } from './evidenceCapture';
import { getDeviceUid } from './installSecureStorage';
import { getGuardifyIdentity } from './guardifyIdentity';
import { getEmbeddedAppVersionInfo } from './appVariant';
import { notifyIfUpdateRequired } from './updateRequired';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { deniedResponse, denialKey, emitPermissionNotice, friendlyPermissionResponse, notifyIfPermissionDenied, recentDenial } from './permissionDeniedNotice';
import { headersFromStamp, isStampId, takeStampFromBody } from './evidenceQueue';
import { DENIED_STAMPS_KEY, addDeniedStamp } from './permissionRejectedQueue';
import { AppState } from 'react-native';
import { debeExigirUbicacion } from './ubicacionAccionCore';
import { exigirUbicacionParaAccion } from './ubicacionAccion';
import { claveDePeticion } from './rechazosLogica';
import { observarRespuesta } from './rechazos';

/** Anota el identificador de sello de una acción denegada (uno a la vez: leer-modificar-escribir). Nunca lanza. */
let denialWrites: Promise<void> = Promise.resolve();
function rememberDeniedQueueAction(stampId: string | null, permission: string | null): Promise<void> {
  if (!isStampId(stampId)) return Promise.resolve();
  denialWrites = denialWrites
    .then(async () => {
      const raw = await AsyncStorage.getItem(DENIED_STAMPS_KEY);
      await AsyncStorage.setItem(DENIED_STAMPS_KEY, addDeniedStamp(raw, stampId, permission, Date.now()));
    })
    .catch(() => undefined);
  return denialWrites;
}

const g = globalThis as unknown as { fetch: typeof fetch; __evidenceFetchInstalled?: boolean };

function requestUrl(input: unknown): string {
  if (typeof input === 'string') return input;
  if (input && typeof input === 'object' && 'url' in input) return String((input as { url: unknown }).url);
  return String(input ?? '');
}

function requestMethod(input: unknown, init?: RequestInit): string {
  return String(init?.method ?? (input && typeof input === 'object' && 'method' in input ? (input as { method: unknown }).method : 'GET'));
}

/** Agrega las cabeceras que falten (comparación sin distinguir mayúsculas) y devuelve el `init` nuevo. */
export async function withEvidenceHeaders(input: unknown, init: RequestInit | undefined, apiBase: string): Promise<RequestInit | undefined> {
  const url = requestUrl(input);
  if (!apiBase || !url.startsWith(apiBase)) return init;

  // Acción reenviada desde una cola sin conexión: lleva en el cuerpo el sello de ubicación y hora del momento en que se hizo (ver
  // `evidenceQueue.ts`). Se quita del cuerpo y sus valores pasan a cabeceras, en lugar de la ubicación y hora de la sincronización.
  let stampHeaders: Record<string, string> | null = null;
  if (typeof init?.body === 'string' && isMutatingMethod(requestMethod(input, init))) {
    const taken = takeStampFromBody(init.body);
    if (taken.body !== init.body) init = { ...init, body: taken.body };
    stampHeaders = headersFromStamp(taken.stamp);
  }

  const headers = new Headers(init?.headers ?? (input && typeof input === 'object' && 'headers' in input ? (input as Request).headers : undefined));
  try {
    if (!headers.has('X-Device-Uid')) headers.set('X-Device-Uid', await getDeviceUid());
  } catch {
    /* sin identificador: la petición sigue */
  }
  // Equipo tal como lo ve Guardify y versión de la app (el servidor exige una versión mínima).
  const { deviceId } = getGuardifyIdentity();
  if (deviceId && !headers.has('X-Guardify-Device')) headers.set('X-Guardify-Device', deviceId);
  if (!headers.has('X-App-Version')) {
    try {
      const version = String(getEmbeddedAppVersionInfo().version ?? '').trim();
      if (version) headers.set('X-App-Version', version);
    } catch {
      /* sin versión: el servidor la trata como una app anterior */
    }
  }
  if (stampHeaders) {
    // El sello manda sobre las cabeceras del momento que `authedFetch` pudo haber puesto (no se mezclan valores de dos momentos).
    for (const k of ['X-Evidence-Lat', 'X-Evidence-Lng', 'X-Evidence-At', 'X-Evidence-Perm', 'X-Evidence-Id']) headers.delete(k);
    for (const [k, v] of Object.entries(stampHeaders)) headers.set(k, v);
  } else if (isMutatingMethod(requestMethod(input, init))) {
    const evidence = await getEvidenceHeaders();
    for (const [k, v] of Object.entries(evidence)) if (!headers.has(k)) headers.set(k, v);
  }
  return { ...(init ?? {}), headers };
}

/** Valor de una cabecera de `init.headers` (objeto, arreglo o `Headers`), sin distinguir mayúsculas. */
function headerValue(headers: unknown, name: string): string | null {
  try {
    if (!headers) return null;
    const lower = name.toLowerCase();
    if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name);
    if (Array.isArray(headers)) {
      const hit = (headers as [string, string][]).find(([k]) => String(k).toLowerCase() === lower);
      return hit ? String(hit[1]) : null;
    }
    for (const [k, v] of Object.entries(headers as Record<string, unknown>)) if (k.toLowerCase() === lower) return String(v);
  } catch {
    /* sin cabecera */
  }
  return null;
}

export function installEvidenceFetch(): void {
  if (g.__evidenceFetchInstalled || typeof g.fetch !== 'function') return;
  g.__evidenceFetchInstalled = true;
  const original = g.fetch.bind(globalThis);
  g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let nextInit = init;
    try {
      const apiBase = String(apiServer() ?? '').replace(/\/+$/, '');
      // Issue #252: antes de guardar algo la app exige el GPS encendido. Se omite en los reenvíos de la cola sin conexión (ya llevan el sello de cuando se
      // hicieron) y con la app en segundo plano (no hay a quién avisar).
      const esReenvio = typeof init?.body === 'string' && takeStampFromBody(init.body).stamp !== undefined;
      if (debeExigirUbicacion({ url: requestUrl(input), apiBase, method: requestMethod(input, init), esReenvioDeCola: esReenvio, appActiva: AppState.currentState === 'active' })) {
        await exigirUbicacionParaAccion();
      }
      nextInit = await withEvidenceHeaders(input, init, apiBase);
    } catch (e) {
      if (e instanceof Error && e.name === 'UbicacionApagadaError') throw e;
      nextInit = init;
    }
    // Una escritura que el servidor ya negó por falta de permiso no se vuelve a enviar durante un rato (la cola sin conexión la reintentaba en
    // cada sincronización): se responde el mismo 403 sin salir a la red. La acción sigue en la cola y se reintenta cuando pasa ese tiempo.
    const method = requestMethod(input, nextInit);
    const url = requestUrl(input);
    const idempotencyKey = headerValue(nextInit?.headers, 'Idempotency-Key');
    const key = denialKey(method, url, nextInit?.body, idempotencyKey);
    const blocked = recentDenial(key);
    if (blocked) {
      // No sale a la red, pero si la persona volvió a intentarlo tiene que ver el aviso. Los reenvíos de la cola no: se repiten solos cada minuto.
      if (!isStampId(headerValue(nextInit?.headers, 'X-Evidence-Id'))) emitPermissionNotice(blocked.permission);
      return deniedResponse(blocked.permission);
    }

    const response = await original(input as RequestInfo, nextInit);
    // Si era el envío de un pendiente, se anota por qué no se aceptó (o se borra el motivo anterior) para mostrarlo en «Sincronizaciones».
    const pendiente = claveDePeticion({ url, method, body: nextInit?.body, stampId: headerValue(nextInit?.headers, 'X-Evidence-Id') });
    if (pendiente) void observarRespuesta(pendiente, response.clone());
    // El servidor exige otra versión de la app (HTTP 426): se avisa a la app para que lo muestre. La respuesta sigue su camino.
    if (response.status === 426) void notifyIfUpdateRequired(response);
    // El servidor niega el permiso (403 `permission_denied|<permiso>`): se avisa una vez, se recuerda la acción y la respuesta lleva el texto para
    // la persona (las pantallas muestran `message`). Si venía de una cola sin conexión y el mensaje es `permission_denied|…`, se anota el identificador de su sello para quitarla de la cola (issue #211).
    if (response.status === 403) {
      // La acción viene de una cola sin conexión si lleva el identificador de su sello (`X-Evidence-Id`).
      const queueActionId = headerValue(nextInit?.headers, 'X-Evidence-Id');
      const denial = await notifyIfPermissionDenied(response, { method, url, body: nextInit?.body, idempotencyKey });
      if (denial) {
        if (denial.removable) void rememberDeniedQueueAction(queueActionId, denial.permission);
        return friendlyPermissionResponse(response, denial.permission);
      }
    }
    return response;
  };
}

installEvidenceFetch();
