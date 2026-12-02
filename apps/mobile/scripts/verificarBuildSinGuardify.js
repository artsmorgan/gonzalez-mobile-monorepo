#!/usr/bin/env node
/**
 * Verifica, ANTES de compilar un APK de producción sin Guardify (issue #227), que la configuración con la que se va a empaquetar es la correcta:
 *   - Guardify apagado, sin URL ni código de empresa de Guardify;
 *   - el servidor de la app es el de producción (no el de pruebas, ni un túnel de desarrollo como trycloudflare o ngrok, ni una dirección local);
 *   - el dominio permitido para la URL que entrega Guardify es solo el de producción.
 *
 * Uso (desde `apps/mobile`, con las MISMAS variables que usará la compilación; Expo carga también los `.env`):
 *     node scripts/verificarBuildSinGuardify.js
 *     node scripts/verificarBuildSinGuardify.js --servidor https://otro-servidor.example      (otro servidor esperado)
 *     node scripts/verificarBuildSinGuardify.js --archivo config.json                         (verifica un `expo config --json` ya guardado)
 * Termina con código 1 si hay algún error, para usarlo como paso previo de la compilación. La parte de instalar el APK y comprobar que abre directo en el
 * inicio de sesión (sin «Pendiente de aprobación») sigue siendo manual.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

const SERVIDOR_PRODUCCION = 'https://gonzalez-mobile-server-production.up.railway.app';

const SI = new Set(['1', 'true', 'on', 'si', 'sí', 'yes', 's']);
const encendido = (v) => SI.has(String(v ?? '').trim().toLowerCase());
const limpio = (v) => String(v ?? '').trim();
const sinBarra = (u) => limpio(u).replace(/\/+$/, '').toLowerCase();

function hostDe(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** Direcciones que nunca deben ser el servidor de un APK de producción: túneles de desarrollo y redes locales. */
const DESARROLLO = [
  [/trycloudflare\.com$/, 'un túnel de desarrollo (trycloudflare)'],
  [/(^|\.)ngrok(-free)?\.(io|app|dev)$/, 'un túnel de desarrollo (ngrok)'],
  [/(^|\.)loca\.lt$/, 'un túnel de desarrollo (localtunnel)'],
  [/^localhost$|^127\.|^0\.0\.0\.0$|^\[?::1\]?$/, 'una dirección local'],
  [/^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./, 'una dirección de red local'],
  [/\.local$/, 'una dirección de red local'],
];

/**
 * Revisa el `extra` de la configuración de Expo. Devuelve `{ ok, errores, avisos }`; `errores` impiden compilar, `avisos` no.
 * `servidor` es el servidor de producción esperado (por defecto el de MonitoreApp).
 */
function verificarExtra(extra, opciones = {}) {
  const servidor = sinBarra(opciones.servidor || SERVIDOR_PRODUCCION);
  const e = extra && typeof extra === 'object' ? extra : {};
  const errores = [];
  const avisos = [];

  if (encendido(e.GUARDIFY_ENABLED)) errores.push(`Guardify está ENCENDIDO (GUARDIFY_ENABLED = «${limpio(e.GUARDIFY_ENABLED)}»). En producción debe quedar apagado: define EXPO_PUBLIC_GUARDIFY_ENABLED=false.`);
  if (limpio(e.GUARDIFY_URL)) errores.push(`La build trae la URL de Guardify «${limpio(e.GUARDIFY_URL)}». Debe quedar vacía (revisa EXPO_PUBLIC_GUARDIFY_URL y los archivos .env).`);
  if (limpio(e.GUARDIFY_COMPANY_CODE)) errores.push(`La build trae el código de empresa de Guardify «${limpio(e.GUARDIFY_COMPANY_CODE)}». Debe quedar vacío (revisa EXPO_PUBLIC_GUARDIFY_COMPANY_CODE y los archivos .env).`);

  const api = limpio(e.API_SERVER);
  const hostApi = hostDe(api);
  if (!api) {
    errores.push('La build no trae servidor (API_SERVER vacío). Define EXPO_PUBLIC_API_SERVER con el servidor de producción.');
  } else {
    const dev = DESARROLLO.find(([re]) => re.test(hostApi));
    if (dev) errores.push(`El servidor de la app es ${dev[1]} (${api}). Un APK de producción no puede apuntar ahí.`);
    else if (sinBarra(api) !== servidor) errores.push(`El servidor de la app es ${api} y no el de producción (${SERVIDOR_PRODUCCION === servidor ? SERVIDOR_PRODUCCION : opciones.servidor}). ¿Faltó EXPO_PUBLIC_API_SERVER?`);
  }

  const permitidos = limpio(e.ALLOWED_SERVER_HOSTS).split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  const hostProduccion = hostDe(servidor);
  if (!permitidos.length) errores.push('No hay dominios permitidos para la URL del servidor que entrega Guardify (ALLOWED_SERVER_HOSTS vacío).');
  else if (permitidos.length !== 1 || permitidos[0] !== hostProduccion) errores.push(`Los dominios permitidos son «${permitidos.join(', ')}»; debe ser solo «${hostProduccion}» (EXPO_PUBLIC_ALLOWED_SERVER_HOSTS).`);

  if (!limpio(e.MOBILE_ACCESS_TOKEN)) avisos.push('MOBILE_ACCESS_TOKEN está vacío: si el servidor de producción lo exige, la app no podrá pedir la estructura. Define EXPO_PUBLIC_MOBILE_ACCESS_TOKEN.');

  return { ok: errores.length === 0, errores, avisos };
}

/** La configuración PÚBLICA que Expo empaqueta (con las variables de la terminal y los `.env`), la misma que verá la build. */
function leerExtraDeExpo() {
  const salida = execFileSync('npx', ['expo', 'config', '--type', 'public', '--json'], { encoding: 'utf8', shell: true, maxBuffer: 20 * 1024 * 1024 });
  const inicio = salida.indexOf('{');
  const json = JSON.parse(salida.slice(inicio));
  return (json.extra ?? json.expo?.extra) || {};
}

function main(argv) {
  const arg = (nombre) => {
    const i = argv.indexOf(nombre);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const archivo = arg('--archivo');
  let extra;
  try {
    if (archivo) {
      const json = JSON.parse(fs.readFileSync(archivo, 'utf8'));
      extra = (json.extra ?? json.expo?.extra) || {};
    } else {
      extra = leerExtraDeExpo();
    }
  } catch (e) {
    console.error(`No se pudo leer la configuración: ${e instanceof Error ? e.message : e}`);
    return 2;
  }
  const r = verificarExtra(extra, { servidor: arg('--servidor') });
  console.log(`Servidor de la app:  ${limpio(extra.API_SERVER) || '(vacío)'}`);
  console.log(`Guardify:            ${encendido(extra.GUARDIFY_ENABLED) ? 'ENCENDIDO' : 'apagado'}${limpio(extra.GUARDIFY_URL) ? ` · URL ${limpio(extra.GUARDIFY_URL)}` : ''}`);
  for (const a of r.avisos) console.warn(`AVISO: ${a}`);
  if (r.ok) {
    console.log('OK: la configuración es la de producción sin Guardify.');
    return 0;
  }
  for (const err of r.errores) console.error(`ERROR: ${err}`);
  console.error('NO compiles el APK de producción hasta corregirlo.');
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { verificarExtra, SERVIDOR_PRODUCCION };
