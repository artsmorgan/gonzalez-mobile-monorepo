/**
 * Cambio de servidor sin perder lo pendiente (#214, issue 12 de la lista de Guardify). Parte PURA, sin dependencias de React Native: se prueba en Node.
 *
 * Cuando la política de Guardify cambia el servidor de la app, los datos locales (cachés y colas sin conexión) son del servidor ANTERIOR y se borran junto
 * con la sesión. Antes eso pasaba de inmediato y se perdía lo que la persona había hecho sin conexión. Ahora se aplica la MISMA regla del borrado remoto
 * (`guardifyWipe.ts`): mientras haya acciones pendientes en las colas se SIGUE con el servidor anterior (las colas se sincronizan contra él) y el cambio se
 * hace cuando la cola queda vacía o, como tope, a las 72 horas.
 */
import { decideWipe, WIPE_MAX_WAIT_MS } from './guardifyWipe';

/** Llave (en el almacén de Guardify, que el borrado conserva) del cambio de servidor que está esperando a que se sincronice lo pendiente. */
export const SERVER_SWITCH_PENDING_KEY = 'guardify.server_switch_pending';

export type ServerSwitchPending = { since: number; from: string | null; to: string };

/** Lo guardado en `SERVER_SWITCH_PENDING_KEY`; null si no hay nada o está dañado. `since` es la hora de `getHoraAccion` (reloj de Costa Rica, ms). */
export function parseServerSwitchPending(raw: unknown): ServerSwitchPending | null {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!v || typeof v !== 'object') return null;
    const since = Number((v as { since?: unknown }).since);
    const to = String((v as { to?: unknown }).to ?? '').trim();
    const fromRaw = (v as { from?: unknown }).from;
    const from = typeof fromRaw === 'string' && fromRaw.trim() ? fromRaw : null;
    return Number.isFinite(since) && since > 0 && to ? { since, from, to } : null;
  } catch {
    return null;
  }
}

export type ServerSwitchDecision =
  | { action: 'switch'; cause: 'synced' | 'deadline' }
  | { action: 'wait'; deadlineAt: number; remainingMs: number };

/**
 * ¿Se cambia ya de servidor? Sí si no queda nada por sincronizar o venció el plazo; si no, se espera con el servidor anterior.
 * `pending` es la cantidad de acciones pendientes en las colas (`countPendingActions`); `since`, desde cuándo se espera.
 */
export function decideServerSwitch(p: { pending: number; since: number; now: number; maxWaitMs?: number }): ServerSwitchDecision {
  const d = decideWipe({ order: { orderedAt: p.since, reason: 'wipe' }, pending: p.pending, now: p.now, maxWaitMs: p.maxWaitMs ?? WIPE_MAX_WAIT_MS });
  if (d.action === 'wipe') return { action: 'switch', cause: d.cause === 'deadline' ? 'deadline' : 'synced' };
  return { action: 'wait', deadlineAt: d.deadlineAt, remainingMs: d.remainingMs };
}
