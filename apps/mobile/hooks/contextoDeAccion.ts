import AsyncStorage from '@react-native-async-storage/async-storage';
import getHoraAccion from './getHoraAccion';

/**
 * Turno y hora de una acción, para formularios que no mandan su marca (#240). Se arma AL GUARDAR (no al sincronizar), así el servidor cumple las actividades del
 * formulario con el turno en que se llenó aunque la acción se envíe horas después, sin conexión. `hora_accion` es la misma hora de acción de las demás
 * pantallas (ISO de `getHoraAccion`).
 */
export async function contextoDeAccion(): Promise<{ marca_id?: number; hora_accion?: string }> {
  const out: { marca_id?: number; hora_accion?: string } = {};
  try {
    const raw = await AsyncStorage.getItem('current_marca');
    const id = Number(raw ? JSON.parse(raw)?.id : NaN);
    if (Number.isFinite(id) && id > 0) out.marca_id = id;
  } catch {
    /* sin marca guardada: el servidor busca el turno de la persona */
  }
  try {
    const ms = await getHoraAccion(false);
    if (ms) out.hora_accion = new Date(ms).toISOString();
  } catch {
    /* sin hora de acción: el servidor usa la de recepción */
  }
  return out;
}
