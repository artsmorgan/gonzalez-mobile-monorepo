const { execSync } = require("child_process");

/** Últimos 4 caracteres del commit actual (o EXPO_PUBLIC_GIT_COMMIT en CI). */
function getGitCommitLast4() {
  try {
    const fromEnv = String(process.env.EXPO_PUBLIC_GIT_COMMIT || process.env.GIT_COMMIT || "").trim();
    if (fromEnv) return fromEnv.slice(-4).toLowerCase();
    const hash = execSync("git rev-parse HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return hash.slice(-4).toLowerCase();
  } catch {
    return "----";
  }
}

/**
 * Dominios que la app acepta como servidor cuando Guardify entrega la URL en la política del equipo (issue #214): `api.ejemplo.cr` exacto o
 * `*.ejemplo.cr`. Es una lista FIJA del build y nunca llega por red. Sin `EXPO_PUBLIC_ALLOWED_SERVER_HOSTS` solo se acepta el dominio de
 * `API_SERVER` (la política no puede mandar a otro servidor), que es el comportamiento de siempre.
 */
function resolveAllowedServerHosts(apiServer) {
  const fromEnv = String(process.env.EXPO_PUBLIC_ALLOWED_SERVER_HOSTS || process.env.ALLOWED_SERVER_HOSTS || "").trim();
  if (fromEnv) return fromEnv;
  try {
    return new URL(apiServer).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Información de versión que muestra la app (notas de versión y comparación con la última publicada).
 * Cada variante tiene su propia numeración: lite (entorno de pruebas) y prod (producción).
 * Debe coincidir con la entrada de `apps/server/mobile_versions_test.json` (lite) o `mobile_versions_prod.json` (prod).
 */
const APP_VERSION_INFO_LITE = {
  "version": "1.0.10",
  "id": "62d6cfb5-ee22-42e1-a9c9-8f70b53a3ee4",
  "name": "MonitoreApp",
  "created_at": "2026-12-09T00:00:00Z",
  "title": "Tu sesión y tus acciones sin conexión más seguras, documentos en el checklist de supervisión y mejoras en Producto no conforme",
  "description": "Si la señal falla al renovar tu sesión, ya no vuelves al inicio de sesión; si una acción guardada sin conexión no tiene permiso, solo se quita esa y se te avisa una vez. El checklist de supervisión muestra y guarda los documentos de Planillas del colaborador (con sus archivos), Producto no conforme se filtra y muestra por puesto, los incidentes dicen quién los reportó y las notificaciones indican el turno y la persona.",
  "notas": [
    {
      "title": "No se pierden acciones válidas sin conexión",
      "description": "Si guardaste varias acciones sin conexión y el servidor rechaza una por falta de permiso, ahora se quita solo esa y las demás se envían con normalidad. Antes podían quitarse también las que habías guardado en el mismo momento. Además, se te avisa una sola vez, con un mensaje claro."
    },
    {
      "title": "Tu sesión se mantiene con mala señal",
      "description": "Si la conexión o el servidor fallan justo cuando la app renueva tu sesión, la app lo reintenta y conserva tu sesión en lugar de devolverte al inicio de sesión. Solo se cierra cuando el servidor realmente rechaza tu sesión."
    },
    {
      "title": "Documentos del colaborador en el checklist de supervisión",
      "description": "Los carnés y licencias que había antes en el checklist se reemplazaron por los documentos de Planillas del colaborador. Lo que registras queda guardado en la evaluación, con sus archivos, y puedes verlo en la lista del módulo: las imágenes se ven, el audio y el video se reproducen y los archivos se descargan al abrir el documento."
    },
    {
      "title": "Formulario de cambios más claro",
      "description": "El formulario para registrar cambios en los documentos tiene el mismo estilo que el resto de la aplicación: textos ordenados y botones de ancho completo para guardar o cancelar."
    },
    {
      "title": "Producto no conforme por puesto",
      "description": "En el filtro y en el formulario de Producto no conforme ahora puedes elegir el puesto; al filtrar por puesto se muestran solo sus registros, y al abrir se carga tu puesto actual. Cada registro muestra además el puesto, el ejecutivo y la hora real."
    },
    {
      "title": "Incidentes con quién los reportó",
      "description": "Cada incidente indica ahora la persona que lo reportó."
    },
    {
      "title": "Avisos con turno y persona",
      "description": "Las notificaciones automáticas indican el turno y la persona a la que se refieren, para que sepas de inmediato de qué se trata."
    },
    {
      "title": "Actividades «Cuando aplica» sin turno",
      "description": "El módulo de actividades «Cuando aplica» se puede abrir aunque no tengas un turno activo."
    }
  ]
};

const APP_VERSION_INFO_PROD = {
  "version": "1.0.9",
  "id": "8a0a0f2b-8472-46c6-9905-2296f45cf2fe",
  "name": "MonitoreApp",
  "created_at": "2026-12-09T00:00:00Z",
  "title": "Tu sesión y tus acciones sin conexión más seguras, documentos en el checklist de supervisión y mejoras en Producto no conforme",
  "description": "Si la señal falla al renovar tu sesión, ya no vuelves al inicio de sesión; si una acción guardada sin conexión no tiene permiso, solo se quita esa y se te avisa una vez. El checklist de supervisión muestra y guarda los documentos de Planillas del colaborador (con sus archivos), Producto no conforme se filtra y muestra por puesto, los incidentes dicen quién los reportó y las notificaciones indican el turno y la persona.",
  "notas": [
    {
      "title": "No se pierden acciones válidas sin conexión",
      "description": "Si guardaste varias acciones sin conexión y el servidor rechaza una por falta de permiso, ahora se quita solo esa y las demás se envían con normalidad. Antes podían quitarse también las que habías guardado en el mismo momento. Además, se te avisa una sola vez, con un mensaje claro."
    },
    {
      "title": "Tu sesión se mantiene con mala señal",
      "description": "Si la conexión o el servidor fallan justo cuando la app renueva tu sesión, la app lo reintenta y conserva tu sesión en lugar de devolverte al inicio de sesión. Solo se cierra cuando el servidor realmente rechaza tu sesión."
    },
    {
      "title": "Documentos del colaborador en el checklist de supervisión",
      "description": "Los carnés y licencias que había antes en el checklist se reemplazaron por los documentos de Planillas del colaborador. Lo que registras queda guardado en la evaluación, con sus archivos, y puedes verlo en la lista del módulo: las imágenes se ven, el audio y el video se reproducen y los archivos se descargan al abrir el documento."
    },
    {
      "title": "Formulario de cambios más claro",
      "description": "El formulario para registrar cambios en los documentos tiene el mismo estilo que el resto de la aplicación: textos ordenados y botones de ancho completo para guardar o cancelar."
    },
    {
      "title": "Producto no conforme por puesto",
      "description": "En el filtro y en el formulario de Producto no conforme ahora puedes elegir el puesto; al filtrar por puesto se muestran solo sus registros, y al abrir se carga tu puesto actual. Cada registro muestra además el puesto, el ejecutivo y la hora real."
    },
    {
      "title": "Incidentes con quién los reportó",
      "description": "Cada incidente indica ahora la persona que lo reportó."
    },
    {
      "title": "Avisos con turno y persona",
      "description": "Las notificaciones automáticas indican el turno y la persona a la que se refieren, para que sepas de inmediato de qué se trata."
    },
    {
      "title": "Actividades «Cuando aplica» sin turno",
      "description": "El módulo de actividades «Cuando aplica» se puede abrir aunque no tengas un turno activo."
    }
  ]
};

module.exports = ({ config }) => {

  /** Lite por defecto si no se define APP_VARIANT (prebuild local, EAS preview-lite, etc.). */
  const variant = process.env.APP_VARIANT ?? "lite"; // "lite" | "full" | "prod"
  const APPLICATION_ID_BY_VARIANT = {
    lite: "com.abrjpo98.MonitoreApp.lite",
    full: "com.abrjpo98.MonitoreApp.full",
    prod: "com.abrjpo98.MonitoreApp.prod",
  };
  const applicationId = APPLICATION_ID_BY_VARIANT[variant] || APPLICATION_ID_BY_VARIANT.lite;
  const APP_VERSION_INFO = variant === "lite" ? APP_VERSION_INFO_LITE : APP_VERSION_INFO_PROD;
  const gitCommitLast4 = getGitCommitLast4();

  return {
      expo: {
      /** Nombre visible bajo el ícono: "MonitoreApp (Test)" en lite y "MonitoreApp" en prod/full (en Android lo fija el recurso app_name de cada flavor). */
      name: variant === "lite" ? "MntrApp (Test)" : "MonitoreApp",
      slug: "Gonzalez-Mobile-App",
      version: APP_VERSION_INFO.version,
      platforms: [
        "android",
        "ios",
        "web"
      ],
      orientation: "portrait",
      icon: "./assets/images/icon.png",
      scheme: "monitoreapp",
      userInterfaceStyle: "light",
      newArchEnabled: true,
      ios: {
        supportsTablet: true,
        bundleIdentifier: applicationId
      },
      android: {
        googleServicesFile: "./google-services.json",
        adaptiveIcon: {
          foregroundImage: "./assets/images/adaptive-icon.png",
          backgroundColor: "#ffffff"
        },
        edgeToEdgeEnabled: true,
        permissions: [
          "android.permission.CAMERA",
          "android.permission.RECORD_AUDIO",
          "android.permission.MODIFY_AUDIO_SETTINGS",
          "android.permission.POST_NOTIFICATIONS",
          "android.permission.RECEIVE_BOOT_COMPLETED",
          "android.permission.VIBRATE",
          "android.permission.REQUEST_INSTALL_PACKAGES"
        ],
        package: applicationId
      },
      web: {
        bundler: "metro",
        output: "single",
        favicon: "./assets/images/favicon.png"
      },
      plugins: [
        [
          "./plugins/react-native-picker-fix.js"
        ],
        [
          "./plugins/withAndroidAppVariants.js"
        ],
        "expo-router",
        [
          "expo-notifications",
          {
            icon: "./assets/images/notification-icon.png",
            defaultChannel: "general",
          },
        ],
        [
          "expo-splash-screen",
          {
            image: "./assets/images/splash-icon.png",
            imageWidth: 200,
            resizeMode: "contain",
            backgroundColor: "#ffffff"
          }
        ], [
          "expo-file-system",
          {
            "supportsOpeningDocumentsInPlace": true,
            "enableFileSharing": true
          }
        ],
        "expo-font",
        "expo-web-browser",
        [
          "expo-camera",
          {
            cameraPermission: "La aplicación necesita acceso a la cámara para escanear códigos QR."
          }
        ],
        "expo-audio",
        "expo-video",
        // Permisos que la app no usa y exclusión de backups (issues #177 y #180): sobrevive a `expo prebuild`.
        "./plugins/withAndroidSecurityPolicy.js",
        // APK por arquitectura en vez de uno universal de ~130 MB (issue #179).
        "./plugins/withAndroidAbiSplits.js",
        [
          "./plugins/withAndroidAppVariantsFinalize.js"
        ]
      ],
      experiments: {
        typedRoutes: true
      },
      extra: {
        // Use environment variable if available (Railway production)
        // Falls back to local development URL if not set
        API_SERVER: process.env.EXPO_PUBLIC_API_SERVER ||
          process.env.API_SERVER ||
          process.env.NEXT_PUBLIC_API_SERVER ||
          // test https://api-gonzalez-mobile-monorepo-production.up.railway.app
          // prod https://gonzalez-mobile-server-production.up.railway.app
          "",
        /** Dominios permitidos para la URL del servidor que entrega Guardify (separados por comas; ver `resolveAllowedServerHosts`). */
        ALLOWED_SERVER_HOSTS: resolveAllowedServerHosts(
          process.env.EXPO_PUBLIC_API_SERVER ||
            process.env.API_SERVER ||
            process.env.NEXT_PUBLIC_API_SERVER ||
            ""
        ),
        /** Debe coincidir con `MOBILE_ACCESS_TOKEN` del servidor (query en `/api/main-structure`). */
        MOBILE_ACCESS_TOKEN:
          process.env.EXPO_PUBLIC_MOBILE_ACCESS_TOKEN ||
          process.env.MOBILE_ACCESS_TOKEN ||
          "",
        /**
         * Guardify (registro de equipos, órdenes y catálogo de APK) está APAGADO por defecto: ninguna build lo trae encendido, ni con URL ni con
         * código de empresa, salvo que su perfil de EAS lo pida (hoy solo `guardify-pruebas`). Así una build de producción hecha desde esta rama
         * no puede salir apuntando a Guardify ni a un cliente fijo. Para encenderlo: `EXPO_PUBLIC_GUARDIFY_ENABLED=true` y
         * `EXPO_PUBLIC_GUARDIFY_URL` en el perfil, y recompilar (ver docs/guardify/compilar-apk-pruebas.md).
         */
        GUARDIFY_ENABLED: process.env.EXPO_PUBLIC_GUARDIFY_ENABLED || process.env.GUARDIFY_ENABLED || "",
        /** Sin valor por defecto: la URL de Guardify (staging o producción) se define en el perfil de EAS. */
        GUARDIFY_URL: process.env.EXPO_PUBLIC_GUARDIFY_URL || process.env.GUARDIFY_URL || "",
        /** Cada cuántos segundos manda el equipo su latido (batería y ubicación con permiso). Vacío = 300 (5 min); mínimo 30. */
        GUARDIFY_HEARTBEAT_SECONDS: process.env.EXPO_PUBLIC_GUARDIFY_HEARTBEAT_SECONDS || process.env.GUARDIFY_HEARTBEAT_SECONDS || 60,
        GUARDIFY_APP_KEY: process.env.EXPO_PUBLIC_GUARDIFY_APP_KEY || process.env.GUARDIFY_APP_KEY || "monitoreapp",
        /**
         * Código de empresa embebido. Sin valor por defecto: la app es multicliente; si el perfil no lo trae, la persona lo escribe al registrar
         * el equipo (pantalla de registro de Guardify).
         */
        GUARDIFY_COMPANY_CODE: process.env.EXPO_PUBLIC_GUARDIFY_COMPANY_CODE || process.env.GUARDIFY_COMPANY_CODE || "",
        /** Variante con la que se evaluó esta configuración (la app usa la real, del paquete nativo: ver hooks/appVariant.ts). */
        APP_VARIANT: variant,
        /** Información de versión de la build según el entorno de construcción. */
        APP_VERSION_INFO,
        /** Información de versión por variante: la app elige la de su paquete nativo, aunque esta configuración se haya evaluado con otra. */
        APP_VERSION_INFO_BY_VARIANT: { lite: APP_VERSION_INFO_LITE, full: APP_VERSION_INFO_PROD, prod: APP_VERSION_INFO_PROD },
        MINUTES_LIFE_TIME_TOKEN: 24 * 60, // 24 hours (default)
        APP_MODE: process.env.APP_MODE || process.env.NODE_ENV || "dev",
        GIT_COMMIT_LAST4: gitCommitLast4,
        router: {},
        eas: {
          projectId: "0e68d6d2-7653-4d13-a407-3823ff43722a"
        }
      }
    }
  }
};