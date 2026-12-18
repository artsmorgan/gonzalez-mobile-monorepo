/**
 * Rotación del refresh token con margen de gracia (rebote al login, E2E #202).
 *
 * El refresh token es de un solo uso: al renovar, el viejo se revoca y se crea el nuevo. Si la respuesta con el token nuevo se pierde (corte de red,
 * plazo agotado en el teléfono) el cliente solo conserva el viejo, que ya está revocado: todo intento siguiente daba 401 y la persona volvía al login
 * aunque su sesión era válida. Además la rotación no era atómica (si fallaba el `create`, el viejo quedaba revocado sin sucesor) ni segura ante dos
 * renovaciones simultáneas.
 *
 * Ahora:
 *  - Todo ocurre en UNA transacción. El viejo se «reclama» con `updateMany({ revoked: false })` (si dos renovaciones llegan a la vez, solo una lo
 *    reclama) y se anota en él `updated_at` (cuándo se rotó) y `updated_by` (el id de su sucesor).
 *  - MARGEN DE GRACIA (`REFRESH_GRACE_MS`, 2 min): un token ya rotado se acepta de nuevo SOLO si se rotó hace menos que eso Y su sucesor sigue sin
 *    revocar y es de la misma persona. Si la persona cerró sesión, volvió a iniciar, un administrador revocó, o el sucesor ya se usó, el sucesor está
 *    revocado y el token viejo NO se acepta: el margen no resucita sesiones cerradas. En el reintento se revoca el sucesor «perdido» y se crea otro.
 *  - Un token revocado por cierre de sesión, inicio de sesión o el script de revocación no tiene `updated_at`/`updated_by` y nunca entra al margen.
 *
 * Módulo sin Next ni Prisma importados: recibe el cliente por parámetro para probarlo en Node. Debe ser idéntico en `gonzalez-mobile-monorepo`
 * (`apps/server/utils`) y en `gonzalez-mobile-dynamic-api` (`utils`).
 */
import crypto from "crypto";

export const REFRESH_GRACE_MS = 2 * 60 * 1000;
const REFRESH_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export const hashToken = (token: string): string => crypto.createHash("sha256").update(token).digest("hex");

export type RotationInput = {
    empleadoId: number;
    oldRefreshToken: string;
    newRefreshToken: string;
    oldSessionId: string;
    newSessionId: string;
    deviceName: string | null;
    loginMarca: { nombre_empleado?: string; cedula_empleado?: string; fecha_hora?: string | Date };
};

export type RotationResult = { status: number; body: { status: boolean; message?: string; reusedWithinGrace?: boolean } };

type StoredToken = { id: number; revoked: boolean; empleadoId: number; sessionId: string; expiresAt: Date; updated_at: Date | null; updated_by: number | null };

/** ¿Un token revocado está dentro del margen? (se rotó hace poco y apunta a su sucesor). Puro. */
export function dentroDelMargen(t: Pick<StoredToken, "revoked" | "updated_at" | "updated_by">, ahora: Date, graceMs: number = REFRESH_GRACE_MS): boolean {
    if (!t.revoked || !t.updated_at || t.updated_by == null) return false;
    const edad = ahora.getTime() - new Date(t.updated_at).getTime();
    return edad >= -5_000 && edad <= graceMs; // tolera 5 s de diferencia de relojes
}

const reject = (status: number, message: string): RotationResult => ({ status, body: { status: false, message } });

export async function rotarRefreshToken(
    prisma: any,
    input: RotationInput,
    opts: { ahora?: () => Date; graceMs?: number } = {},
): Promise<RotationResult> {
    const ahora = (opts.ahora ?? (() => new Date()))();
    const graceMs = opts.graceMs ?? REFRESH_GRACE_MS;

    const stored: StoredToken | null = await prisma.refresh_token.findFirst({ where: { token: hashToken(input.oldRefreshToken) } });
    if (!stored) return reject(401, "Refresh token inválido");
    if (stored.empleadoId !== input.empleadoId) return reject(401, "Refresh token inválido");
    if (new Date(stored.expiresAt) < ahora) return reject(403, "Refresh token expirado");
    if (input.oldSessionId !== stored.sessionId) return reject(401, "Sesión no válida");

    const fechaHora = input.loginMarca.fecha_hora ? new Date(input.loginMarca.fecha_hora) : ahora;
    const nuevo = (tx: any) =>
        tx.refresh_token.create({
            data: {
                token: hashToken(input.newRefreshToken),
                empleadoId: input.empleadoId,
                sessionId: input.newSessionId,
                createdAt: fechaHora,
                expiresAt: new Date(ahora.getTime() + REFRESH_LIFETIME_MS),
                revoked: false,
                device: input.deviceName,
            },
        });

    return prisma.$transaction(async (tx: any): Promise<RotationResult> => {
        // 1) Rotación normal: se reclama el token (solo una renovación lo consigue).
        if (!stored.revoked) {
            const reclamado = await tx.refresh_token.updateMany({ where: { id: stored.id, revoked: false }, data: { revoked: true, updated_at: ahora } });
            if (reclamado.count === 1) {
                const creado = await nuevo(tx);
                await tx.refresh_token.update({ where: { id: stored.id }, data: { updated_by: creado.id } });
                await tx.c_login_marca_almuerzo.create({
                    data: {
                        nombre_empleado: String(input.loginMarca.nombre_empleado ?? ""),
                        cedula_empleado: String(input.loginMarca.cedula_empleado ?? ""),
                        fecha_hora: fechaHora,
                        device: input.deviceName ?? "",
                        session_id: input.newSessionId,
                    },
                });
                return { status: 200, body: { status: true } };
            }
        }
        // 2) Ya estaba rotado (o lo rotó otra renovación a la vez): solo dentro del margen y con su sucesor vivo.
        const actual: StoredToken | null = await tx.refresh_token.findUnique({ where: { id: stored.id } });
        if (!actual || !dentroDelMargen(actual, ahora, graceMs)) return reject(401, "Refresh token inválido");
        const sucesor = await tx.refresh_token.findUnique({ where: { id: Number(actual.updated_by) } });
        if (!sucesor || sucesor.revoked || sucesor.empleadoId !== input.empleadoId) return reject(401, "Refresh token inválido");
        // El sucesor «perdido» (la respuesta nunca llegó) se revoca y se entrega uno nuevo.
        await tx.refresh_token.update({ where: { id: sucesor.id }, data: { revoked: true, updated_at: ahora } });
        const creado = await nuevo(tx);
        await tx.refresh_token.update({ where: { id: sucesor.id }, data: { updated_by: creado.id } });
        await tx.refresh_token.update({ where: { id: stored.id }, data: { updated_by: creado.id } });
        return { status: 200, body: { status: true, reusedWithinGrace: true } };
    });
}
