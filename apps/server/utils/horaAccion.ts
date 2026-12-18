import { ZONA_HORARIA, aPared } from "./zonaHoraria";

export const ZONA_HORARIA_CR = ZONA_HORARIA;

/** Cuánto puede ir una hora de la app por delante de la hora de pared de ahora (el reloj del equipo y el del servidor no coinciden al segundo). */
export const TOLERANCIA_RELOJ_MS = 5 * 60_000;

/**
 * Hora «de pared» de Costa Rica para guardar en la base (el servidor guarda el reloj de Costa Rica dentro de campos UTC) a partir de la `hora_accion` que manda la app.
 *
 * La app trabaja con la hora que le da `/api/server-time` (`current_time`), que YA es hora de pared: `hora_accion` llega, normalmente, en hora de pared y se guarda tal
 * cual: es el MISMO valor en la app y en el servidor. Pero una versión de la app que no tenía esa hora (equipo sin conexión desde el inicio) mandaba el instante real, que es
 * 6 horas MÁS TARDE que la hora de pared (#218): una `hora_accion` adelantada respecto de la hora de pared de AHORA es imposible (una acción no ocurre en el futuro), así
 * que se toma por instante real y se convierte. Sin `hora_accion` o con una fecha inválida usa `ahora`.
 */
export function horaDePared(horaAccion: Date | null | undefined, ahora: Date = new Date()): Date {
    const paredAhora = aPared(ahora, ZONA_HORARIA_CR);
    if (!(horaAccion instanceof Date) || Number.isNaN(horaAccion.getTime())) return paredAhora;
    return horaAccion.getTime() > paredAhora.getTime() + TOLERANCIA_RELOJ_MS ? aPared(horaAccion, ZONA_HORARIA_CR) : horaAccion;
}
