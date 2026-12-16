/**
 * Comprobación de ubicación antes de una acción que guarda datos (issue #252). Ver `ubicacionAccionCore.ts` para la regla.
 * Si falla lanza `UbicacionApagadaError` con el mensaje «Enciende la ubicación para continuar»; las pantallas ya muestran el mensaje del error.
 */
import { Alert, Linking } from 'react-native';
import * as Location from 'expo-location';
import { decidirUbicacion, MENSAJE_UBICACION, puedeAvisarAhora } from './ubicacionAccionCore';

let ultimoAvisoMs: number | null = null;

export class UbicacionApagadaError extends Error {
  constructor() {
    super(MENSAJE_UBICACION);
    this.name = 'UbicacionApagadaError';
  }
}

function avisarUbicacion() {
  const ahora = Date.now();
  if (!puedeAvisarAhora(ultimoAvisoMs, ahora)) return;
  ultimoAvisoMs = ahora;
  Alert.alert('Ubicación requerida', `${MENSAJE_UBICACION}.`, [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Abrir configuración', onPress: () => void Linking.openSettings() },
  ]);
}

/** Resuelve si se puede seguir; si no, avisa (con acceso a los ajustes) y lanza `UbicacionApagadaError`. Un fallo al comprobar NO frena la acción. */
export async function exigirUbicacionParaAccion(): Promise<void> {
  let decision: ReturnType<typeof decidirUbicacion> = 'continuar';
  try {
    const serviciosActivos = await Location.hasServicesEnabledAsync();
    const permiso = await Location.getForegroundPermissionsAsync();
    decision = decidirUbicacion({ serviciosActivos, permisoConcedido: permiso.granted, puedePreguntar: permiso.canAskAgain !== false });
    if (decision === 'pedir_permiso') {
      const pedido = await Location.requestForegroundPermissionsAsync();
      decision = pedido.granted ? 'continuar' : 'avisar';
    }
  } catch {
    return; // sin poder comprobarlo, la acción del guarda no se frena
  }
  if (decision === 'avisar') {
    avisarUbicacion();
    throw new UbicacionApagadaError();
  }
}
