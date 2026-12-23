/**
 * Un POST de entrega de puesto para un turno que ya tiene registro. Si lo creó la misma persona, es el reenvío de un envío que sí llegó
 * (la app se cansó de esperar la respuesta, o la acción sin conexión se reintenta): se responde como éxito para que la app la dé por enviada.
 * Devuelve ese registro, o null si el que existe es de otra persona (eso sigue siendo un conflicto, 409).
 */
export function entregaYaEnviada<T extends { created_by?: unknown }>(existentes: T[], empleadoId: number): T | null {
    return existentes.find((r) => Number(r?.created_by) === empleadoId) ?? null;
}
