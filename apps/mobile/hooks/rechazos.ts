/** Guarda y lee los motivos de rechazo. Las reglas están en `rechazosLogica.ts`. Ninguna función lanza. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { RECHAZOS_KEY, actualizarRechazos, parseRechazos, veredicto, type Rechazos } from './rechazosLogica';

let escrituras: Promise<void> = Promise.resolve();

export function anotarRechazos(cambios: [string, string | null][]): Promise<void> {
  if (cambios.length === 0) return Promise.resolve();
  escrituras = escrituras
    .then(async () => {
      const nuevo = actualizarRechazos(await AsyncStorage.getItem(RECHAZOS_KEY), cambios, Date.now());
      if (nuevo !== null) await AsyncStorage.setItem(RECHAZOS_KEY, nuevo);
    })
    .catch(() => undefined);
  return escrituras;
}

/** `respuesta` debe ser una copia (`clone()`): aquí se lee su cuerpo. */
export async function observarRespuesta(clave: string, respuesta: Response): Promise<void> {
  try {
    const cuerpo = await respuesta.json().catch(() => null);
    const v = veredicto(respuesta.status, cuerpo);
    if (v.tipo !== 'ignorar') await anotarRechazos([[clave, v.tipo === 'rechazado' ? v.motivo : null]]);
  } catch {
    /* el motivo es informativo: nunca afecta al envío */
  }
}

export async function leerRechazos(): Promise<Rechazos> {
  try {
    return parseRechazos(await AsyncStorage.getItem(RECHAZOS_KEY));
  } catch {
    return {};
  }
}
