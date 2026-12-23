/**
 * Cambios a los artículos de los puestos: la parte sin dependencias (se prueba en Node).
 * La cola está en `cambiosArticulosCola.ts` y el envío en `cambiosArticulos.ts`.
 */

export type CambioArticuloPendiente = {
  uid: string;
  puesto_id: number;
  sucursal_id: number;
  origen: string;
  articulo_id: number;
  tipo: string;
  nombre: string;
  estado: string;
  cantidad_requerida: number;
  cantidad_real: number;
  observaciones: string;
  marca?: string;
  modelo?: string;
  serie?: string;
  /** Hora de la acción (ISO), la misma que usa el registro del módulo. */
  hora_accion: string;
  /** Referencias a copias propias en expo-files: ningún módulo las borra. */
  mantenimiento_files?: Array<{ id: string; type: any; name: string; extension: string; localFileName: string }>;
};

export type ResultadoCambioArticulo = {
  uid: string;
  puesto_id: number;
  articulo_id: number;
  tipo: 'plan' | 'asignado';
  resultado: 'creado' | 'actualizado' | 'descartado' | 'error';
  mantenimiento: any | null;
  /** Solo cuando `resultado` es «error». */
  mensaje?: string;
};

function tipoNormalizado(tipo: unknown): 'plan' | 'asignado' {
  const t = String(tipo ?? '').trim().toLowerCase();
  return t === 'plan' || t.includes('plan de') ? 'plan' : 'asignado';
}

/** Identifica un artículo: un «plan» y un «asignado» pueden compartir id. */
export function claveDeCambio(c: { tipo?: unknown; articulo_id: number }): string {
  return `${tipoNormalizado(c.tipo)}:${Number(c.articulo_id)}`;
}

/** Lo mismo para un artículo de la jerarquía o del listado de «Equipo del puesto». */
export function claveDeArticulo(art: any): string {
  return `${tipoNormalizado(art?.source ?? art?.tipo)}:${Number(art?.id ?? art?.estructura_id)}`;
}

export function ordenarCambios<T extends { hora_accion: string }>(cambios: T[]): T[] {
  return [...cambios].sort((a, b) => new Date(a.hora_accion).getTime() - new Date(b.hora_accion).getTime());
}

/** Pone en los artículos los registros que devolvió el servidor (con su id). */
export function ponerMantenimientosDelServidor(articulos: any[], resultados: ResultadoCambioArticulo[]): any[] {
  const hora = (m: any) => new Date(m?.updated_at ?? 0).getTime() || 0;
  return articulos.map((art) => {
    const clave = claveDeArticulo(art);
    const recibidos = resultados.filter((r) => r.mantenimiento?.id && `${r.tipo}:${r.articulo_id}` === clave);
    if (recibidos.length === 0) return art;

    let lista: any[] = Array.isArray(art.mantenimientos) ? [...art.mantenimientos] : [];
    for (const { mantenimiento } of recibidos) {
      lista = [mantenimiento, ...lista.filter((m) => Number(m?.id) !== Number(mantenimiento.id))];
    }
    const candidatos = [art.ultimo_mantenimiento, ...recibidos.map((r) => r.mantenimiento)].filter(
      // Un último «solo local» (sin origen en el servidor) lo sustituye lo recibido.
      (m) => m && !m.evaluacion_mantenimiento_origen,
    );
    const ultimo = candidatos.reduce((a, b) => (hora(b) >= hora(a) ? b : a));
    lista = lista.filter((m) => !m?.evaluacion_mantenimiento_origen);
    return { ...art, mantenimientos: lista, ultimo_mantenimiento: ultimo, ultimo_registro_mantenimiento: ultimo };
  });
}
