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
  "version": "1.0.9",
  "id": "db824904-7fc5-4586-a0be-a4cbaa414800",
  "name": "MonitoreApp",
  "created_at": "2026-12-01T00:00:00Z",
  "title": "Permisos sin cerrar sesión, menú según Guardify, actividades de formulario y cambio de servidor sin perder pendientes",
  "description": "Un permiso faltante ya no te saca de la sesión, el menú respeta tu rol de Guardify, las actividades pueden ser de un formulario o «Cuando aplica» (con contador por turno), el estado de permisos y mutuos se ve por color, la edición de actividades muestra el día correcto, las acciones sin conexión se guardan con la hora correcta y el cambio de servidor espera a lo que tienes pendiente sin conexión.",
  "notas": [
    {
      "title": "Permisos sin cerrar la sesión",
      "description": "Si una acción no se puede hacer por falta de permiso, en cualquier módulo (evaluaciones, entregas, actividades y demás), la app lo avisa con «No tienes permiso para realizar esta acción» y tu sesión sigue abierta. Antes algunos módulos te devolvían al inicio de sesión."
    },
    {
      "title": "Menú según tu rol en Guardify",
      "description": "El menú y las pantallas ya no muestran módulos que tu rol no tiene, y si entras a uno por un enlace directo la app te regresa. Funciona aunque tu cédula esté registrada en Guardify con o sin guiones o espacios."
    },
    {
      "title": "Cambio de servidor sin perder lo pendiente",
      "description": "Cuando Guardify cambia la dirección del servidor, la app espera a que termine de enviar lo que guardaste sin conexión y recién entonces cambia, para no perder nada. Si queda algo sin enviar, te lo avisa y respeta el plazo de 72 horas."
    },
    {
      "title": "Actividades «Cuando aplica»",
      "description": "Puedes crear actividades con la frecuencia «Cuando aplica»: se muestran en cada turno mientras estén vigentes y se pueden marcar cada vez que ocurren, sin acumular pendientes de turnos anteriores."
    },
    {
      "title": "Actividades de formulario",
      "description": "Al crear una actividad puedes elegir «Formulario: …» en el tipo de actividad; los formularios salen en orden alfabético después de «Normal» e «Inventario». La actividad se cumple sola cuando se guarda ese formulario en tu turno, incluso si lo guardas sin conexión; no se marca a mano. La tarjeta trae el botón «Llenar formulario» y, ya cumplida, el número del registro. Los formularios «Cuando aplica» llevan siempre esa frecuencia: se selecciona sola y la lista de frecuencia queda bloqueada con un aviso."
    },
    {
      "title": "Crear actividades en tu turno",
      "description": "El tipo de turno de una actividad nueva ahora empieza con el de tu marca actual, para que la actividad creada para hoy aparezca en tu lista y no solo cuando el turno es diurno."
    },
    {
      "title": "Estado de solicitudes con color",
      "description": "En la lista de Solicitud de permiso y de Mutuos acuerdos el estado se muestra como una etiqueta de color: amarillo para Pendiente, verde para Aprobado y rojo para Rechazado."
    },
    {
      "title": "Ubicación del puesto sin permiso",
      "description": "Si no tienes permiso para cambiar la ubicación de un puesto, la app lo avisa con «No tienes permiso para realizar esta acción» y tu sesión sigue abierta."
    },
    {
      "title": "Contador de actividades «Cuando aplica»",
      "description": "Las actividades «Cuando aplica» se pueden hacer varias veces en el turno. La tarjeta ahora dice «Sin realizar en este turno» o «Realizada N veces en este turno», porque después de marcarla la lista vuelve a mostrar la casilla libre para la siguiente vez."
    },
    {
      "title": "Edición de actividades",
      "description": "Al editar una actividad, las fechas de inicio y de fin ya se muestran con el día correcto (antes aparecían un día antes). También puedes cambiar el tipo de formulario de la actividad."
    },
    {
      "title": "Hora correcta en acciones sin conexión",
      "description": "Las acciones que haces antes de que la app haya obtenido la hora del servidor (por ejemplo, un equipo que arranca sin conexión) ahora se guardan con la hora de Costa Rica. Antes podían llegar con 6 horas de adelanto."
    },
    {
      "title": "Rutas y Giras retirado",
      "description": "Se quitó el botón «Rutas y Giras» de Evaluaciones: esa pantalla no estaba conectada a ninguna función del servidor y no guardaba datos."
    },
    {
      "title": "Fallo de Guardify queda registrado",
      "description": "Si Guardify responde con un error de su servidor al abrir tu sesión de acceso, la app ya no lo trata en silencio como falta de conexión: tu trabajo sigue igual, pero el error queda registrado para poder revisarlo."
    },
    {
      "title": "Hora correcta en las notificaciones",
      "description": "La lista de notificaciones mostraba la hora con 6 horas de retraso. Ahora muestra la hora real de Costa Rica en la que se creó cada aviso."
    },
    {
      "title": "Revisión de vehículos como actividad «Cuando aplica»",
      "description": "«Vehículos detenidos» ahora se llama «Revisión de vehículos (vehículos detenidos)» y, como actividad del puesto, lleva la frecuencia «Cuando aplica»: se cumple con el primer registro y cada nuevo registro suma al contador."
    }
  ]
};

