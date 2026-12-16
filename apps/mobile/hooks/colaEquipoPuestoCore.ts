/**
 * Orden de sincronización del equipo del puesto.
 *
 * Las actividades de Inventario, el Checklist de supervisión, la Entrega de puestos y el Equipo del puesto (mantenimiento) guardan sus acciones sin conexión en
 * cuatro colas distintas. Antes cada cola se enviaba por separado y en un orden fijo, así que una acción vieja podía llegar DESPUÉS de una más nueva del mismo
 * puesto y el servidor la descartaba. Aquí se agrupan por puesto y cada acción espera su turno: solo se envía la más antigua pendiente de su puesto (las de
 * puestos distintos no se esperan entre sí). Cada cola sigue enviando de una en una y esperando la respuesta del servidor.
 *
 * Una acción que ya falló `MAX_INTENTOS` veces deja de bloquear a las demás del puesto (un rechazo permanente no debe frenar todo el equipo).
 */
export type ColaEquipo = 'entrega' | 'activities' | 'checklist' | 'mantenimiento';

export const CLAVE_COLA: Record<ColaEquipo, string> = {
  entrega: 'entrega_puestos_actions',
  activities: 'activities_actions',
  checklist: 'checklist_supervision_actions',
  mantenimiento: 'articulo_mantenimiento_actions',
};

/** Orden de desempate cuando dos acciones tienen exactamente la misma hora. */
export const ORDEN_COLA: ColaEquipo[] = ['activities', 'checklist', 'entrega', 'mantenimiento'];
export const MAX_INTENTOS = 3;

export type AccionEquipo = { cola: ColaEquipo; clave: string; puestoId: number; horaMs: number; indice: number };

function aEntero(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

function aMs(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Date.parse(String(v));
  return Number.isFinite(n) ? n : null;
}

/** Identificador estable de una acción dentro de su cola. */
export function claveAccion(cola: ColaEquipo, a: any): string {
  switch (cola) {
    case 'entrega':
      return `entrega:${a?.id ?? ''}`;
    case 'checklist':
      return `checklist:${a?.type}:${a?.id_local ?? a?.id ?? ''}`;
    case 'activities':
      return `activities:${a?.type}:${a?.activity_id ?? ''}:${a?.revisionEquipo_id ?? ''}`;
    case 'mantenimiento':
      return `mantenimiento:${a?.type}:${a?.id_local ?? a?.id ?? ''}`;
  }
}

/** Puesto al que se vincula la acción (null si no toca el equipo de un puesto o es una acción antigua sin puesto). */
export function puestoDeAccion(cola: ColaEquipo, a: any): number | null {
  switch (cola) {
    case 'entrega':
      return a?.type === 'create' ? aEntero(a?.puesto_cola ?? a?.requestData?.puesto_id) : null;
    case 'checklist':
      return a?.type === 'create' || a?.type === 'update' ? aEntero(a?.puesto_cola ?? a?.requestData?.puesto_id) : null;
    case 'activities':
      return a?.type === 'update' || a?.type === 'update-equipo' ? aEntero(a?.puesto_cola) : null;
    case 'mantenimiento':
      return a?.type === 'create' || a?.type === 'update' ? aEntero(a?.puesto_cola ?? a?.meta?.puestoId) : null;
  }
}

/** Hora (de pared, en ms) en que se hizo la acción. */
export function horaDeAccion(cola: ColaEquipo, a: any): number | null {
  switch (cola) {
    case 'entrega':
      return aMs(a?.hora_cola ?? a?.requestData?.hora_accion ?? a?.requestData?.created_at);
    case 'checklist':
      return aMs(a?.hora_cola ?? a?.requestData?.created_at ?? a?.requestData?.hora_accion);
    case 'activities':
      return aMs(a?.hora_cola ?? a?.timestamp ?? a?.requestData?.hora_accion);
    case 'mantenimiento':
      return aMs(a?.hora_cola ?? a?.requestData?.hora_accion ?? a?.timestamp);
  }
}

export function accionesDeEquipo(colas: Partial<Record<ColaEquipo, any[]>>): AccionEquipo[] {
  const salida: AccionEquipo[] = [];
  for (const cola of ORDEN_COLA) {
    const lista = colas[cola];
    if (!Array.isArray(lista)) continue;
    lista.forEach((a, indice) => {
      const puestoId = puestoDeAccion(cola, a);
      const horaMs = horaDeAccion(cola, a);
      if (puestoId == null || horaMs == null) return;
      salida.push({ cola, clave: claveAccion(cola, a), puestoId, horaMs, indice });
    });
  }
  return salida;
}

/**
 * ¿Le toca a esta acción? Solo a la más antigua pendiente de su puesto, sin contar las que ya agotaron sus intentos.
 * Una acción sin puesto u hora (antigua, o que no toca equipo) siempre puede ir.
 */
export function leToca(accion: AccionEquipo | null, pendientes: AccionEquipo[], intentos: Record<string, number>): boolean {
  if (!accion) return true;
  if ((intentos[accion.clave] ?? 0) >= MAX_INTENTOS) return true;
  const rango = (x: AccionEquipo) => [x.horaMs, ORDEN_COLA.indexOf(x.cola), x.indice] as const;
  const antes = (a: AccionEquipo, b: AccionEquipo) => {
    const ra = rango(a);
    const rb = rango(b);
    for (let i = 0; i < 3; i++) if (ra[i] !== rb[i]) return ra[i] < rb[i];
    return false;
  };
  for (const otra of pendientes) {
    if (otra.puestoId !== accion.puestoId || otra.clave === accion.clave) continue;
    if ((intentos[otra.clave] ?? 0) >= MAX_INTENTOS) continue;
    if (antes(otra, accion)) return false;
  }
  return true;
}

