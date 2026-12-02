import AsyncStorage from '@react-native-async-storage/async-storage';
import { ahoraParedMs } from '../utils/zonaHoraria';
import updateServerTime from './updateServerTime';

/**
 * Hora de acción: la hora de PARED de Costa Rica (epoch cuyos campos UTC son el reloj de Costa Rica), extrapolada desde la última sincronización con el servidor.
 * Es el mismo valor que entrega `/api/server-time` (`current_time`) y el que el servidor guarda tal cual. Sin hora del servidor se calcula con la hora de pared del propio
 * equipo (`ahoraParedMs`), sin depender de la zona del dispositivo: antes ese respaldo era el instante real (6 horas de más, #218).
 */
export default async function getHoraAccion(shouldUpdateServerTime: boolean = true): Promise<number> { // default true
  try {
    if (shouldUpdateServerTime) {
      await updateServerTime();
    }
    const server_time = await AsyncStorage.getItem('server_time');
    if (server_time) {
      const server_time_obj = JSON.parse(server_time);
      const t = parseInt(String(server_time_obj.server_time), 10);
      if (Number.isFinite(t)) {
        return t;
      }
    }
    return ahoraParedMs();
  } catch (error) {
    console.error('Error getting hora accion:', error);
    return ahoraParedMs();
  }
}
