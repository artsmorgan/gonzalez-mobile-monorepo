import { apiServer } from '../utils/apiServer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, ReactNode, useContext, useEffect, useState, useRef } from 'react';
import { eventBus } from '../hooks/eventBus';
import { resolveAppConnectivity } from '../hooks/resolveAppConnectivity';
import * as Device from 'expo-device';
import {
  MAIN_STRUCTURE_FRAG_ASYNC_PREFIX,
  MAIN_STRUCTURE_SWEEP_PRESERVE_ASYNC_KEYS,
} from '@/hooks/mainStructureFragmentsStorage';
import {
  extractPlanillasTokenFromResponse,
  persistStoredPlanillasToken,
} from '@/hooks/planillasTokenStorage';
import { clearAuthStorage, persistLegacySession } from '@/hooks/authTokenStorage';
import { isSecureStorageError } from '@/hooks/secureStorageRouter';
import {
  classifyRefreshResponse,
  clearRefreshTransient,
  credentialReadFailedRecently,
  markRefreshTransient,
  recordSessionClose,
  runRefreshWithRetry,
  shouldSkipLogout,
  type LogoutOptions,
  type RefreshAttempt,
} from '@/hooks/sessionGuard';
import { isPendingWorkKey } from '@/hooks/cleanupGuard';
import { getGuardifyIdentityReady, guardifyInBuild } from '@/hooks/guardifyClient';
import { handleDeviceNotApprovedResponse, parseDeviceNotApprovedMessage, reportDeviceNotApproved, describeDeviceStatus } from '@/hooks/deviceNotApproved';
import {
  deleteEmployeeProfilePhoto,
  saveEmployeeProfilePhotoFromBase64,
} from '@/hooks/employeeProfilePhotoStorage';

interface Role {
  id: number;
  name: string;
}

interface Division {
  id: number;
  name: string;
}

interface EmployeeRole {
  role: Role;
  division: Division;
}

interface ServerEmpleado {
  id: string;
  cedula: string;
  nombre: string;
  apellido: string;
  segundo_apellido?: string;
  Email: string;
  telefono?: string;
  tipoCedula?: string;
  fechaContratacion?: string;
  roles?: EmployeeRole[];
  codigo?: string;
  isSuperAdmin?: boolean;
}

interface Employee {
  id: string;
  name: string;
  email: string;
  cedula: string;
  telefono: string;
  tipoCedula?: string;
  fechaContratacion: string;
  codigo: string;
  isSuperAdmin?: boolean;
  roles: EmployeeRole[];
  firmaManual: string;
  supervisor_id: number | null;
  /** Nombre bajo Paths.document (`employee_profile_photo_{id}.ext`). */
  fotoLocalFileName?: string | null;
}

