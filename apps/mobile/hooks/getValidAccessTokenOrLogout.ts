import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import getHoraAccion from './getHoraAccion';
import { resolveAppConnectivity } from './resolveAppConnectivity';
import { recordSessionClose, resolveStoredSession, type LogoutOptions } from './sessionGuard';

type GetValidAccessTokenOrLogoutArgs = {
    refreshAccessToken: () => Promise<boolean>;
    logout: (opts?: LogoutOptions) => Promise<any>;
    shouldUpdateServerTime?: boolean;
};

/**
 * Preflight para llamadas autenticadas:
 * - Requiere conectividad (mismo criterio que sync: resolveAppConnectivity).
 * - Verifica tokens en AsyncStorage; si faltan -> logout.
 * - Refresca si expiró según getHoraAccion + MINUTES_LIFE_TIME_TOKEN.
 *
 * Retorna access_token válido o null (sin logout si solo falta red).
 */
export default async function getValidAccessTokenOrLogout({
    refreshAccessToken,
    logout,
    shouldUpdateServerTime = true,
}: GetValidAccessTokenOrLogoutArgs): Promise<string | null> {
    const connectivity = await resolveAppConnectivity();
    if (!connectivity.ok) {
        return null;
    }

    const readSession = async () => {
        const [access, refresh, createdAt] = await Promise.all([
            AsyncStorage.getItem('access_token'),
            AsyncStorage.getItem('refresh_token'),
            AsyncStorage.getItem('token_created_at'),
        ]);
        return { access, refresh, createdAt };
    };
    // Si faltan credenciales se vuelve a leer una vez; si el almacén seguro dio error no se cierra la sesión (fallo pasajero, no sesión perdida).
    const stored = await resolveStoredSession(readSession);
    if (stored.kind === 'unreadable') {
        await recordSessionClose(AsyncStorage, { action: 'skipped', reason: 'credenciales_no_legibles', detail: 'el almacén seguro dio error al leer' });
        return null;
    }
    if (stored.kind === 'missing') {
        await logout({ force: true, reason: 'credenciales_ausentes' });
        return null;
    }
    const storedCreatedAt = stored.session.createdAt;

    const lifetimeMinutes = Number(Constants.expoConfig?.extra?.MINUTES_LIFE_TIME_TOKEN ?? (24 * 60));
    const lifetimeMs = lifetimeMinutes * 60 * 1000;
    const createdAtNum = parseInt(String(storedCreatedAt), 10);
    if (!Number.isFinite(createdAtNum)) {
        await logout({ force: true, reason: 'fecha_de_token_invalida' });
        return null;
    }

    let shouldRefresh = false;
    try {
        const horaAccion = await getHoraAccion(shouldUpdateServerTime);
        shouldRefresh = horaAccion > createdAtNum + lifetimeMs;
    } catch {
        shouldRefresh = true;
    }

    if (shouldRefresh) {
        const refreshed = await refreshAccessToken();
        if (!refreshed) {
            // Sin `force`: si la renovación falló por red o servidor la sesión se conserva (ver `sessionGuard.ts`); si el servidor la rechazó, se cierra.
            await logout({ reason: 'renovación_fallida' });
            return null;
        }
    }

    const next = await resolveStoredSession(readSession);
    if (next.kind === 'unreadable') {
        await recordSessionClose(AsyncStorage, { action: 'skipped', reason: 'credenciales_no_legibles', detail: 'tras renovar' });
        return null;
    }
    if (next.kind === 'missing') {
        await logout({ force: true, reason: 'credenciales_ausentes_tras_renovar' });
        return null;
    }

    return next.session.access;
}
