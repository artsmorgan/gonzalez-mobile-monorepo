/**
 * Protección de la sesión contra cierres injustificados («rebote al login», issue de la E2E #202).
 *
 * Antes, la renovación del token devolvía `false` ante CUALQUIER fallo (red caída, tiempo agotado, 5xx, respuesta que no es JSON) y quien la llamaba
 * cerraba la sesión: un instante de mala señal devolvía a la persona al login aunque su sesión fuera válida. Aquí se separa la causa:
 *  - `rejected`  el servidor rechazó el token (401/403/400/404 o `status:false`): la sesión de verdad no sirve → se cierra, como siempre.
 *  - `transient` no se pudo saber (red, tiempo, 5xx, 429, respuesta ilegible, no se pudo guardar el token nuevo): NO se cierra la sesión.
 *
 * Las cuatro piezas son puras (sin Expo / React Native) para probarlas en Node:
 *  1. `classifyRefreshResponse` y `runRefreshWithRetry`: decidir y reintentar la renovación.
 *  2. La bandera de «fallo pasajero reciente» y `shouldSkipLogout`: los cierres que nacen de una renovación fallida pasajera se omiten. Los cierres
 *     confirmados por el servidor (sesión revocada, token inválido) o pedidos por la persona van con `force` y siempre se hacen.
 *  3. `resolveStoredSession`: las credenciales que «faltan» se vuelven a leer antes de darlas por perdidas, y si el almacén seguro dio error no se
 *     cierra la sesión.
 *  4. `recordSessionClose`: bitácora local de cada cierre (o cierre omitido) con su motivo, para saber qué lo provocó.
 *
 * Lo que NO cambia: una falta de permiso de Guardify (`permission_denied`) nunca cierra la sesión; sigue tratándose en `apiFailure.ts`.
 */

export type RefreshOutcome = 'ok' | 'rejected' | 'transient';
export type RefreshAttempt = { outcome: RefreshOutcome; /** `false` si repetir no tiene sentido (p. ej. el servidor ya rotó el token y el nuevo no se pudo guardar). */ retryable?: boolean };

/** Resultado de una renovación a partir de la respuesta HTTP: `null` si fue exitosa (se sigue leyendo el cuerpo). */
export function classifyRefreshResponse(status: number): 'rejected' | 'transient' | null {
  if (status >= 200 && status < 300) return null;
  if (status >= 500 || status === 408 || status === 425 || status === 429) return 'transient';
  return 'rejected';
}

export const REFRESH_RETRY_DELAYS_MS: readonly number[] = [800, 2000];

