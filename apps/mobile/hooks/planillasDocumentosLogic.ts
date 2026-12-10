/**
 * Documentos del empleado en Planillas (carnés, licencias…) dentro del checklist de supervisión. Módulo PURO (sin React Native): se prueba en Node.
 *
 * Los cambios que la persona hace (editar, validar, rechazar, fijar, liberar, anular) NO se mandan a Planillas al momento: se guardan en el dispositivo
 * como una cola ordenada (`CambioDoc[]`), se ven en pantalla al instante (`vistaDelDocumento`) y se envían todos juntos al crear el checklist.
 */

export type ArchivoDoc = { id: number; nombre: string; mime: string; tamano: number; orden: number; descripcion: string | null };
export type DocPlanillas = {
  id: number;
  tipo: { codigo: string; nombre: string };
  subtipos: { codigo: string; nombre: string }[];
  numero: string | null;
  emision: string | null;
  vence: string | null;
  estado: string;
  activo: boolean;
  origen: string | null;
  motivoRechazo: string | null;
  archivos: ArchivoDoc[];
  fijado: boolean;
  anulado: unknown;
};

/** Un archivo nuevo del formulario de edición, guardado en el dispositivo (expo-files). */
export type ArchivoLocalDoc = { nombre: string; extension: string; mime: string; storedFileName: string };

export type CambioDoc =
  | { tipo: 'editar'; documentoId: number; emision: string | null; vence: string | null; numero: string | null; observaciones: string | null; archivos: ArchivoLocalDoc[] }
  | { tipo: 'validar' | 'fijar' | 'liberar'; documentoId: number }
  | { tipo: 'rechazar' | 'anular'; documentoId: number; motivo: string };

export type AccionDoc = 'validar' | 'rechazar' | 'fijar' | 'liberar' | 'anular';

const up = (v: unknown): string => String(v ?? '').trim().toUpperCase();

export const esPorValidar = (d: Pick<DocPlanillas, 'estado'>): boolean => up(d.estado) === 'POR_VALIDAR';
export const esRechazado = (d: Pick<DocPlanillas, 'estado'>): boolean => up(d.estado) === 'RECHAZADO';
export const estaAnulado = (d: Pick<DocPlanillas, 'anulado'>): boolean => d.anulado != null && d.anulado !== false && d.anulado !== '';
/**
 * «Validado»: ya pasó la validación. Es VALIDADO, o cualquiera de los estados de vigencia (VIGENTE, VENCIDO, SIN_VENCIMIENTO…) mientras no esté por
 * validar, rechazado ni anulado.
 */
export function estaValidado(d: Pick<DocPlanillas, 'estado' | 'anulado'>): boolean {
  if (estaAnulado(d)) return false;
  const e = up(d.estado);
  return e !== '' && e !== 'POR_VALIDAR' && e !== 'RECHAZADO' && e !== 'ANULADO' && e !== 'PENDIENTE';
}

/** Botones que corresponden a un documento (ya con los cambios pendientes aplicados). «Editar» siempre está, salvo anulado. */
export function accionesDisponibles(d: Pick<DocPlanillas, 'estado' | 'anulado' | 'fijado'>): AccionDoc[] {
  if (estaAnulado(d)) return [];
  if (esPorValidar(d)) return ['validar', 'rechazar'];
  if (estaValidado(d)) return [d.fijado ? 'liberar' : 'fijar', 'anular'];
  return [];
}

const ETIQUETA_ACCION: Record<AccionDoc | 'editar', string> = {
  editar: 'Edición de datos o archivos',
  validar: 'Validar',
  rechazar: 'Rechazar',
  fijar: 'Fijar',
  liberar: 'Liberar',
  anular: 'Anular',
};
export const etiquetaDeAccion = (t: AccionDoc | 'editar'): string => ETIQUETA_ACCION[t];

