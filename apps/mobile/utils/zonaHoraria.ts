/**
 * Zona horaria de la empresa y hora «de pared» en la app, en UN solo lugar (#247, F6; desfase de 6 horas). Igual que `apps/server/utils/zonaHoraria.ts`.
 *
 * La app trabaja con la hora de PARED: la que entrega `/api/server-time` (`current_time`), un epoch cuyos campos UTC son el reloj de la zona de la empresa. Es el mismo valor
 * que el servidor guarda, así que se manda y se guarda sin cambios. `aPared` convierte un instante real a esa hora (sin depender de la zona del dispositivo) y se usa cuando
 * todavía no hay hora del servidor (equipo sin conexión desde el inicio): antes se usaba el instante real y la acción llegaba con 6 horas de adelanto (#218).
 */
export const ZONA_HORARIA = 'America/Costa_Rica';

/** Costa Rica es UTC-6 todo el año; solo se usa si el dispositivo no tiene `Intl` con zonas. */
const DESFASE_RESPALDO_MS = -6 * 3600_000;

/** Milisegundos que la hora de pared se adelanta o atrasa del instante real (Costa Rica: -21 600 000). */
export function desfaseMs(instante: Date, zona: string = ZONA_HORARIA): number {
  try {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: zona, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p: Record<string, number> = {};
    for (const x of f.formatToParts(instante)) if (x.type !== 'literal') p[x.type] = Number(x.value);
    const ms = instante.getTime() - Math.floor(instante.getTime() / 1000) * 1000;
    const v = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second, ms) - instante.getTime();
    return Number.isFinite(v) ? v : DESFASE_RESPALDO_MS;
  } catch {
    return DESFASE_RESPALDO_MS;
  }
}

/** Instante real → hora de pared de la zona de la empresa, como un `Date` cuyos campos UTC son el reloj de esa zona. */
export function aPared(instante: Date, zona: string = ZONA_HORARIA): Date {
  if (!(instante instanceof Date) || Number.isNaN(instante.getTime())) return new Date(NaN);
  return new Date(instante.getTime() + desfaseMs(instante, zona));
}

/** Hora de pared de ahora, en milisegundos (la misma convención que `getHoraAccion`). */
export const ahoraParedMs = (): number => aPared(new Date()).getTime();
