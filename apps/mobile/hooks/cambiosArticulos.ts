/**
 * Único camino de la app para cambiar los artículos de un puesto desde Actividades, Checklist y Entrega de puestos.
 * Cada cambio se guarda primero en el teléfono y, con conexión, se envía enseguida (todos los puestos en una llamada),
 * en paralelo con el registro del módulo. La jerarquía solo se actualiza con lo que devuelve el servidor.
 * Estos envíos no esperan turno ni hacen esperar a los demás.
 */
import { anotarRechazos } from './rechazos';
import { motivoLegible, veredicto } from './rechazosLogica';
import { apiServer } from '../utils/apiServer';
import authedFetch from '@/hooks/authedFetch';
import { deleteFile, getFile, saveBase64File } from '@/hooks/fileStorage';
import { cambiarCola, leerCambiosPendientes } from '@/hooks/cambiosArticulosCola';
import {
  ponerMantenimientosDelServidor,
  type CambioArticuloPendiente,
  type ResultadoCambioArticulo,
} from '@/hooks/cambiosArticulosCore';
import { modificarArticulosDelPuesto, type PuestoArticuloFormInput } from '@/hooks/puestoArticulosSync';
import { hydrateArticulosPuestoFilesForApi } from '@/utils/articuloMantenimientoFiles';

type Sesion = { refreshAccessToken: () => Promise<boolean>; logout: () => Promise<any> };

export type ArticuloModificado = PuestoArticuloFormInput & {
  nombre?: string;
  marca?: string;
  modelo?: string;
  serie?: string;
};

const TIPO_DE_ARCHIVO = { image: 'image', audio: 'audio', video: 'video', document: 'text' } as const;

async function copiarArchivos(articulo: ArticuloModificado): Promise<CambioArticuloPendiente['mantenimiento_files']> {
  const copias: NonNullable<CambioArticuloPendiente['mantenimiento_files']> = [];
  for (const f of articulo.mantenimiento_files ?? []) {
    try {
      const { base64 } = await getFile(f.localFileName);
      const localFileName = await saveBase64File({
        base64,
        extension: String(f.extension || 'dat').replace(/^\./, ''),
        type: TIPO_DE_ARCHIVO[f.type] ?? 'text',
        prefix: 'articulo_cambio',
      });
      copias.push({ id: f.id, type: f.type, name: f.name, extension: f.extension, localFileName });
    } catch (e) {
      console.warn('[cambiosArticulos] No se pudo copiar el adjunto:', f.localFileName, e);
    }
  }
  return copias.length > 0 ? copias : undefined;
}

/** Guarda los cambios y, si hay conexión, los envía sin hacer esperar al módulo. Nunca falla hacia el módulo. */
export async function registrarCambiosArticulos(
  params: {
    puestoId: number;
    sucursalId: number;
    origen: 'Actividad' | 'Checklist de supervisión' | 'Entrega de puesto';
    articulos: ArticuloModificado[];
    horaAccionMs: number;
    isConnected: boolean;
  } & Sesion,
): Promise<void> {
  const { puestoId, sucursalId, origen, articulos, horaAccionMs, isConnected } = params;
  try {
    if (!(Number(puestoId) > 0) || articulos.length === 0) return;
    const horaAccion = new Date(horaAccionMs).toISOString();
    const nuevos: CambioArticuloPendiente[] = [];
    for (const a of articulos) {
      nuevos.push({
        uid: `${horaAccionMs}-${a.id}-${Math.random().toString(36).slice(2, 10)}`,
        puesto_id: Number(puestoId),
        sucursal_id: Number(sucursalId) || 0,
        origen,
        articulo_id: Number(a.id),
        tipo: String(a.tipo ?? ''),
        nombre: String(a.nombre ?? 'Artículo'),
        estado: String(a.estado),
        cantidad_requerida: Number(a.cantidad_requerida) || 1,
        cantidad_real: Number(a.cantidad_real) || 0,
        observaciones: String(a.observaciones ?? ''),
        marca: a.marca,
        modelo: a.modelo,
        serie: a.serie,
        hora_accion: horaAccion,
        mantenimiento_files: await copiarArchivos(a),
      });
    }
    await cambiarCola((lista) => [...lista, ...nuevos]);
    if (isConnected) void sincronizarCambiosArticulos(params);
  } catch (e) {
    console.error('[cambiosArticulos] No se pudieron guardar los cambios de artículos:', e);
  }
}

let enCurso: Promise<void> | null = null;
let repetir = false;

/** Envía todo lo pendiente en una llamada. Si llega otra petición mientras envía, da una vuelta más al terminar. */
export function sincronizarCambiosArticulos(sesion: Sesion): Promise<void> {
  if (enCurso) {
    repetir = true;
    return enCurso;
  }
  enCurso = (async () => {
    try {
      do {
        repetir = false;
        await enviarPendientes(sesion);
      } while (repetir);
    } catch (e) {
      console.error('[cambiosArticulos] No se pudo sincronizar:', e);
    } finally {
      enCurso = null;
    }
  })();
  return enCurso;
}

// Los cambios van en una sola llamada y sin sello: el motivo de cada uno se anota aquí.
async function enviarPendientes({ refreshAccessToken, logout }: Sesion): Promise<void> {
  const apiUrl = apiServer();
  const pendientes = await leerCambiosPendientes();
  if (!apiUrl || pendientes.length === 0) return;

  const cambios = JSON.parse(await hydrateArticulosPuestoFilesForApi(JSON.stringify(pendientes)));
  const response = await authedFetch({
    url: `${apiUrl}/api/articulo-mantenimiento/sincronizar`,
    init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cambios }) },
    refreshAccessToken,
    logout,
    // Una sola llamada con los archivos de todos los puestos.
    timeoutMs: 300_000,
  });
  if (!response) return;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.status || !Array.isArray(data.data)) {
    const v = veredicto(response.status, data);
    if (v.tipo === 'rechazado') await anotarRechazos(pendientes.map((c) => [`cambio:${c.uid}`, v.motivo]));
    return;
  }
  await anotarRechazos(
    (data.data as ResultadoCambioArticulo[]).map((r) => [`cambio:${r.uid}`, r.resultado === 'error' ? motivoLegible(200, r.mensaje) : null]),
  );

  const resueltos = (data.data as ResultadoCambioArticulo[]).filter((r) => r.resultado !== 'error');
  for (const puestoId of new Set(resueltos.map((r) => Number(r.puesto_id)))) {
    await modificarArticulosDelPuesto(puestoId, (articulos) =>
      ponerMantenimientosDelServidor(articulos, resueltos.filter((r) => Number(r.puesto_id) === puestoId)),
    );
  }

  // Se quitan de la cola después de actualizar la jerarquía: en ningún momento la tabla vuelve a lo viejo.
  const enviados = new Set(resueltos.map((r) => r.uid));
  await cambiarCola((lista) => lista.filter((c) => !enviados.has(c.uid)));
  for (const c of pendientes) {
    if (!enviados.has(c.uid)) continue;
    for (const f of c.mantenimiento_files ?? []) await deleteFile(f.localFileName).catch(() => {});
  }
}