/** Agrega un cambio a la cola. Las decisiones que se contradicen se reemplazan: un nuevo «editar» pisa al anterior del documento; validar/rechazar y fijar/liberar son excluyentes. */
export function agregarCambio(cambios: readonly CambioDoc[], nuevo: CambioDoc): CambioDoc[] {
  const grupo = (t: string): string => (t === 'validar' || t === 'rechazar' ? 'decision' : t === 'fijar' || t === 'liberar' ? 'fijado' : t);
  const g = grupo(nuevo.tipo);
  return [...cambios.filter((c) => !(c.documentoId === nuevo.documentoId && grupo(c.tipo) === g)), nuevo];
}

/** Quita los cambios de un documento (por ejemplo al descartar su edición). */
export const quitarCambiosDeDocumento = (cambios: readonly CambioDoc[], documentoId: number): CambioDoc[] => cambios.filter((c) => c.documentoId !== documentoId);

/** Nombres de archivo del dispositivo que usan los cambios (para borrarlos al deshacer o cambiar de empleado). */
export function archivosLocalesDe(cambios: readonly CambioDoc[]): string[] {
  const out = new Set<string>();
  for (const c of cambios) if (c.tipo === 'editar') for (const a of c.archivos) if (a.storedFileName) out.add(a.storedFileName);
  return [...out];
}

/** Lo que ve la persona: el documento con los cambios pendientes ya aplicados, y cuáles son. */
export function vistaDelDocumento(doc: DocPlanillas, cambios: readonly CambioDoc[]): DocPlanillas & { pendientes: string[]; archivosNuevos: ArchivoLocalDoc[] } {
  let v: DocPlanillas = { ...doc };
  const pendientes: string[] = [];
  let archivosNuevos: ArchivoLocalDoc[] = [];
  for (const c of cambios) {
    if (c.documentoId !== doc.id) continue;
    pendientes.push(etiquetaDeAccion(c.tipo));
    switch (c.tipo) {
      case 'editar':
        v = { ...v, emision: c.emision ?? v.emision, vence: c.vence ?? v.vence, numero: c.numero ?? v.numero };
        archivosNuevos = c.archivos;
        break;
      case 'validar':
        v = { ...v, estado: 'VALIDADO', motivoRechazo: null };
        break;
      case 'rechazar':
        v = { ...v, estado: 'RECHAZADO', motivoRechazo: c.motivo };
        break;
      case 'fijar':
        v = { ...v, fijado: true };
        break;
      case 'liberar':
        v = { ...v, fijado: false };
        break;
      case 'anular':
        v = { ...v, anulado: { motivo: c.motivo }, activo: false };
        break;
    }
  }
  return { ...v, pendientes, archivosNuevos };
}

export type CampoDoc = { etiqueta: string; valor: string };
const ESTADOS_TEXTO: Record<string, string> = {
  VIGENTE: 'Vigente',
  VENCIDO: 'Vencido',
  SIN_VENCIMIENTO: 'Sin vencimiento',
  POR_VALIDAR: 'Por validar',
  RECHAZADO: 'Rechazado',
  VALIDADO: 'Validado',
};
export const textoDeEstado = (estado: string): string => ESTADOS_TEXTO[up(estado)] ?? String(estado ?? '').trim();

/** Los datos que se muestran de un documento (sin «renovacionDe» ni «completarDatos»; «motivo del rechazo» solo si está rechazado). El tipo y los subtipos van aparte. */
export function camposVisibles(d: DocPlanillas): CampoDoc[] {
  const campos: CampoDoc[] = [
    { etiqueta: 'Número', valor: d.numero ?? '—' },
    { etiqueta: 'Emisión', valor: d.emision ?? '—' },
    { etiqueta: 'Vencimiento', valor: d.vence ?? '—' },
    { etiqueta: 'Estado', valor: textoDeEstado(d.estado) },
    { etiqueta: 'Activo', valor: d.activo ? 'Sí' : 'No' },
    { etiqueta: 'Origen', valor: d.origen ?? '—' },
    { etiqueta: 'Fijado', valor: d.fijado ? 'Sí' : 'No' },
  ];
  if (esRechazado(d)) campos.push({ etiqueta: 'Motivo del rechazo', valor: d.motivoRechazo?.trim() || '—' });
  if (estaAnulado(d)) {
    const m = (d.anulado as any)?.motivo;
    campos.push({ etiqueta: 'Anulado', valor: typeof m === 'string' && m.trim() ? `Sí — ${m.trim()}` : 'Sí' });
  }
  return campos;
}

