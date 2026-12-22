/** Cola guardada en el teléfono con los cambios a artículos que aún no llegan al servidor. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CambioArticuloPendiente } from '@/hooks/cambiosArticulosCore';

export const CLAVE_CAMBIOS_ARTICULOS = 'articulos_puesto_cambios_actions';

export async function leerCambiosPendientes(): Promise<CambioArticuloPendiente[]> {
  try {
    const raw = await AsyncStorage.getItem(CLAVE_CAMBIOS_ARTICULOS);
    const lista = raw ? JSON.parse(raw) : [];
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

let turno: Promise<unknown> = Promise.resolve();

/** Lee, cambia y guarda la cola sin que otra escritura se intercale. */
export function cambiarCola(cambiar: (lista: CambioArticuloPendiente[]) => CambioArticuloPendiente[]): Promise<void> {
  const siguiente = turno.then(async () => {
    const lista = cambiar(await leerCambiosPendientes());
    if (lista.length === 0) await AsyncStorage.removeItem(CLAVE_CAMBIOS_ARTICULOS);
    else await AsyncStorage.setItem(CLAVE_CAMBIOS_ARTICULOS, JSON.stringify(lista));
  });
  turno = siguiente.catch(() => {});
  return siguiente;
}
