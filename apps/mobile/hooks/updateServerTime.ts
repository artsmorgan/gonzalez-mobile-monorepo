import { ahoraParedMs } from '../utils/zonaHoraria';
import { apiServer } from '../utils/apiServer';
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Network from 'expo-network';
import { Alert } from "react-native";
import { eventBus } from './eventBus';

export const SERVER_TIME_UPDATED_EVENT = 'serverTimeUpdated';

export async function readExtrapolatedServerTimeMs(): Promise<number> {
  try {
    const server_time = await AsyncStorage.getItem('server_time');
    if (!server_time) return ahoraParedMs();
    const server_time_obj = JSON.parse(server_time);
    const serverMs = parseInt(String(server_time_obj.server_time), 10);
    const localMs = parseInt(String(server_time_obj.local_time), 10);
    if (!Number.isFinite(serverMs)) return ahoraParedMs();
    if (!Number.isFinite(localMs)) return serverMs;
    const now = Date.now();
    const diff = Math.abs(now - localMs);
    return now >= localMs ? serverMs + diff : serverMs - diff;
  } catch {
    return ahoraParedMs();
  }
}

function emitServerTimeUpdated(): void {
  eventBus.emit(SERVER_TIME_UPDATED_EVENT);
}

  const getConnectionStatus = async (): Promise<boolean> => {
    //return false;
    const networkState = await Network.getNetworkStateAsync();

    return (
      networkState.isConnected === true &&
      networkState.isInternetReachable === true
    );
  };

  export default async function updateServerTime() {
    try {
      const isConnected = await getConnectionStatus();
      if (!isConnected) {
        await setDisconnectedTime();
        return;
      }

      const apiUrl = apiServer();
      if (!apiUrl) {
        throw new Error('Server URL not configured');
      }
      const response = await fetch(`${apiUrl}/api/server-time`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      const data = await response.json();

      if (data.status) {
        // `current_time` es la hora de pared del servidor; `epoch` y `desfase_ms` (servidores nuevos) se guardan para quien necesite el instante real.
        const time_to_store = { server_time: String(data.current_time), local_time: String(new Date().getTime()), ...(data.epoch != null ? { epoch: String(data.epoch), desfase_ms: String(data.desfase_ms ?? '') } : {}) };
        await AsyncStorage.setItem('server_time', JSON.stringify(time_to_store));
        emitServerTimeUpdated();
      } else {
        await setDisconnectedTime();
      }
    } catch (error) {
      console.error('Error updating server time:', error);
      await setDisconnectedTime();
    }
  };

  export async function setDisconnectedTime() {
    // Sin hora guardada del servidor se empieza con la hora de PARED del equipo (no el instante real, que va 6 horas adelante).
    let default_server_time = JSON.stringify({ server_time: String(ahoraParedMs()), local_time: String(new Date().getTime()) });
    try {
      let server_time = await AsyncStorage.getItem('server_time');
      if (!server_time) {
        server_time = default_server_time;
      }

      const server_time_obj = JSON.parse(server_time);
      const new_date = parseInt(String(new Date().getTime()), 10);
      let diff_time = 0;
      if (new_date >= parseInt(server_time_obj.local_time, 10)) {
        diff_time = new_date - parseInt(server_time_obj.local_time, 10);
      }
      else {
        diff_time = parseInt(server_time_obj.local_time, 10) - new_date;
      }
      server_time_obj.server_time = String(parseInt(server_time_obj.server_time, 10) + diff_time);
      server_time_obj.local_time = String(new_date);


      await AsyncStorage.setItem('server_time', JSON.stringify(server_time_obj));
      emitServerTimeUpdated();
    } catch (error) {
      await AsyncStorage.setItem('server_time', default_server_time);
      emitServerTimeUpdated();
      console.error('Error setting disconnected time:', error);
    }
  };