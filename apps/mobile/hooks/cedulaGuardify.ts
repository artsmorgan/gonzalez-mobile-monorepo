/**
 * Comparar la cédula del empleado con el `externalUserId` que Guardify conoce (#248).
 *
 * Antes se comparaban como texto exacto: `1-0234-0567` en Guardify y `102340567` en la app no coincidían, la app creía que Guardify no gobierna a la
 * persona y el menú volvía a la regla de siempre (rol y división de la marca), mostrando pantallas que su rol no tiene. Ahora se ignoran guiones, puntos,
 * espacios y mayúsculas. Módulo puro: se prueba en Node.
 */
export function normalizeCedula(value: unknown): string {
  return String(value ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/** ¿Es la misma cédula? Una cédula vacía nunca coincide con nada (ni con otra vacía). */
export function sameCedula(a: unknown, b: unknown): boolean {
  const x = normalizeCedula(a);
  return x !== '' && x === normalizeCedula(b);
}