interface AuthContextType {
  employee: Employee | null;
  accessToken: string | null;
  refreshToken: string | null;
  tokenCreatedAt: number | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (cedula: string, password: string) => Promise<{ success: boolean; passwordExpired?: boolean; error?: string }>;
  logout: (opts?: LogoutOptions) => Promise<{ status: boolean; message: string }>;
  refreshAccessToken: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

const ACCESS_TOKEN_KEY = 'access_token';
const REFRESH_TOKEN_KEY = 'refresh_token';
const PLANILLAS_TOKEN_TOKEN_KEY = 'planillas_token';
const PLANILLAS_TOKEN_EXPIRES_AT_TOKEN_KEY = 'planillas_token_expires_at';
const EMPLOYEE_KEY = 'employee_data';
const TOKEN_CREATED_AT_KEY = 'token_created_at';

async function parseJsonResponseSafe(response: Response): Promise<{ data: any | null; raw: string }> {
  const raw = await response.text();
  if (!raw || raw.trim().length === 0) {
    return { data: null, raw: '' };
  }
  try {
    return { data: JSON.parse(raw), raw };
  } catch {
    return { data: null, raw };
  }
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [planillasToken, setPlanillasToken] = useState<string | null>(null);
  const [planillasTokenExpiresAt, setPlanillasTokenExpiresAt] = useState<string | null>(null);
  const [tokenCreatedAt, setTokenCreatedAt] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const isRefreshingRef = useRef(false);
  const refreshPromiseRef = useRef<Promise<boolean> | null>(null);

  const isAuthenticated = !!employee && !!accessToken;

  // Load stored authentication data on app start
  useEffect(() => {
    loadStoredAuth();
  }, []);

  const loadStoredAuth = async () => {
    try {
      const [storedAccessToken, storedRefreshToken, storedEmployee, storedTokenCreatedAt, storedPlanillasToken, storedPlanillasTokenExpiresAt] = await Promise.all([
        AsyncStorage.getItem(ACCESS_TOKEN_KEY),
        AsyncStorage.getItem(REFRESH_TOKEN_KEY),
        AsyncStorage.getItem(EMPLOYEE_KEY),
        AsyncStorage.getItem(TOKEN_CREATED_AT_KEY),
        AsyncStorage.getItem(PLANILLAS_TOKEN_TOKEN_KEY),
        AsyncStorage.getItem(PLANILLAS_TOKEN_EXPIRES_AT_TOKEN_KEY),
      ]);

      if (storedAccessToken && storedEmployee) {
        setAccessToken(storedAccessToken);
        setRefreshToken(storedRefreshToken);
        setEmployee(JSON.parse(storedEmployee));
        if (storedTokenCreatedAt) {
          const parsed = parseInt(storedTokenCreatedAt, 10);
          if (!Number.isNaN(parsed)) setTokenCreatedAt(parsed);
        }
        if (storedPlanillasToken && storedPlanillasTokenExpiresAt) {
          setPlanillasToken(storedPlanillasToken);
          setPlanillasTokenExpiresAt(storedPlanillasTokenExpiresAt);
        }
      }
    } catch (error) {
      console.error('Error loading stored auth:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const login = async (cedula: string, password: string): Promise<{ success: boolean; passwordExpired?: boolean; error?: string }> => {
    try {
      const apiUrl = apiServer();
      if (!apiUrl) {
        return { success: false, error: 'Server URL not configured' };
      }

      console.log(Device.brand);
      console.log(Device.modelName);

      const response = await fetch(`${apiUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          cedula: cedula,
          password: password,
          deviceName: `${Device.brand}-${Device.modelName}`,
          guardifyDeviceId: (await getGuardifyIdentityReady().catch(() => ({ deviceId: undefined }))).deviceId,
        }),
      });

      const { data: responseData, raw: responseRaw } = await parseJsonResponseSafe(response);
      if (!responseData) {
        const compactRaw = String(responseRaw || '').replace(/\s+/g, ' ').trim();
        console.error('Error parsing login response: non-JSON payload:', compactRaw.slice(0, 300));
        if (!response.ok) {
          return { success: false, error: compactRaw || `Error HTTP ${response.status}` };
        }
        return { success: false, error: 'Respuesta inválida del servidor (no JSON)' };
      }

      if (!response.ok) {
        // Equipo no aprobado en Guardify: pantalla de estado del equipo y mensaje claro en el login.
        const deviceBlock = parseDeviceNotApprovedMessage(responseData?.message);
        if (deviceBlock) {
          reportDeviceNotApproved(deviceBlock);
          return { success: false, error: describeDeviceStatus(deviceBlock.status, deviceBlock.reason, { guardifyInBuild: guardifyInBuild() }).title };
        }
        return {
          success: false,
          passwordExpired: responseData?.passwordExpired || false,
          error: responseData?.message || 'Error de autenticación',
        };
      }

      if (!responseData.status) {
        return { success: false, passwordExpired: responseData.passwordExpired || false, error: responseData.message || 'Error de autenticación' };
      }

      const empleadoData = responseData.empleado;

      // Use real tokens from server response
      const accessToken = responseData.accessToken;
      const refreshToken = responseData.refreshToken;
      const tokenCreatedAt = responseData.createdAt;

      if (!accessToken || !refreshToken) {
        return { success: false, passwordExpired: false, error: 'Tokens no recibidos del servidor' };
      }

      let fotoLocalFileName: string | null = null;
      try {
        fotoLocalFileName = await saveEmployeeProfilePhotoFromBase64(
          empleadoData.id,
          empleadoData.foto,
        );
      } catch (fotoError) {
        console.warn('No se pudo guardar la foto de perfil localmente:', fotoError);
      }

      // Create employee object from server empleado data (sin base64; solo referencia a disco)
      const employeeData: Employee = {
        id: empleadoData.id,
        codigo: empleadoData.codigo,
        name: `${empleadoData.nombre} ${empleadoData.apellido} ${empleadoData.segundo_apellido || ''}`.trim(),
        email: empleadoData.Email ?? empleadoData.email ?? '',
        cedula: empleadoData.cedula,
        telefono: empleadoData.telefono || '',
        tipoCedula: empleadoData.tipoCedula || '',
        fechaContratacion: empleadoData.fechaContratacion || null,
        isSuperAdmin: empleadoData.isSuperAdmin || false,
        roles: empleadoData.roles || [],
        firmaManual: empleadoData.firmaManual || '',
        supervisor_id: empleadoData.supervisor_id || null,
        fotoLocalFileName,
      };

      await persistLegacySession({
        accessToken,
        refreshToken,
        createdAt: tokenCreatedAt,
      });
      await AsyncStorage.setItem(EMPLOYEE_KEY, JSON.stringify(employeeData));

      setAccessToken(accessToken);
      setRefreshToken(refreshToken);
      setTokenCreatedAt(tokenCreatedAt);
      setEmployee(employeeData);

      const planillasPayload = extractPlanillasTokenFromResponse(responseData);
      if (!planillasPayload) {
        try {
          await deleteEmployeeProfilePhoto(employeeData.id);
        } catch {
          /* noop */
        }
        await Promise.all([
          AsyncStorage.removeItem(ACCESS_TOKEN_KEY),
          AsyncStorage.removeItem(REFRESH_TOKEN_KEY),
          AsyncStorage.removeItem(EMPLOYEE_KEY),
          AsyncStorage.removeItem(TOKEN_CREATED_AT_KEY),
        ]);
        setAccessToken(null);
        setRefreshToken(null);
        setEmployee(null);
        setTokenCreatedAt(null);
        return {
          success: false,
          passwordExpired: false,
          error: 'No se recibió el token de Planillas en el login',
        };
      }

      await persistStoredPlanillasToken(planillasPayload);
      setPlanillasToken(planillasPayload.planillasToken);
      setPlanillasTokenExpiresAt(String(planillasPayload.planillasTokenExpiresAt));

      // Tras login: sincronizar cachés pendientes (mismo flujo que reconexión / foco en App.tsx)
      const connectivity = await resolveAppConnectivity();
      if (connectivity.ok) {
        queueMicrotask(() => {
          eventBus.emit('syncCachesRequested');
        });
      }

      const currentMarca = await AsyncStorage.getItem('current_marca');
      if (currentMarca) {
        const currentMarcaData = JSON.parse(currentMarca);
        if (currentMarcaData.empleadoFijo_id !== employeeData.id) {
          const exceptions = [
            'access_token',
            'employee_data',
            'refresh_token',
            'token_created_at',
            'remembered_cedula',
            'server_time',
            'main_structure_created_at',
            'categories_cache',
            'tipo_activos_cache',
            'incidents_classifications_cache',
            'document_types_cache',
            'executives_cache',
            'puestos_corpo_cache',
            'categoria_mantenimiento_cache',
            'tipo_quejas_cache',
            'tipo_clientes_quejas_cache',
            'last_location',
            'monitoring_previous_minutes',
            'monitoring_post_minutes',
            'tiempo_gracia_marcar_salida',
            'validate_gps_salida',
            'session_close_log_v1',
            PLANILLAS_TOKEN_TOKEN_KEY,
            PLANILLAS_TOKEN_EXPIRES_AT_TOKEN_KEY,
          ];
          const keys = await AsyncStorage.getAllKeys();
    
          const keysToDelete = keys.filter((key) => {
            if (exceptions.includes(key)) return false;
            // Issue #176: el trabajo pendiente (colas, firma manual pendiente y los registros que lo gobiernan) es de quien lo hizo; no se borra
            // al entrar otro empleado.
            if (isPendingWorkKey(key)) return false;
            if (key.startsWith(MAIN_STRUCTURE_FRAG_ASYNC_PREFIX)) return false;
            if (MAIN_STRUCTURE_SWEEP_PRESERVE_ASYNC_KEYS.includes(key)) return false;
            return true;
          });
    
          await AsyncStorage.multiRemove(keysToDelete);
        }
      }

      return { success: true, passwordExpired: false };
    } catch (error) {
      console.error('Login error:', error);
      // Issue #173: si la credencial no se pudo guardar en el almacenamiento seguro NO se guarda en claro; se avisa con su propio mensaje.
      if (isSecureStorageError(error)) {
        // Si alguna llave alcanzó a guardarse, no se deja una sesión a medias.
        await clearAuthStorage().catch(() => undefined);
        return {
          success: false,
          passwordExpired: false,
          error: 'No se pudo guardar la sesión de forma segura en este equipo. Cierre la aplicación y vuelva a intentarlo.',
        };
      }
      return { success: false, passwordExpired: false, error: 'Error de conexión' };
    }
  };

  /**
   * Cierre de sesión. Con `force` (la persona lo pidió, o el servidor revocó / invalidó la sesión) se hace siempre. Sin `force` (los cierres que nacen de
   * «no pude renovar el token»), si la renovación acaba de fallar por motivos PASAJEROS (red, tiempo agotado, 5xx) se omite: la sesión sigue siendo
   * válida. Cada cierre u omisión queda en la bitácora local `session_close_log_v1` con su motivo. Una falta de permiso de Guardify nunca llega aquí.
   */
  const logout = async (opts?: LogoutOptions): Promise<{ status: boolean; message: string }> => {
    if (shouldSkipLogout(opts)) {
      console.warn('[sesión] cierre omitido: la renovación del token falló por red o servidor, la sesión se conserva', opts?.reason ?? '');
      await recordSessionClose(AsyncStorage, { action: 'skipped', reason: opts?.reason ?? 'sin_motivo', detail: 'renovación fallida por red o servidor' });
      return { status: false, message: 'Sin conexión con el servidor: la sesión se conserva.' };
    }
    await recordSessionClose(AsyncStorage, { action: 'closed', reason: opts?.reason ?? (opts?.force ? 'forzado' : 'renovación rechazada o sin motivo') });
    return performLogout();
  };

  const performLogout = async (): Promise<{ status: boolean; message: string }> => {
    try {
      const apiUrl = apiServer();
      let serverResponse = { status: true, message: 'Sesión cerrada correctamente' };

      // Desregistrar token FCM mientras aún hay sesión válida
      try {
        const {
          enqueueUnregisterPushDevice,
          unregisterPushDeviceOnline,
          PUSH_LOCAL_TOKEN_KEY,
        } = await import('@/hooks/pushNotificationsService');
        const fcmToken = await AsyncStorage.getItem(PUSH_LOCAL_TOKEN_KEY);
        if (fcmToken && accessToken && apiUrl) {
          const ok = await unregisterPushDeviceOnline({
            apiUrl,
            accessToken,
            token: fcmToken,
          });
          if (!ok) await enqueueUnregisterPushDevice(fcmToken);
        } else {
          await enqueueUnregisterPushDevice(fcmToken);
        }
      } catch {
        // no-op
      }

      // Call logout API if we have a refresh token
      if (refreshToken && apiUrl) {
        try {
          const response = await fetch(`${apiUrl}/api/auth/logout`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              refreshToken: refreshToken
            }),
          });

          const { data: responseData, raw } = await parseJsonResponseSafe(response);
          if (responseData && typeof responseData === 'object') {
            serverResponse = responseData;
          } else {
            serverResponse = {
              status: response.ok,
              message: raw?.trim() || (response.ok ? 'Sesión cerrada correctamente' : `Error HTTP ${response.status}`),
            };
          }

        } catch (apiError) {
          console.warn('Logout API call failed:', apiError);
          // Continue with local logout even if API call fails
          serverResponse = { status: true, message: 'Sesión cerrada localmente' };
        }
      }

      const employeeIdForFoto = employee?.id;
      if (employeeIdForFoto) {
        try {
          await deleteEmployeeProfilePhoto(employeeIdForFoto);
        } catch {
          /* noop */
        }
      }

      // Clear local storage and state
      await Promise.all([
        AsyncStorage.removeItem(ACCESS_TOKEN_KEY),
        AsyncStorage.removeItem(REFRESH_TOKEN_KEY),
        AsyncStorage.removeItem(EMPLOYEE_KEY),
        AsyncStorage.removeItem(TOKEN_CREATED_AT_KEY),
        AsyncStorage.removeItem(PLANILLAS_TOKEN_TOKEN_KEY),
        AsyncStorage.removeItem(PLANILLAS_TOKEN_EXPIRES_AT_TOKEN_KEY),
        AsyncStorage.removeItem('temp_state'),
      ]);

      setAccessToken(null);
      setRefreshToken(null);
      setEmployee(null);
      setTokenCreatedAt(null);
      setPlanillasToken(null);
      setPlanillasTokenExpiresAt(null);
      return serverResponse;
    } catch (error) {
      console.error('Logout error:', error);
      return { status: false, message: 'Error al cerrar sesión' };
    }
  };

  const refreshAccessToken = async (): Promise<boolean> => {
    if (isRefreshingRef.current && refreshPromiseRef.current) {
      return refreshPromiseRef.current;
    }

    isRefreshingRef.current = true;

    const promise = (async () => {
      const ok = await refreshAccessTokenSafe();
      isRefreshingRef.current = false;
      refreshPromiseRef.current = null;
      return ok;
    })();

    refreshPromiseRef.current = promise;
    return promise;
  }

  /** Renueva el token con reintentos ante fallos pasajeros; deja anotado si el fallo fue pasajero (ver `sessionGuard.ts`). */
  const refreshAccessTokenSafe = async (): Promise<boolean> => {
    const outcome = await runRefreshWithRetry(attemptRefresh);
    if (outcome === 'transient') markRefreshTransient();
    else clearRefreshTransient();
    return outcome === 'ok';
  };

  const attemptRefresh = async (): Promise<RefreshAttempt> => {
    try {
      // Preferir estado, pero hacer fallback a AsyncStorage para evitar false negativos
      // (p.ej. si el estado aún no se cargó en arranque pero AsyncStorage sí tiene el token).
      const tokenToUse = refreshToken || (await AsyncStorage.getItem(REFRESH_TOKEN_KEY));
      // Sin token: si el almacén seguro dio error al leer no es una sesión perdida, es un fallo pasajero.
      if (!tokenToUse) return { outcome: credentialReadFailedRecently() ? 'transient' : 'rejected' };

      const apiUrl = apiServer();
      if (!apiUrl) {
        return { outcome: 'transient' }; // configuración, no un problema de la sesión
      }
      
      console.log(Device.brand);
      console.log(Device.modelName);

      // Make API call to refresh the token (con plazo: una petición colgada cuenta como fallo pasajero, no bloquea la sesión)
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      let response: Response;
      try {
      response = await fetch(`${apiUrl}/api/auth/refresh-token`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          refreshToken: tokenToUse,
          deviceName: `${Device.brand}-${Device.modelName}`,
          ...(await (async () => {
            const identity = await getGuardifyIdentityReady().catch(() => ({} as { deviceId?: string; sessionId?: string }));
            return { guardifyDeviceId: identity.deviceId, guardifySessionId: identity.sessionId };
          })()),
        }),
      });
      } catch (netError) {
        console.warn('Token refresh sin respuesta:', netError);
        return { outcome: 'transient' };
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) {
        // Equipo no aprobado: se avisa con la pantalla de estado (quien llama decide si cierra la sesión).
        await handleDeviceNotApprovedResponse(response);
        // 5xx / 408 / 429: pasajero (no se cierra la sesión). Cualquier otro (401, 403, 400, 404): el servidor rechazó el token.
        return { outcome: classifyRefreshResponse(response.status) ?? 'rejected' };
      }

      const { data: responseData, raw } = await parseJsonResponseSafe(response);
      if (!responseData || typeof responseData !== 'object') {
        // 200 con algo que no es JSON (p. ej. la página de un proxy): no es un rechazo del servidor, es un fallo pasajero.
        console.error('Refresh token invalid JSON response:', raw?.slice(0, 300));
        return { outcome: 'transient' };
      }

      if (!responseData.status || !responseData.newAccessToken) {
        return { outcome: 'rejected' };
      }

      const newAccessToken = responseData.newAccessToken;
      const newRefreshToken = responseData.newRefreshToken;
      const newTokenCreatedAt = responseData.createdAt;

      try {
        await persistLegacySession({
          accessToken: newAccessToken,
          refreshToken: newRefreshToken,
          createdAt: newTokenCreatedAt,
        });
      } catch (storeError) {
        // El servidor ya entregó el token nuevo pero no se pudo guardar: no se cierra la sesión ahora ni se repite (repetir gastaría otro token).
        console.error('Token refresh: no se pudo guardar el token nuevo', storeError);
        return { outcome: 'transient', retryable: false };
      }

      setAccessToken(newAccessToken);
      if (newRefreshToken && newRefreshToken !== refreshToken) {
        setRefreshToken(newRefreshToken);
      }

      setTokenCreatedAt(newTokenCreatedAt);

      return { outcome: 'ok' };
    } catch (error) {
      console.error('Token refresh error:', error);
      return { outcome: 'transient' };
    }
  };

  const value: AuthContextType = {
    employee,
    accessToken,
    refreshToken,
    tokenCreatedAt,
    isLoading,
    isAuthenticated,
    login,
    logout,
    refreshAccessToken,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