/** «Tipo» y, si los hay, los subtipos: «Licencias — Tipo B3 (…)». Sin subtipos, solo el tipo. */
export function tituloDelDocumento(d: Pick<DocPlanillas, 'tipo' | 'subtipos'>): { tipo: string; subtipos: string[] } {
  return { tipo: String(d.tipo?.nombre ?? '').trim(), subtipos: (d.subtipos ?? []).map((s) => String(s?.nombre ?? '').trim()).filter(Boolean) };
}

/** Clasificación del archivo para mostrarlo: imagen, video, audio o cualquier otro (descarga). */
export type TipoArchivoVista = 'image' | 'video' | 'audio' | 'archivo';
export function tipoDeArchivo(mime: string | null | undefined, nombre?: string): TipoArchivoVista {
  const m = String(mime ?? '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  const ext = String(nombre ?? '').toLowerCase().split('.').pop() ?? '';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'm4v', 'webm', '3gp'].includes(ext)) return 'video';
  if (['mp3', 'm4a', 'aac', 'wav', 'ogg'].includes(ext)) return 'audio';
  return 'archivo';
}

/** ¿El token especial sigue vigente? `expiresAtMs` y `ahoraMs` están en la misma escala (hora de pared). Con un margen de 30 s para no mandar uno a punto de vencer. */
export const tokenDocsVigente = (expiresAtMs: number | null | undefined, ahoraMs: number): boolean => Number.isFinite(Number(expiresAtMs)) && Number(expiresAtMs) - 30_000 > ahoraMs;

/** Resumen de los cambios para avisar a la persona («2 cambios pendientes: Validar, Edición…»). */
export function resumenDeCambios(cambios: readonly CambioDoc[]): string {
  if (!cambios.length) return 'Sin cambios pendientes';
  return `${cambios.length} ${cambios.length === 1 ? 'cambio pendiente' : 'cambios pendientes'}`;
}

/**
 * Lo que se muestra de un documento en pantalla (con los cambios pendientes ya aplicados), en un formato simple y sin archivos binarios.
 * Viaja con el checklist y el servidor lo guarda dentro de la evaluación, en la sección «documentos».
 */
export type DocSnapshot = {
  id: number;
  tipo: { codigo: string; nombre: string };
  subtipos: { codigo: string; nombre: string }[];
  numero: string | null;
  emision: string | null;
  vence: string | null;
  estado: string;
  activo: boolean;
  origen: string | null;
  fijado: boolean;
  /** Solo si el estado es RECHAZADO. */
  motivoRechazo: string | null;
  /** Motivo de la anulación, si el documento quedó anulado con estos cambios. */
  anulado: { motivo: string } | null;
  /** Cambios hechos en este checklist (por ejemplo «Validar», «Edición de datos o archivos»). */
  pendientes: string[];
  /** Archivos que ya tenía el documento en Planillas. */
  archivos: { id: number; nombre: string; mime: string; tamano: number }[];
  /** Archivos nuevos subidos en este checklist (el servidor los guarda en el bucket y los registra). */
  archivosNuevos: { nombre: string; extension: string; mime: string }[];
};

export function instantaneaDeDocumento(doc: DocPlanillas, cambios: readonly CambioDoc[]): DocSnapshot {
  const v = vistaDelDocumento(doc, cambios);
  const anulado = estaAnulado(v) ? { motivo: String((v.anulado as { motivo?: unknown } | null)?.motivo ?? '') } : null;
  return {
    id: v.id,
    tipo: { codigo: v.tipo?.codigo ?? '', nombre: v.tipo?.nombre ?? '' },
    subtipos: (v.subtipos ?? []).map((s) => ({ codigo: s.codigo, nombre: s.nombre })),
    numero: v.numero ?? null,
    emision: v.emision ?? null,
    vence: v.vence ?? null,
    estado: v.estado,
    activo: v.activo,
    origen: v.origen ?? null,
    fijado: Boolean(v.fijado),
    motivoRechazo: esRechazado(v) ? v.motivoRechazo?.trim() || null : null,
    anulado,
    pendientes: v.pendientes,
    archivos: (v.archivos ?? []).map((a) => ({ id: a.id, nombre: a.nombre, mime: a.mime, tamano: a.tamano })),
    archivosNuevos: v.archivosNuevos.map((a) => ({ nombre: a.nombre, extension: a.extension, mime: a.mime })),
  };
}

export const instantaneaDeDocumentos = (docs: readonly DocPlanillas[], cambios: readonly CambioDoc[]): DocSnapshot[] => docs.map((d) => instantaneaDeDocumento(d, cambios));

/** Un documento tal como queda guardado en la sección «documentos» de la evaluación (formato del servidor). */
export type DocGuardado = {
  id: number;
  tipo: { codigo: string; nombre: string };
  subtipos: { codigo: string; nombre: string }[];
  numero: string | null;
  emision: string | null;
  vence: string | null;
  estado: string;
  activo: boolean;
  origen: string | null;
  fijado: boolean;
  motivo_rechazo: string | null;
  anulado: { motivo: string } | null;
  cambios: string[];
  observaciones: string | null;
  archivos_planillas: { id: number; nombre: string; mime: string; tamano: number }[];
  /** Archivos guardados en el servidor (bucket): se piden por get-image / get-video / get-audio / get-file. */
  archivos: { name: string; type: 'image' | 'video' | 'audio' | 'file'; extension: string; original_name: string; mime: string }[];
};

/** Los datos que se muestran en la lista del módulo para un documento guardado (mismo criterio que en el formulario). */
export function camposDeDocumentoGuardado(d: DocGuardado): CampoDoc[] {
  const campos: CampoDoc[] = [
    { etiqueta: 'Número', valor: d.numero ?? '—' },
    { etiqueta: 'Emisión', valor: d.emision ?? '—' },
    { etiqueta: 'Vencimiento', valor: d.vence ?? '—' },
    { etiqueta: 'Estado', valor: textoDeEstado(d.estado) },
    { etiqueta: 'Activo', valor: d.activo ? 'Sí' : 'No' },
    { etiqueta: 'Origen', valor: d.origen ?? '—' },
    { etiqueta: 'Fijado', valor: d.fijado ? 'Sí' : 'No' },
  ];
  if (up(d.estado) === 'RECHAZADO') campos.push({ etiqueta: 'Motivo del rechazo', valor: d.motivo_rechazo?.trim() || '—' });
  if (d.anulado) campos.push({ etiqueta: 'Anulado', valor: d.anulado.motivo?.trim() || 'Sí' });
  if (d.observaciones?.trim()) campos.push({ etiqueta: 'Observaciones', valor: d.observaciones.trim() });
  return campos;
}

/** Ruta del servidor para pedir un archivo guardado del checklist, según su tipo. */
export function rutaDeArchivoChecklist(tipo: string): 'get-image' | 'get-video' | 'get-audio' | 'get-file' {
  return tipo === 'image' ? 'get-image' : tipo === 'video' ? 'get-video' : tipo === 'audio' ? 'get-audio' : 'get-file';
}

/** La sección «documentos» de una evaluación guardada: `null` si no tiene (checklists anteriores). */
export function seccionDocumentos(evaluacion: unknown): { documentos: DocGuardado[] } | null {
  if (!Array.isArray(evaluacion)) return null;
  const s = evaluacion.find((x: any) => String(x?.id ?? '').toLowerCase() === 'documentos' && Array.isArray(x?.documentos));
  return s ? { documentos: s.documentos as DocGuardado[] } : null;
}
