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
  "version": "1.0.11",
  "id": "6c2e24f9-0856-40c2-987e-5793be857f83",
  "name": "MonitoreApp",
  "created_at": "2026-12-22T00:00:00Z",
  "title": "Las marcas ya no se bloquean por falta de espacio, vacaciones desde la app y aviso cuando no hay conexión",
  "description": "La app guarda menos datos en el teléfono y libera espacio antes de marcar, para que las marcas no se queden sin guardar. En «Sincronizaciones» ves por qué no se aceptó un pendiente. Aparece un aviso si no hay internet y no has iniciado sesión. Se corrigen la entrega de puestos y el envío de los cambios de artículos. Además, puedes solicitar vacaciones desde la app, marcar «Llave devuelta» y la app pide encender la ubicación antes de guardar.",
  "notas": [
    {
      "title": "Marcas y espacio en el teléfono",
      "description": "La app puede guardar más información y ya no conserva las fotos pendientes dentro de su base de datos. Antes de marcar borra temporales y, antes de una entrada, las copias del turno anterior. Lo que aún no se ha enviado no se borra."
    },
    {
      "title": "Mensaje claro cuando no se puede guardar",
      "description": "La app distingue entre el teléfono sin espacio y el almacenamiento de la aplicación lleno, y explica qué hacer en cada caso. Si una salida sin conexión no se puede guardar, te avisa que no quedó registrada. No borres los datos de la aplicación ni la desinstales si tienes marcas sin enviar."
    },
    {
      "title": "Motivo del rechazo en «Sincronizaciones»",
      "description": "Cada pendiente indica si está por enviarse o si no se aceptó, con el motivo, el número de intentos y la hora del último."
    },
    {
      "title": "Aviso sin conexión antes de iniciar sesión",
      "description": "Si no has iniciado sesión y no hay internet, aparece un aviso de pantalla completa para que restablezcas la conexión. Se quita solo cuando vuelve."
    },
    {
      "title": "Entrega de puestos",
      "description": "Se corrige el error que aparecía aunque la entrega sí se había guardado, y que dejaba el pendiente sin borrarse."
    },
    {
      "title": "Cambios en los artículos del puesto",
      "description": "Los cambios que haces desde Actividades, Checklist de supervisión y Entrega de puestos se guardan y se envían juntos, también si los hiciste sin conexión. Mientras estén pendientes los ves en el equipo del puesto. Si ya hay un registro más reciente, se conserva ese."
    },
    {
      "title": "Solicitud de vacaciones",
      "description": "En el menú aparece «Solicitud de vacaciones» (cuando tu empresa habilita el módulo). Eliges el tipo y el rango de fechas, ves los turnos que abarca, indicas el motivo, adjuntas archivos, fotos o audio, firmas y asignas quién cubre cada turno con su código o QR. Quien aprueba puede aprobar o rechazar la solicitud con su firma. Este módulo funciona solo con internet."
    },
    {
      "title": "Casilla «Llave devuelta»",
      "description": "Al registrar o editar un movimiento de una llave puedes marcar, si quieres, la casilla «Llave devuelta». Es opcional: si no la marcas, el movimiento se guarda como «No devuelta». En la lista de movimientos verás «Llave devuelta: Sí» o «No»."
    },
    {
      "title": "Ubicación encendida para guardar",
      "description": "Antes de guardar un registro la app comprueba que la ubicación esté encendida. Si no lo está, te muestra el aviso «Enciende la ubicación para continuar» con un botón para abrir la configuración. Las acciones guardadas sin conexión se envían igual que antes."
    },
    {
      "title": "Aviso cuando una acción no tiene permiso",
      "description": "Si intentas algo para lo que no tienes permiso, la app te lo avisa siempre, también cuando la acción se reenvía desde los pendientes sin conexión; antes a veces no veías ninguna alerta."
    }
  ]
};

