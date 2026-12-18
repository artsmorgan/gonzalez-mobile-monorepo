/**
 * Cabeceras de evidencia hacia Planillas (issue #252). Planillas acepta seis cabeceras `X-Audit-*` en sus escrituras: si llega una deben llegar las seis y ser
 * válidas, o responde `400 INVALID_AUDIT_HEADERS` y la acción NO se ejecuta. Por eso aquí todo es «todo o nada» y, si Planillas aun así las rechaza,
 * la llamada se repite una vez sin cabeceras: la acción del guarda no se puede perder por la evidencia.
 *
 * Ubicación: si la app mandó su hora pero no coordenadas (GPS encendido sin posición) se usa el respaldo 0,0 SOLO hacia Planillas, que exige las
 * seis. La evidencia propia de MonitoreApp guarda null en ese caso (`evidencia.ts`, origen `sin_gps`).
 *
 * Apagado por defecto: se enciende con `PLANILLAS_AUDIT_HEADERS=on` (la API nueva de Planillas solo está en pruebas).
 */
import { ahoraCostaRicaMs, contenidoFirmado, huellaSha256, type AccionEvidencia } from "./evidencia";

export type DatosAuditoria = {
    dispositivo: unknown;
    latitud: unknown;
    longitud: unknown;
    cedula: unknown;
    firma: unknown;
    /** ISO 8601 con zona, p. ej. `2026-12-13T10:15:00-06:00`. */
    timestamp: unknown;
};

const RE_DISPOSITIVO = /^[A-Za-z0-9._:-]{1,128}$/;
const RE_CEDULA = /^[A-Za-z0-9-]{1,30}$/;
const RE_FIRMA = /^[\x21-\x7E]{1,512}$/;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const decimal = (v: unknown, max: number): string | null => {
    const s = String(v ?? "").trim();
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    return Math.abs(Number(s)) <= max ? s : null;
};

/** ¿Está encendido el envío de cabeceras a Planillas? */
export const auditoriaPlanillasActiva = (env: Record<string, string | undefined> = process.env): boolean => String(env.PLANILLAS_AUDIT_HEADERS ?? "").trim().toLowerCase() === "on";

/** Las seis cabeceras si TODOS los datos son válidos; `{}` si falta o está fuera de formato alguno (una de menos bloquearía la acción). */
export function cabecerasAuditoriaPlanillas(d: DatosAuditoria | null | undefined): Record<string, string> {
    if (!d) return {};
    const dispositivo = String(d.dispositivo ?? "").trim();
    const cedula = String(d.cedula ?? "").trim();
    const firma = String(d.firma ?? "").trim();
    const timestamp = String(d.timestamp ?? "").trim();
    const lat = decimal(d.latitud, 90);
    const lng = decimal(d.longitud, 180);
    if (!RE_DISPOSITIVO.test(dispositivo) || !RE_CEDULA.test(cedula) || !RE_FIRMA.test(firma) || !RE_FECHA.test(timestamp) || lat == null || lng == null) return {};
    if (Number.isNaN(Date.parse(timestamp))) return {};
    return {
        "X-Audit-Device-Id": dispositivo,
        "X-Audit-Latitude": lat,
        "X-Audit-Longitude": lng,
        "X-Audit-Cedula": cedula,
        "X-Audit-Signature": firma,
        "X-Audit-Timestamp": timestamp,
    };
}

const coord = (v: unknown, max: number): string | null => decimal(v, max);

/**
 * Cabeceras para una escritura a Planillas hecha desde la app, con los mismos datos que la evidencia de esa acción. Alta: la firma lleva `registro_id`
 * en null (el registro aún no existe). Devuelve `{}` si el envío está apagado o falta el equipo o la cédula (consola de Guardify, por ejemplo).
 */