const APP_VERSION_INFO_PROD = {
  "version": "1.0.8",
  "id": "294f0f73-8c94-48c1-84dc-f121791f9f36",
  "name": "MonitoreApp",
  "created_at": "2026-12-01T00:00:00Z",
  "title": "Permisos sin cerrar sesión, menú según Guardify, actividades de formulario y cambio de servidor sin perder pendientes",
  "description": "Un permiso faltante ya no te saca de la sesión, el menú respeta tu rol de Guardify, las actividades pueden ser de un formulario o «Cuando aplica» (con contador por turno), el estado de permisos y mutuos se ve por color, la edición de actividades muestra el día correcto, las acciones sin conexión se guardan con la hora correcta y el cambio de servidor espera a lo que tienes pendiente sin conexión.",
  "notas": [
    {
      "title": "Permisos sin cerrar la sesión",
      "description": "Si una acción no se puede hacer por falta de permiso, en cualquier módulo (evaluaciones, entregas, actividades y demás), la app lo avisa con «No tienes permiso para realizar esta acción» y tu sesión sigue abierta. Antes algunos módulos te devolvían al inicio de sesión."
    },
    {
      "title": "Menú según tu rol en Guardify",
      "description": "El menú y las pantallas ya no muestran módulos que tu rol no tiene, y si entras a uno por un enlace directo la app te regresa. Funciona aunque tu cédula esté registrada en Guardify con o sin guiones o espacios."
    },
    {
      "title": "Cambio de servidor sin perder lo pendiente",
      "description": "Cuando Guardify cambia la dirección del servidor, la app espera a que termine de enviar lo que guardaste sin conexión y recién entonces cambia, para no perder nada. Si queda algo sin enviar, te lo avisa y respeta el plazo de 72 horas."
    },
    {
      "title": "Actividades «Cuando aplica»",
      "description": "Puedes crear actividades con la frecuencia «Cuando aplica»: se muestran en cada turno mientras estén vigentes y se pueden marcar cada vez que ocurren, sin acumular pendientes de turnos anteriores."
    },
    {
      "title": "Actividades de formulario",
      "description": "Al crear una actividad puedes elegir «Formulario: …» en el tipo de actividad; los formularios salen en orden alfabético después de «Normal» e «Inventario». La actividad se cumple sola cuando se guarda ese formulario en tu turno, incluso si lo guardas sin conexión; no se marca a mano. La tarjeta trae el botón «Llenar formulario» y, ya cumplida, el número del registro. Los formularios «Cuando aplica» llevan siempre esa frecuencia: se selecciona sola y la lista de frecuencia queda bloqueada con un aviso."
    },
    {
      "title": "Crear actividades en tu turno",
      "description": "El tipo de turno de una actividad nueva ahora empieza con el de tu marca actual, para que la actividad creada para hoy aparezca en tu lista y no solo cuando el turno es diurno."
    },
    {
      "title": "Estado de solicitudes con color",
      "description": "En la lista de Solicitud de permiso y de Mutuos acuerdos el estado se muestra como una etiqueta de color: amarillo para Pendiente, verde para Aprobado y rojo para Rechazado."
    },
    {
      "title": "Ubicación del puesto sin permiso",
      "description": "Si no tienes permiso para cambiar la ubicación de un puesto, la app lo avisa con «No tienes permiso para realizar esta acción» y tu sesión sigue abierta."
    },
    {
      "title": "Contador de actividades «Cuando aplica»",
      "description": "Las actividades «Cuando aplica» se pueden hacer varias veces en el turno. La tarjeta ahora dice «Sin realizar en este turno» o «Realizada N veces en este turno», porque después de marcarla la lista vuelve a mostrar la casilla libre para la siguiente vez."
    },
    {
      "title": "Edición de actividades",
      "description": "Al editar una actividad, las fechas de inicio y de fin ya se muestran con el día correcto (antes aparecían un día antes). También puedes cambiar el tipo de formulario de la actividad."
    },
    {
      "title": "Hora correcta en acciones sin conexión",
      "description": "Las acciones que haces antes de que la app haya obtenido la hora del servidor (por ejemplo, un equipo que arranca sin conexión) ahora se guardan con la hora de Costa Rica. Antes podían llegar con 6 horas de adelanto."
    },
    {
      "title": "Rutas y Giras retirado",
      "description": "Se quitó el botón «Rutas y Giras» de Evaluaciones: esa pantalla no estaba conectada a ninguna función del servidor y no guardaba datos."
    },
    {
      "title": "Fallo de Guardify queda registrado",
      "description": "Si Guardify responde con un error de su servidor al abrir tu sesión de acceso, la app ya no lo trata en silencio como falta de conexión: tu trabajo sigue igual, pero el error queda registrado para poder revisarlo."
    },
    {
      "title": "Hora correcta en las notificaciones",
      "description": "La lista de notificaciones mostraba la hora con 6 horas de retraso. Ahora muestra la hora real de Costa Rica en la que se creó cada aviso."
    },
    {
      "title": "Revisión de vehículos como actividad «Cuando aplica»",
      "description": "«Vehículos detenidos» ahora se llama «Revisión de vehículos (vehículos detenidos)» y, como actividad del puesto, lleva la frecuencia «Cuando aplica»: se cumple con el primer registro y cada nuevo registro suma al contador."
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