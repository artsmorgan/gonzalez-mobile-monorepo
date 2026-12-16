/**
 * Lógica pura de la comprobación de ubicación antes de guardar una acción (issue #252). Sin dependencias de React Native para poder probarla.
 *
 * Regla: antes de enviar una escritura a la API la app exige el GPS. Si el servicio de ubicación del teléfono está apagado, o la app no tiene
 * permiso, no sigue: avisa «Enciende la ubicación para continuar» y lleva a los ajustes. Si el GPS está encendido pero no da posición, la acción
 * SÍ sigue (el servidor usa 0,0 hacia Planillas y guarda null en su evidencia): eso no se decide aquí, solo se comprueba que esté encendido.
 */
export const MENSAJE_UBICACION = 'Enciende la ubicación para continuar';

export type EstadoUbicacion = { serviciosActivos: boolean; permisoConcedido: boolean; puedePreguntar: boolean };
export type DecisionUbicacion = 'continuar' | 'pedir_permiso' | 'avisar';

export function decidirUbicacion(e: EstadoUbicacion): DecisionUbicacion {
  if (!e.serviciosActivos) return 'avisar';
  if (e.permisoConcedido) return 'continuar';
  return e.puedePreguntar ? 'pedir_permiso' : 'avisar';
}

/** Rutas que nunca se frenan: sesión, avisos de error, registro del equipo y versión (no son acciones del guarda). */
const RUTAS_LIBRES = /\/api\/(login|logout|refresh|auth|session|error|device|guardify|app-version|notification|push|log|evidence)/i;

export type PeticionUbicacion = { url: string; apiBase: string; method: string; esReenvioDeCola: boolean; appActiva: boolean };

/** ¿Esta petición debe comprobar el GPS antes de salir? Solo escrituras a la API, hechas con la app abierta y que no sean un reenvío de la cola sin conexión. */
export function debeExigirUbicacion(p: PeticionUbicacion): boolean {
  if (!p.apiBase || !p.url.startsWith(p.apiBase)) return false;
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(p.method.toUpperCase())) return false;
  if (p.esReenvioDeCola || !p.appActiva) return false;
  return !RUTAS_LIBRES.test(p.url.slice(p.apiBase.length));
}

/** Avisa a lo sumo una vez por ventana: varias peticiones seguidas no apilan alertas. */
export function puedeAvisarAhora(ultimoAvisoMs: number | null, ahoraMs: number, ventanaMs = 20_000): boolean {
  return ultimoAvisoMs == null || ahoraMs - ultimoAvisoMs >= ventanaMs;
}
