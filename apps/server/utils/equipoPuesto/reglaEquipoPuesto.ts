/**
 * Regla única del equipo del puesto (los artículos): la usan las actividades de Inventario, el Checklist de supervisión,
 * la Entrega de puestos y el Equipo del puesto (mantenimiento de equipo).
 *
 * - La hora que cuenta es la de la ACCIÓN (cuándo se hizo el registro), nunca la de cuándo corre el servidor.
 * - La app manda la hora de PARED (la de /api/server-time, ver horaAccion.ts): se usa tal cual. Solo una hora adelantada a la pared de
 *   ahora se toma por instante real (versiones antiguas, #218) y se convierte con `aPared`. Así todo se compara y se guarda en la misma convención.
 * - Una acción con hora imposible (adelantada aun después de convertir) NO toca el equipo (el registro del formulario sí se crea).
 * - Una acción más vieja que el último mantenimiento del artículo no crea ni modifica nada de ese artículo.
 */
import { aPared } from "../zonaHoraria";

/** Cuánto puede adelantarse la hora de una acción a la hora de pared de ahora (relojes desajustados). */
export const TOPE_ADELANTO_ACCION_MS = 5 * 60 * 1000;

export type HoraAccion =
  | { ok: true; pared: Date; instante: Date }
  | { ok: false; motivo: "invalida" | "adelantada"; instante: Date | null };

/** Deja la hora de la acción en hora de pared, o explica por qué no sirve. */
export function normalizarHoraAccion(cruda: unknown, ahora: Date = new Date(), tope: number = TOPE_ADELANTO_ACCION_MS): HoraAccion {
  const instante = cruda instanceof Date ? cruda : new Date(cruda as any);
  if (cruda == null || String(cruda).trim() === "" || Number.isNaN(instante.getTime())) {
    return { ok: false, motivo: "invalida", instante: null };
  }
  const paredAhora = aPared(ahora).getTime();
  if (instante.getTime() <= paredAhora + tope) return { ok: true, pared: instante, instante };
  // Adelantada a la pared de ahora: una versión antigua mandaba el instante real (6 h más tarde). Se convierte y se vuelve a comprobar.
  const convertida = aPared(instante);
  if (convertida.getTime() > paredAhora + tope) return { ok: false, motivo: "adelantada", instante };
  return { ok: true, pared: convertida, instante };
}

export type UltimoMantenimiento = { id?: number | null; estado?: string | null; updated_at?: Date | string | null } | null | undefined;

export type DecisionArticulo =
  | { accion: "descartar"; motivo: "mas_viejo" }
  | { accion: "crear" }
  /** Pasa de no Bueno a Bueno: se completa el último registro (fecha_solucion = hora de la acción). */
  | { accion: "completar"; id: number }
  /** Sigue sin estar Bueno: se actualiza el último; `reabre` si cambió el estado (se limpia fecha_solucion). */
  | { accion: "actualizar"; id: number; reabre: boolean }
  /** Sigue Bueno: se actualiza el último registro sin más. */
  | { accion: "refrescar"; id: number };

/** Qué hacer con un artículo según su último mantenimiento y el estado que trae la acción (hora ya en pared). */
export function decidirCambioArticulo(ultimo: UltimoMantenimiento, estadoNuevo: string, accionPared: Date): DecisionArticulo {
  if (!ultimo || !ultimo.id) return { accion: "crear" };
  if (ultimo.updated_at != null) {
    const ultimoMs = new Date(ultimo.updated_at).getTime();
    // «Superior» estricto: una acción con la misma hora que el último registro sí se aplica.
    if (!Number.isNaN(ultimoMs) && ultimoMs > accionPared.getTime()) return { accion: "descartar", motivo: "mas_viejo" };
  }
  const antes = String(ultimo.estado ?? "").trim();
  const ahora = String(estadoNuevo ?? "").trim();
  const id = Number(ultimo.id);
  if (antes !== "Bueno" && ahora === "Bueno") return { accion: "completar", id };
  if (antes !== "Bueno" && ahora !== "Bueno") return { accion: "actualizar", id, reabre: antes !== ahora };
  if (antes === "Bueno" && ahora !== "Bueno") return { accion: "crear" };
  return { accion: "refrescar", id };
}

export function claveArticulo(tipo: unknown, id: unknown): string {
  const t = String(tipo ?? "").trim().toLowerCase();
  const plan = t === "plan" || t.includes("plan de");
  return `${plan ? "plan" : "asignado"}:${Number(id)}`;
}

/**
 * Candado por artículo: dos peticiones del mismo artículo no leen-deciden-escriben a la vez (evita dos registros abiertos o dos PNC).
 * Toma los candados en orden fijo para no bloquearse entre sí. Es por proceso: no sustituye una restricción en la base.
 * Un candado nunca debe impedir una creación normal: espera su turno y siempre se libera, aunque `fn` falle.
 */
const colas = new Map<string, Promise<void>>();

export async function conCandadoArticulos<T>(claves: string[], fn: () => Promise<T>): Promise<T> {
  const ordenadas = Array.from(new Set(claves)).sort();
  const liberar: Array<() => void> = [];
  try {
    for (const clave of ordenadas) {
      const previa = colas.get(clave) ?? Promise.resolve();
      let soltar!: () => void;
      const actual = new Promise<void>((res) => { soltar = res; });
      const cola = previa.then(() => actual);
      colas.set(clave, cola);
      await previa;
      liberar.push(() => {
        soltar();
        if (colas.get(clave) === cola) colas.delete(clave);
      });
    }
    return await fn();
  } finally {
    for (const l of liberar) l();
  }
}
