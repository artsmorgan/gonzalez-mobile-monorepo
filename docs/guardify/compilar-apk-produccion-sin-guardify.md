# APK de producción SIN Guardify (issue #227)

Un APK de producción **no** debe traer Guardify encendido, ni la URL ni el código de empresa de Guardify, y debe apuntar al servidor de producción. Esta guía es para quien compila.

## Por qué hace falta cuidado

Las variables de los perfiles de `eas.json` **solo se aplican con `eas build`**. Con una compilación local (`expo prebuild` + `gradlew assembleProdRelease`) la app solo ve:

1. las variables de la terminal desde donde se compila, y
2. los archivos `.env` de `apps/mobile` (Expo los carga solo).

Por eso un `.env` de pruebas (con `EXPO_PUBLIC_GUARDIFY_ENABLED=true` o un túnel de desarrollo como servidor) **contamina cualquier build hecha en esa carpeta**, también la de producción. Y las variables `EXPO_PUBLIC_*` se **incrustan al empaquetar el JavaScript**: tienen que estar definidas en el comando que arma el bundle (`gradlew assembleRelease`), no solo en `prebuild`.

## Pasos

1. Aparta el `.env` de pruebas (restáuralo al terminar):

   ```powershell
   cd apps/mobile
   Rename-Item .env .env.pruebas
   ```

2. En la misma terminal, define las variables de producción:

   ```powershell
   $env:APP_VARIANT = "prod"
   $env:EXPO_PUBLIC_API_SERVER = "https://gonzalez-mobile-server-production.up.railway.app"
   $env:EXPO_PUBLIC_ALLOWED_SERVER_HOSTS = "gonzalez-mobile-server-production.up.railway.app"
   $env:EXPO_PUBLIC_GUARDIFY_ENABLED = "false"
   $env:EXPO_PUBLIC_MOBILE_ACCESS_TOKEN = "<token de producción>"
   ```

   Usa `"false"` y no una cadena vacía: con vacío, `app.config.js` leería `GUARDIFY_ENABLED` de un `.env`.

3. **Verifica la configuración** (mismas variables, misma terminal). Termina con código 1 y dice qué corregir si algo está mal:

   ```powershell
   node scripts/verificarBuildSinGuardify.js
   ```

   Comprueba que Guardify esté apagado y sin URL ni código de empresa, que el servidor sea el de producción (no pruebas, ni un túnel como trycloudflare o ngrok, ni una dirección local) y que el único dominio permitido sea el de producción.

4. Compila:

   ```powershell
   npx expo prebuild --platform android
   cd android
   ./gradlew :app:assembleProdRelease
   ```

   Con EAS: `eas build --platform android --profile production-sin-guardify` (el perfil ya trae el servidor de producción y Guardify apagado; igual conviene apartar el `.env`).

5. **Verifica el APK** (manual): instálalo en un teléfono. Debe abrir directo en el inicio de sesión, **sin** la pantalla «Pendiente de aprobación».

6. Restaura el `.env` de pruebas:

   ```powershell
   Rename-Item .env.pruebas .env
   ```

## Qué lleva cada perfil de EAS

| Perfil | Servidor | Guardify |
|---|---|---|
| `production-prod` | producción (explícito) | apagado (por defecto) |
| `production-sin-guardify` | producción | apagado (`"false"` explícito) |
| `guardify-pruebas` | pruebas | **encendido** (es el único) |

`app.config.js` trae Guardify apagado y sin URL por defecto; su servidor por defecto es el de **pruebas**, así que una compilación a la que se le olvide `EXPO_PUBLIC_API_SERVER` no puede salir apuntando a producción por accidente (y el script lo detecta).
