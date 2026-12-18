/**
 * Fecha de calendario (mediodía local) de un valor de fecha que entrega el servidor. Las columnas de fecha (`@db.Date`, como `fecha_inicio` y `fecha_fin`
 * de una actividad) llegan como `2026-12-01T00:00:00.000Z`: leerlas con `new Date(...)` y los getters locales daba el día ANTERIOR en Costa Rica (UTC-6).
 * El día es el de los primeros 10 caracteres, sin convertir la zona horaria.
 */
export function fechaCalendarioDesdeServidor(valor: string | Date | null | undefined, respaldo: Date = new Date()): Date {
  const texto = valor instanceof Date ? (Number.isNaN(valor.getTime()) ? '' : valor.toISOString()) : String(valor ?? '');
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto);
  if (!m) return new Date(respaldo.getFullYear(), respaldo.getMonth(), respaldo.getDate(), 12, 0, 0, 0);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
}
