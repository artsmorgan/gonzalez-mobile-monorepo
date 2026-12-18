/**
 * Qué hacer con un 403 en las funciones que llaman al servidor con `fetch` directo (`evaluationFunctions.ts`), issue #248.
 *
 * Antes TODAS cerraban la sesión ante cualquier 403 y lanzaban «Acceso denegado»: una acción rechazada por falta de permiso (Guardify,
 * `permission_denied|<permiso>`) devolvía a la persona al login. Ahora se separa la causa igual que `authedFetch` (`apiFailure.ts`):
 *  - `permission_denied`   → NO se cierra la sesión: se lanza `PermissionDeniedError` con el texto para la persona.
 *  - `device_not_approved` → NO se cierra la sesión: se muestra la pantalla de estado del equipo.
 *  - `session_revoked`     → se avisa con su mensaje y se cierra la sesión (un administrador la cerró).
 *  - cualquier otro 403    → se cierra la sesión, como siempre (token inválido).
 * Uso: `if (response.status === 403) { throw await handleForbidden(response, logout); }`
 */
import { classifyHttpFailure, failureUserMessage, parseSessionRevokedMessage } from './apiFailure';
import { handleDeviceNotApprovedResponse } from './deviceNotApproved';
import { eventBus } from './eventBus';
import { permissionFromBody } from './permissionDeniedNotice';
import type { LogoutOptions } from './sessionGuard';

/** Mismo evento que `SESSION_REVOKED_EVENT` de `authedFetch.ts` (una prueba comprueba que no se separen). */
export const SESSION_ENDED_BY_SERVER_EVENT = 'sessionEndedByServer';

/** El servidor negó el permiso para esta operación. La sesión sigue abierta; el mensaje es para mostrarlo a la persona. */
export class PermissionDeniedError extends Error {
  readonly code = 'permission_denied' as const;
  readonly permission: string | null;
  constructor(message: string, permission: string | null) {
    super(message);
    this.name = 'PermissionDeniedError';
    this.permission = permission;
  }
}

/**
 * Atiende un 403 y devuelve el error que hay que lanzar. Cierra la sesión (`logout`) solo cuando la causa lo exige.
 * `logout` es opcional: algunas funciones lo reciben como opcional.
 */
export async function handleForbidden(response: Response, logout?: ((opts?: LogoutOptions) => Promise<unknown>) | null): Promise<Error> {
  const payload = await response.clone().json().catch(() => null);
  const kind = classifyHttpFailure(403, payload) ?? 'forbidden';

  if (kind === 'permission_denied') {
    const message = (payload as { message?: unknown } | null)?.message;
    // Si el servidor mandó el código (`permission_denied|<permiso>`), el texto para la persona es el de siempre.
    const friendly = typeof message === 'string' && message.trim() && !/^permission_denied\|/.test(message.trim()) ? message.trim() : failureUserMessage(kind);
    return new PermissionDeniedError(friendly, permissionFromBody(payload));
  }

  if (kind === 'device_not_approved') {
    await handleDeviceNotApprovedResponse(response);
    return new Error(failureUserMessage(kind));
  }

  if (kind === 'session_revoked') {
    const reason = parseSessionRevokedMessage((payload as { message?: unknown } | null)?.message)?.reason ?? null;
    eventBus.emit(SESSION_ENDED_BY_SERVER_EVENT, { message: failureUserMessage(kind), reason });
    if (logout) await logout({ force: true, reason: 'sesión_revocada' });
    return new Error(failureUserMessage(kind));
  }

  // 403 que no es permiso de Guardify ni equipo ni revocación: token inválido → se cierra, como siempre.
  if (logout) await logout({ force: true, reason: 'servidor_403_token_invalido' });
  return new Error('Acceso denegado');
}
