/** Fotos que esperan envío, guardadas como archivo en lugar de base64 dentro de AsyncStorage. Las reglas están en `almacenamientoLogica.ts`. */
import { useCallback, useState, type RefObject } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import type { CameraView } from 'expo-camera';
import { quitarArchivosDeArticulos } from '@/utils/articuloMantenimientoFiles';
import {
  PREFIJO_FOTO_COLA,
  elegirTamanoFoto,
  esRefFoto,
  sacarFotosDeCacheVisitantes,
  sacarFotosDeEntregas,
  sacarFotosDeVisitantes,
} from './almacenamientoLogica';
import { mutateQueueRaw } from './installQueueOwnership';

/** Síncrona a propósito: la conversión de una cola se hace dentro de su candado de escritura. */
export function guardarFotoCola(base64: string): string {
  const payload = base64.replace(/^data:[^;]*;base64,/, '');
  const nombre = `${PREFIJO_FOTO_COLA}_${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.jpg`;
  const archivo = new File(Paths.document, nombre);
  archivo.create({ overwrite: true });
  archivo.write(payload, { encoding: 'base64' });
  return nombre;
}

/**
 * Valor listo para enviar al servidor. Lo que no es una referencia pasa igual. Si el archivo ya no existe devuelve `null` (el registro se
 * envía sin la foto); si existe y no se puede leer, falla para que la acción siga pendiente.
 */
export async function fotoParaEnviar<T>(valor: T, comoDataUri: boolean): Promise<T | string | null> {
  if (typeof valor !== 'string' || !esRefFoto(valor)) return valor;
  const archivo = new File(Paths.document, valor);
  if (!archivo.exists) return null;
  const base64 = await archivo.base64();
  return comoDataUri ? `data:image/jpeg;base64,${base64}` : base64;
}

function convertirJson(json: string | null, convertir: (lista: any[]) => any[]): string | null {
  if (!json) return json;
  try {
    const lista = JSON.parse(json);
    if (!Array.isArray(lista)) return json;
    const nueva = convertir(lista);
    return nueva === lista ? json : JSON.stringify(nueva);
  } catch {
    return json;
  }
}

/** Convierte las fotos que ya esperaban envío (de todos los usuarios del teléfono). Se puede repetir sin efecto; nunca lanza. */
export async function migrarFotosPendientes(): Promise<void> {
  const colas: [string, (lista: any[]) => any[]][] = [
    ['visitors_actions', (l) => sacarFotosDeVisitantes(l, guardarFotoCola)],
    ['entrega_puestos_actions', (l) => sacarFotosDeEntregas(l, guardarFotoCola, quitarArchivosDeArticulos)],
  ];
  for (const [clave, convertir] of colas) {
    try {
      await mutateQueueRaw(clave, (actual) => convertirJson(actual, convertir));
    } catch (e) {
      console.warn(`[fotos] no se pudieron convertir las fotos de ${clave}:`, e);
    }
  }
  try {
    const actual = await AsyncStorage.getItem('visitors_cache');
    const nuevo = convertirJson(actual, (l) => sacarFotosDeCacheVisitantes(l, guardarFotoCola));
    if (nuevo !== null && nuevo !== actual) await AsyncStorage.setItem('visitors_cache', nuevo);
  } catch (e) {
    console.warn('[fotos] no se pudieron convertir las fotos de la copia local de visitas:', e);
  }
}

/** Props para `<CameraView>` que limitan el tamaño de la foto. Si la cámara no informa sus tamaños, queda el suyo por defecto. */
export function useTamanoFoto(cameraRef: RefObject<CameraView | null>) {
  const [pictureSize, setPictureSize] = useState<string | undefined>(undefined);
  const onCameraReady = useCallback(() => {
    void cameraRef.current
      ?.getAvailablePictureSizesAsync()
      .then((tamanos) => setPictureSize(elegirTamanoFoto(tamanos)))
      .catch(() => undefined);
  }, [cameraRef]);
  return { pictureSize, onCameraReady };
}