export function cabecerasDeAccion(p: {
    tabla: string;
    accion?: AccionEvidencia;
    headers: Record<string, string | undefined>;
    actor: { id?: unknown; cedula?: unknown; sessionId?: unknown; gdev?: unknown } | null;
    ahoraMs?: number;
    env?: Record<string, string | undefined>;
    /** Motivo de por qué no se mandan (para el log). */
    alOmitir?: (motivo: string) => void;
}): Record<string, string> {
    if (!auditoriaPlanillasActiva(p.env)) return {};
    const h = p.headers;
    const omitir = (m: string) => { p.alOmitir?.(m); return {}; };
    const dispositivo = String(h["x-guardify-device"] || h["x-device-uid"] || p.actor?.gdev || "").trim();
    const cedula = String(p.actor?.cedula ?? "").trim();
    if (!dispositivo) return omitir("sin equipo");
    if (!cedula) return omitir("sin cédula");
    const hAt = Number(h["x-evidence-at"]);
    const ms = Number.isFinite(hAt) && hAt > 0 ? hAt : (p.ahoraMs ?? ahoraCostaRicaMs());
    let lat = coord(h["x-evidence-lat"], 90);
    let lng = coord(h["x-evidence-lng"], 180);
    if (lat == null || lng == null) {
        // Sin posición: respaldo 0,0 hacia Planillas (la marca no puede perderse por falta de GPS). Con el permiso negado la app ya no deja seguir.
        lat = "0";
        lng = "0";
    }
    const fecha = new Date(ms).toISOString().slice(0, 19); // hora de reloj de Costa Rica (UTC-6) guardada en campos UTC
    const usuarioId = Number(p.actor?.id);
    const contenido = contenidoFirmado({
        tabla: p.tabla,
        registroId: null as unknown as number,
        accion: p.accion ?? "UPDATE",
        cedula,
        usuarioId: Number.isFinite(usuarioId) && usuarioId > 0 ? usuarioId : null,
        sesionId: String(p.actor?.sessionId ?? "").trim() || null,
        latitud: lat,
        longitud: lng,
        dispositivo,
        capturadoEn: fecha,
    });
    const cab = cabecerasAuditoriaPlanillas({ dispositivo, latitud: lat, longitud: lng, cedula, firma: huellaSha256(contenido), timestamp: `${fecha}-06:00` });
    return Object.keys(cab).length ? cab : omitir("dato fuera de formato");
}

/** ¿Planillas rechazó las cabeceras de evidencia? (400 `INVALID_AUDIT_HEADERS`, en la respuesta de axios). */
export function esErrorCabecerasAuditoria(e: unknown): boolean {
    const r = (e as { response?: { status?: number; data?: unknown } } | null)?.response;
    if (!r || Number(r.status) !== 400) return false;
    try { return JSON.stringify(r.data ?? "").includes("INVALID_AUDIT_HEADERS"); } catch { return false; }
}

/**
 * Hace la llamada con las cabeceras y, si Planillas las rechaza, la repite UNA vez sin ellas y avisa por `alFallar` (para `error_logs`).
 * Sin cabeceras se llama directo, una sola vez.
 */
export async function conAuditoriaPlanillas<T>(cabeceras: Record<string, string>, enviar: (extra: Record<string, string>) => Promise<T>, alFallar?: (e: unknown) => void | Promise<void>): Promise<T> {
    if (!Object.keys(cabeceras).length) return enviar({});
    try {
        const respuesta = await enviar(cabeceras);
        console.log("[auditoria-planillas] cabeceras X-Audit enviadas y aceptadas por Planillas"); // sin valores: llevan cédula y ubicación
        return respuesta;
    } catch (e) {
        if (!esErrorCabecerasAuditoria(e)) throw e;
        try { await alFallar?.(e); } catch { /* el aviso no puede impedir el reintento */ }
        return enviar({});
    }
}

/** Atajo para las rutas: toma las cabeceras de la petición (`req.headers`) y la persona autenticada (`payload` del token). */
export function cabecerasDePeticion(req: { headers: { forEach: (cb: (value: string, key: string) => void) => void } }, payload: unknown, tabla: string, accion: AccionEvidencia = "UPDATE", alOmitir?: (motivo: string) => void): Record<string, string> {
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    return cabecerasDeAccion({ tabla, accion, headers, actor: (payload ?? null) as never, alOmitir });
}
