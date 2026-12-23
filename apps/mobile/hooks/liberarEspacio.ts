/** Libera espacio antes de registrar una marca, sin tocar trabajo pendiente. Ninguna función lanza: marcar es lo primero. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { CARPETAS_TEMPORALES, esCopiaLocalBorrable, esDescargaOlvidada, esTemporalBorrable } from './almacenamientoLogica';
import { collectPendingSyncLocalFileNames } from './collectPendingSyncLocalFileNames';
import { deleteAllFiles } from './fileStorage';

/** Bytes libres, o `null` si el sistema no lo informa. */
export function espacioLibreEnTelefono(): number | null {
  try {
    const libre = Paths.availableDiskSpace;
    return Number.isFinite(libre) && libre >= 0 ? libre : null;
  } catch {
    return null;
  }
}

function borrarEn(carpeta: Directory, ahora: number, pendientes: ReadonlySet<string>): void {
  for (const entrada of carpeta.list()) {
    try {
      if (entrada instanceof Directory) {
        borrarEn(entrada, ahora, pendientes);
      } else if (entrada instanceof File && esTemporalBorrable({ nombre: entrada.name, modificadoMs: entrada.modificationTime }, ahora, pendientes)) {
        entrada.delete();
      }
    } catch (e) {
      console.warn('[espacio] no se pudo borrar un temporal:', e);
    }
  }
}

/** Temporales de cámara, galería, selector y audio, y descargas olvidadas, con más de una hora. */
export async function borrarTemporales(): Promise<void> {
  try {
    // Si no se puede saber qué está pendiente, no se borra nada.
    const pendientes = await collectPendingSyncLocalFileNames();
    const ahora = Date.now();
    for (const nombre of CARPETAS_TEMPORALES) {
      const carpeta = new Directory(Paths.cache, nombre);
      if (carpeta.exists) borrarEn(carpeta, ahora, pendientes);
    }
    for (const raiz of [Paths.cache, Paths.document]) {
      for (const entrada of raiz.list()) {
        if (!(entrada instanceof File) || !esDescargaOlvidada(entrada.name)) continue;
        try {
          if (esTemporalBorrable({ nombre: entrada.name, modificadoMs: entrada.modificationTime }, ahora, pendientes)) entrada.delete();
        } catch (e) {
          console.warn('[espacio] no se pudo borrar una descarga:', e);
        }
      }
    }
  } catch (e) {
    console.warn('[espacio] no se pudieron borrar los temporales:', e);
  }
}

/** Copias locales y adjuntos del turno anterior. Solo antes de marcar ENTRADA y con conexión: se vuelven a descargar. */
export async function borrarCopiasLocales(): Promise<void> {
  try {
    const claves = (await AsyncStorage.getAllKeys()).filter(esCopiaLocalBorrable);
    if (claves.length) await AsyncStorage.multiRemove(claves);
  } catch (e) {
    console.warn('[espacio] no se pudieron borrar las copias locales:', e);
  }
  try {
    await deleteAllFiles(await collectPendingSyncLocalFileNames());
  } catch (e) {
    console.warn('[espacio] no se pudieron borrar los archivos locales:', e);
  }
}
