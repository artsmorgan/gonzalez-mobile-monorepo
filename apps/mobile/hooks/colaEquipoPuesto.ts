/**
 * Orden de sincronización del equipo del puesto: ver `colaEquipoPuestoCore.ts` (reglas) y aquí el acceso a las colas guardadas en el teléfono.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CLAVE_COLA,
  ORDEN_COLA,
  accionesDeEquipo,
  claveAccion,
  horaDeAccion,
  leToca,
  puestoDeAccion,
} from './colaEquipoPuestoCore';
import type { ColaEquipo } from './colaEquipoPuestoCore';

export * from './colaEquipoPuestoCore';
const CLAVE_INTENTOS = 'equipo_cola_intentos_v1';

async function leerColas(): Promise<Partial<Record<ColaEquipo, any[]>>> {
  const colas: Partial<Record<ColaEquipo, any[]>> = {};
  for (const cola of ORDEN_COLA) {
    try {
      const raw = await AsyncStorage.getItem(CLAVE_COLA[cola]);
      const parsed = raw ? JSON.parse(raw) : [];
      colas[cola] = Array.isArray(parsed) ? parsed : [];
    } catch {
      colas[cola] = [];
    }
  }
  return colas;
}

async function leerIntentos(): Promise<Record<string, number>> {
  try {
    const raw = await AsyncStorage.getItem(CLAVE_INTENTOS);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Se llama antes de enviar una acción de una de las cuatro colas. Devuelve false si todavía no le toca (se queda en la cola para la siguiente
 * vuelta) y, si le toca, cuenta el intento (se limpia solo cuando la acción sale de la cola).
 */
export async function puedeEjecutarAccionEquipo(cola: ColaEquipo, accion: any): Promise<boolean> {
  try {
    const puestoId = puestoDeAccion(cola, accion);
    const horaMs = horaDeAccion(cola, accion);
    if (puestoId == null || horaMs == null) return true;
    const colas = await leerColas();
    const pendientes = accionesDeEquipo(colas);
    const clave = claveAccion(cola, accion);
    const intentos = await leerIntentos();
    const yo = pendientes.find((p) => p.clave === clave) ?? { cola, clave, puestoId, horaMs, indice: 0 };
    if (!leToca(yo, pendientes, intentos)) return false;
    // Cuenta el intento y descarta los contadores de acciones que ya no están pendientes.
    const vigentes = new Set(pendientes.map((p) => p.clave));
    const siguiente: Record<string, number> = {};
    for (const [k, v] of Object.entries(intentos)) if (vigentes.has(k)) siguiente[k] = v;
    siguiente[clave] = (siguiente[clave] ?? 0) + 1;
    await AsyncStorage.setItem(CLAVE_INTENTOS, JSON.stringify(siguiente));
    return true;
  } catch {
    return true; // ante un fallo del propio orden no se frena la sincronización
  }
}

async function contarPendientes(): Promise<number> {
  return accionesDeEquipo(await leerColas()).length;
}

/**
 * Repite las cuatro colas mientras sigan saliendo acciones: en cada vuelta cada puesto envía la más antigua que le toca, y las demás esperan a la siguiente.
 * Se detiene cuando no queda nada, cuando una vuelta no logra enviar nada o al llegar a `maxVueltas`.
 */
export async function ejecutarColasEquipoOrdenadas(colas: Array<() => Promise<void>>, maxVueltas = 8): Promise<void> {
  for (let vuelta = 0; vuelta < maxVueltas; vuelta++) {
    const antes = await contarPendientes();
    if (antes === 0) return;
    for (const ejecutar of colas) await ejecutar();
    const despues = await contarPendientes();
    if (despues === 0 || despues >= antes) return;
  }
}
