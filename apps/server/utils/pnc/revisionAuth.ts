import crypto from "node:crypto";

/**
 * Autenticación de la revisión programada del PNC automático (#233): la llama un proceso programado (un cron), no una persona de la app.
 * Va con una llave compartida: `Authorization: Bearer <llave>` o el encabezado `x-pnc-key`. La llave es `PNC_REVISION_KEY` en el servidor.
 * Si la variable no está definida (o es corta), la ruta queda **deshabilitada** (503) y el resto del servidor no se ve afectado.
 */
export const MIN_PNC_KEY_LENGTH = 24;

export type PncRevisionAuth = { ok: true } | { ok: false; status: 401 | 503; error: "unauthorized" | "not_configured"; message: string };

const sha = (s: string) => crypto.createHash("sha256").update(s).digest();

export function verifyPncRevisionKey(headers: Pick<Headers, "get">, env: Record<string, string | undefined> = process.env): PncRevisionAuth {
    const expected = (env.PNC_REVISION_KEY ?? "").trim();
    if (expected.length < MIN_PNC_KEY_LENGTH) {
        return { ok: false, status: 503, error: "not_configured", message: "La revisión del PNC automático no está configurada." };
    }
    const bearer = (headers.get("authorization") ?? "").trim();
    const provided = (bearer.toLowerCase().startsWith("bearer ") ? bearer.slice(7) : headers.get("x-pnc-key") ?? "").trim();
    // Comparación en tiempo constante sobre los hashes (longitudes iguales).
    if (!provided || !crypto.timingSafeEqual(sha(provided), sha(expected))) {
        return { ok: false, status: 401, error: "unauthorized", message: "Llave inválida." };
    }
    return { ok: true };
}
