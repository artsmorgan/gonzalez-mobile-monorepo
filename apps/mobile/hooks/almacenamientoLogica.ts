/**
 * Reglas para que el almacenamiento del teléfono no se llene e impida registrar marcas. Módulo PURO (sin Expo/React Native), para probarlo en Node.
 *
 *  - Las fotos que esperan envío no viajan en base64 dentro de AsyncStorage: se guardan como archivo y la cola solo conserva el nombre.
 *  - Antes de marcar se borran temporales viejos y copias locales que se vuelven a descargar. Nunca trabajo pendiente.
 */
import { isPendingWorkKey } from './cleanupGuard';

export const PREFIJO_FOTO_COLA = 'foto_cola';

/** Escribe una foto (base64 o data URI) en un archivo y devuelve su nombre. */
export type GuardarFoto = (base64: string) => string;

export function esRefFoto(v: unknown): boolean {
  return typeof v === 'string' && /^foto_cola_[A-Za-z0-9-]+\.jpg$/.test(v);
}

export function esFotoEnBase64(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  if (/^data:image\/[^;]+;base64,/.test(v)) return true;
  // Base64 sin prefijo: un nombre de archivo o una dirección nunca son tan largos ni carecen de puntos.
  return v.length >= 1000 && /^[A-Za-z0-9+/\r\n]+={0,2}$/.test(v);
}

/** Devuelve la referencia al archivo; si no era una foto o no se pudo guardar, el valor tal cual (nunca se pierde la foto). */
export function aRefFoto<T>(value: T, guardar: GuardarFoto): T | string {
  if (!esFotoEnBase64(value)) return value;
  try {
    return guardar(value);
  } catch {
    return value;
  }
}

function conFotosEnArchivo(obj: any, campos: readonly string[], guardar: GuardarFoto): any {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  let out = obj;
  for (const campo of campos) {
    if (!esFotoEnBase64(obj[campo])) continue;
    const ref = aRefFoto(obj[campo], guardar);
    if (ref === obj[campo]) continue;
    if (out === obj) out = { ...obj };
    out[campo] = ref;
  }
  return out;
}

/** Aplica `cambiar` a cada elemento; devuelve el MISMO arreglo si ninguno cambió. */
function mapearSinCopiar<T>(lista: T[], cambiar: (item: T) => T): T[] {
  let cambio = false;
  const out = lista.map((item) => {
    const nuevo = cambiar(item);
    if (nuevo !== item) cambio = true;
    return nuevo;
  });
  return cambio ? out : lista;
}

function enRequestData(accion: any, cambiar: (rd: any) => any): any {
  const rd = accion?.requestData;
  if (!rd || typeof rd !== 'object') return accion;
  const nuevo = cambiar(rd);
  return nuevo === rd ? accion : { ...accion, requestData: nuevo };
}

/** `visitors_actions`: la foto de la cédula. */
export function sacarFotosDeVisitantes<T>(acciones: T[], guardar: GuardarFoto): T[] {
  return mapearSinCopiar(acciones, (a) => enRequestData(a, (rd) => conFotosEnArchivo(rd, ['foto_cedula'], guardar)));
}

/** `visitors_cache`: la copia local de las visitas registradas sin conexión. */
export function sacarFotosDeCacheVisitantes<T>(visitas: T[], guardar: GuardarFoto): T[] {
  return mapearSinCopiar(visitas, (v) => conFotosEnArchivo(v, ['foto_cedula'], guardar));
}

/**
 * `entrega_puestos_actions`: las fotos de quien entrega y quien recibe. `sinAdjuntos` quita los archivos de los artículos, que la
 * sincronización ya descarta al enviar (van con los cambios de artículos).
 */
export function sacarFotosDeEntregas<T>(acciones: T[], guardar: GuardarFoto, sinAdjuntos?: (articulos: string) => string): T[] {
  return mapearSinCopiar(acciones, (a) =>
    enRequestData(a, (rd) => {
      let out = conFotosEnArchivo(rd, ['image_receives', 'image_delivery'], guardar);
      if (sinAdjuntos && typeof rd.articulos_puesto === 'string') {
        const articulos = sinAdjuntos(rd.articulos_puesto);
        if (articulos.length < rd.articulos_puesto.length) out = { ...out, articulos_puesto: articulos };
      }
      return out;
    }),
  );
}

/** Lado mayor máximo de una foto: suficiente para leer una cédula y unas diez veces más liviana que la de la cámara completa. */
export const LADO_MAXIMO_FOTO = 1600;

/** De los tamaños que ofrece la cámara (`"1600x1200"`), el mayor que no pase del máximo; si todos pasan, el menor. */
export function elegirTamanoFoto(tamanos: readonly string[], maximo = LADO_MAXIMO_FOTO): string | undefined {
  const medidos = tamanos
    .map((t) => ({ t, m: /^(\d+)x(\d+)$/.exec(t) }))
    .filter((x) => x.m)
    .map((x) => ({ t: x.t, lado: Math.max(+x.m![1], +x.m![2]), area: +x.m![1] * +x.m![2] }))
    .sort((a, b) => a.area - b.area);
  const caben = medidos.filter((x) => x.lado <= maximo);
  return (caben.length ? caben[caben.length - 1] : medidos[0])?.t;
}

/** Listas generales que sirven para cualquier turno: se conservan (las mismas que la limpieza al marcar entrada). */
const CATALOGOS_QUE_SE_CONSERVAN: readonly string[] = [
  'categories_cache',
  'tipo_activos_cache',
  'incidents_classifications_cache',
  'document_types_cache',
  'executives_cache',
  'puestos_corpo_cache',
  'categoria_mantenimiento_cache',
  'tipo_quejas_cache',
  'tipo_clientes_quejas_cache',
];

/** ¿Es una copia local de datos del servidor que se puede borrar antes de marcar entrada? */
export function esCopiaLocalBorrable(key: string): boolean {
  if (isPendingWorkKey(key) || CATALOGOS_QUE_SE_CONSERVAN.includes(key)) return false;
  return /_cache(_[A-Za-z0-9]+)*$/.test(key);
}

/** Carpetas del directorio de caché donde la cámara, la galería, el selector, el audio y la impresión dejan sus temporales. */
export const CARPETAS_TEMPORALES: readonly string[] = ['Camera', 'ImagePicker', 'DocumentPicker', 'Audio', 'ImageManipulator', 'Print'];

/** Un temporal reciente puede pertenecer a un formulario todavía abierto. */
export const EDAD_MINIMA_TEMPORAL_MS = 60 * 60 * 1000;

export function esTemporalBorrable(
  archivo: { nombre: string; modificadoMs: number | null | undefined },
  ahoraMs: number,
  pendientes: ReadonlySet<string>,
): boolean {
  if (pendientes.has(archivo.nombre)) return false;
  const t = Number(archivo.modificadoMs);
  return Number.isFinite(t) && t > 0 && ahoraMs - t >= EDAD_MINIMA_TEMPORAL_MS;
}

/**
 * Descargas que pueden quedar olvidadas fuera de las carpetas temporales: documentos abiertos solo para verlos, reportes a medio guardar
 * (en la raíz del caché) y el instalador de una actualización (en documentos). Ninguna forma parte de un pendiente.
 */
export function esDescargaOlvidada(nombre: string): boolean {
  return /^(planillas_doc_|checklist_doc_|reportes?_)/.test(nombre) || /\.apk$/i.test(nombre);
}