const APP_VERSION_INFO_PROD = {
  "version": "1.0.10",
  "id": "c35f134f-bcac-4524-a5ba-06e385616f00",
  "name": "MonitoreApp",
  "created_at": "2026-12-22T00:00:00Z",
  "title": "Las marcas ya no se bloquean por falta de espacio, vacaciones desde la app y aviso cuando no hay conexión",
  "description": "La app guarda menos datos en el teléfono y libera espacio antes de marcar, para que las marcas no se queden sin guardar. En «Sincronizaciones» ves por qué no se aceptó un pendiente. Aparece un aviso si no hay internet y no has iniciado sesión. Se corrigen la entrega de puestos y el envío de los cambios de artículos. Además, puedes solicitar vacaciones desde la app, marcar «Llave devuelta» y la app pide encender la ubicación antes de guardar.",
  "notas": [
    {
      "title": "Marcas y espacio en el teléfono",
      "description": "La app puede guardar más información y ya no conserva las fotos pendientes dentro de su base de datos. Antes de marcar borra temporales y, antes de una entrada, las copias del turno anterior. Lo que aún no se ha enviado no se borra."
    },
    {
      "title": "Mensaje claro cuando no se puede guardar",
      "description": "La app distingue entre el teléfono sin espacio y el almacenamiento de la aplicación lleno, y explica qué hacer en cada caso. Si una salida sin conexión no se puede guardar, te avisa que no quedó registrada. No borres los datos de la aplicación ni la desinstales si tienes marcas sin enviar."
    },
    {
      "title": "Motivo del rechazo en «Sincronizaciones»",
      "description": "Cada pendiente indica si está por enviarse o si no se aceptó, con el motivo, el número de intentos y la hora del último."
    },
    {
      "title": "Aviso sin conexión antes de iniciar sesión",
      "description": "Si no has iniciado sesión y no hay internet, aparece un aviso de pantalla completa para que restablezcas la conexión. Se quita solo cuando vuelve."
    },
    {
      "title": "Entrega de puestos",
      "description": "Se corrige el error que aparecía aunque la entrega sí se había guardado, y que dejaba el pendiente sin borrarse."
    },
    {
      "title": "Cambios en los artículos del puesto",
      "description": "Los cambios que haces desde Actividades, Checklist de supervisión y Entrega de puestos se guardan y se envían juntos, también si los hiciste sin conexión. Mientras estén pendientes los ves en el equipo del puesto. Si ya hay un registro más reciente, se conserva ese."
    },
    {
      "title": "Solicitud de vacaciones",
      "description": "En el menú aparece «Solicitud de vacaciones» (cuando tu empresa habilita el módulo). Eliges el tipo y el rango de fechas, ves los turnos que abarca, indicas el motivo, adjuntas archivos, fotos o audio, firmas y asignas quién cubre cada turno con su código o QR. Quien aprueba puede aprobar o rechazar la solicitud con su firma. Este módulo funciona solo con internet."
    },
    {
      "title": "Casilla «Llave devuelta»",
      "description": "Al registrar o editar un movimiento de una llave puedes marcar, si quieres, la casilla «Llave devuelta». Es opcional: si no la marcas, el movimiento se guarda como «No devuelta». En la lista de movimientos verás «Llave devuelta: Sí» o «No»."
    },
    {
      "title": "Ubicación encendida para guardar",
      "description": "Antes de guardar un registro la app comprueba que la ubicación esté encendida. Si no lo está, te muestra el aviso «Enciende la ubicación para continuar» con un botón para abrir la configuración. Las acciones guardadas sin conexión se envían igual que antes."
    },
    {
      "title": "Aviso cuando una acción no tiene permiso",
      "description": "Si intentas algo para lo que no tienes permiso, la app te lo avisa siempre, también cuando la acción se reenvía desde los pendientes sin conexión; antes a veces no veías ninguna alerta."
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
        "./plugins/withAndroidAlmacenamiento.js",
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