/** Repite la renovación mientras el fallo sea pasajero y reintentable; devuelve el último resultado. */
export async function runRefreshWithRetry(
  attempt: () => Promise<RefreshAttempt>,
  opts: { delaysMs?: readonly number[]; sleep?: (ms: number) => Promise<void> } = {},
): Promise<RefreshOutcome> {
  const delays = opts.delaysMs ?? REFRESH_RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let i = 0; ; i++) {
    let res: RefreshAttempt;
    try {
      res = await attempt();
    } catch {
      res = { outcome: 'transient' };
    }
    if (res.outcome !== 'transient' || res.retryable === false || i >= delays.length) return res.outcome;
    await sleep(delays[i]!);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Bandera de fallo pasajero

/** Cuánto tiempo, tras un fallo pasajero de la renovación, los cierres de sesión que no son confirmados por el servidor se omiten. */
export const TRANSIENT_WINDOW_MS = 20_000;
let transientAt = 0;

export const markRefreshTransient = (now: number = Date.now()): void => {
  transientAt = now;
};
export const clearRefreshTransient = (): void => {
  transientAt = 0;
};
export const refreshTransientRecent = (now: number = Date.now()): boolean => transientAt > 0 && now - transientAt <= TRANSIENT_WINDOW_MS;

export type LogoutOptions = {
  /** Cierre confirmado (la persona lo pidió, o el servidor revocó / invalidó la sesión): se hace siempre. */
  force?: boolean;
  /** Por qué se cierra (para la bitácora). */
  reason?: string;
};

/** ¿Se omite este cierre? Solo los NO forzados que vienen justo después de una renovación fallida por motivos pasajeros. */
export const shouldSkipLogout = (opts: LogoutOptions | undefined, now: number = Date.now()): boolean => !opts?.force && refreshTransientRecent(now);

// ---------------------------------------------------------------------------------------------------------------------------------
// Lectura de las credenciales guardadas

/** Se anota cuando el almacén seguro dio ERROR al leer (no cuando simplemente no hay valor). */
let credentialReadFailureAt = 0;
export const noteCredentialReadFailure = (now: number = Date.now()): void => {
  credentialReadFailureAt = now;
};
export const CREDENTIAL_READ_FAILURE_WINDOW_MS = 10_000;
export const credentialReadFailedRecently = (now: number = Date.now()): boolean =>
  credentialReadFailureAt > 0 && now - credentialReadFailureAt <= CREDENTIAL_READ_FAILURE_WINDOW_MS;
/** Solo pruebas. */
export const resetSessionGuard = (): void => {
  transientAt = 0;
  credentialReadFailureAt = 0;
};

export type StoredSession = { access: string; refresh: string; createdAt: string };
export type StoredSessionResult =
  | { kind: 'ok'; session: StoredSession }
  | { kind: 'missing' }
  /** Faltan credenciales pero el almacén seguro dio error al leer: no es una sesión perdida, no se cierra. */
  | { kind: 'unreadable' };

/**
 * Lee las credenciales; si falta alguna espera un momento y vuelve a leer una vez (el almacén seguro puede tardar en estar listo al abrir la app o
 * al desbloquear el teléfono). Si siguen faltando y el almacén dio error en esa lectura → `unreadable` (no cerrar); si no → `missing`.
 */
export async function resolveStoredSession(
  read: () => Promise<{ access: string | null; refresh: string | null; createdAt: string | null }>,
  opts: { retryDelayMs?: number; sleep?: (ms: number) => Promise<void>; failedRecently?: () => boolean } = {},
): Promise<StoredSessionResult> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const failedRecently = opts.failedRecently ?? (() => credentialReadFailedRecently());
  const complete = (v: { access: string | null; refresh: string | null; createdAt: string | null }): StoredSession | null =>
    v.access && v.refresh && v.createdAt ? { access: v.access, refresh: v.refresh, createdAt: v.createdAt } : null;
  let first: Awaited<ReturnType<typeof read>> | null = null;
  try {
    first = await read();
  } catch {
    noteCredentialReadFailure();
  }
  const s1 = first ? complete(first) : null;
  if (s1) return { kind: 'ok', session: s1 };
  await sleep(opts.retryDelayMs ?? 400);
  let second: Awaited<ReturnType<typeof read>> | null = null;
  try {
    second = await read();
  } catch {
    noteCredentialReadFailure();
  }
  const s2 = second ? complete(second) : null;
  if (s2) return { kind: 'ok', session: s2 };
  return failedRecently() ? { kind: 'unreadable' } : { kind: 'missing' };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Bitácora de cierres de sesión

export const SESSION_CLOSE_LOG_KEY = 'session_close_log_v1';
export const SESSION_CLOSE_LOG_MAX = 20;
export type SessionCloseEntry = {
  at: string;
  /** `closed`: se cerró; `skipped`: se omitió por un fallo pasajero. */
  action: 'closed' | 'skipped';
  reason: string;
  detail?: string;
};
type LogStorage = { getItem: (k: string) => Promise<string | null>; setItem: (k: string, v: string) => Promise<void> };

/** Agrega una entrada (las últimas 20). Nunca lanza: la bitácora no puede romper un cierre de sesión. Sin datos personales ni credenciales. */
export async function recordSessionClose(storage: LogStorage, entry: Omit<SessionCloseEntry, 'at'>, now: number = Date.now()): Promise<void> {
  try {
    const raw = await storage.getItem(SESSION_CLOSE_LOG_KEY);
    let list: SessionCloseEntry[] = [];
    try {
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) list = parsed.filter((e) => e && typeof e === 'object' && typeof e.at === 'string');
    } catch {
      list = [];
    }
    list.push({ at: new Date(now).toISOString(), ...entry, reason: String(entry.reason).slice(0, 80), ...(entry.detail ? { detail: String(entry.detail).slice(0, 200) } : {}) });
    await storage.setItem(SESSION_CLOSE_LOG_KEY, JSON.stringify(list.slice(-SESSION_CLOSE_LOG_MAX)));
  } catch {
    /* sin bitácora */
  }
}
