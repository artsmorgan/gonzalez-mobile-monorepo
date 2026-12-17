/**
 * Comprobación y obtención de vacaciones en Planillas.
 *
 * Planillas todavía NO tiene APIs dedicadas a vacaciones. Mientras tanto:
 *  - `comprobarVacaciones` SÍ funciona: usa el token de Planillas (el que entrega al iniciar sesión) para consultar los turnos que tiene la persona en el
 *    rango de fechas, que es lo que se necesita para crear y para aprobar la solicitud.
 *  - `obtenerVacacionesDisponibles` y `registrarVacacionesEnPlanillas` son los puntos donde se conectará la API cuando exista: hoy devuelven
 *    `disponible: false` / `registrada: false` y NO inventan datos ni escriben nada en Planillas.
 */
import { getPermitTurnosFromPlanillasRange, type PermitTurnoRow } from "../getPermitTurnosFromPlanillasRange";

export type ComprobacionVacaciones = { ok: boolean; mensaje: string; turnos: PermitTurnoRow[] };

/** Turnos de la persona en el rango (con el token de Planillas). `ok` es false si no hay turnos o no se pudo consultar. */
export async function comprobarVacaciones(p: {
  token: string;
  empleadoCodigo: string;
  fechaInicio: Date;
  fechaFin: Date;
  plazaId?: number | null;
}): Promise<ComprobacionVacaciones> {
  if (!p.token) return { ok: false, mensaje: "Token de Planillas no encontrado", turnos: [] };
  try {
    const turnos = await getPermitTurnosFromPlanillasRange({
      planillasToken: p.token,
      empleadoCodigo: p.empleadoCodigo,
      fechaInicio: p.fechaInicio,
      fechaFin: p.fechaFin,
      plazaId: p.plazaId ?? null,
      fallarSiPlanillasFalla: true,
    });
    return turnos.length
      ? { ok: true, mensaje: "Turnos encontrados", turnos }
      : { ok: false, mensaje: "No hay turnos en el rango de fechas. El usuario está libre esos días.", turnos: [] };
  } catch (error) {
    const detalle = error instanceof Error ? error.message : "Error desconocido";
    return { ok: false, mensaje: `No se pudieron comprobar los turnos: ${detalle}`, turnos: [] };
  }
}

export type VacacionesDisponibles = { disponible: boolean; dias: number | null; mensaje: string };

/** Obtiene los días de vacaciones de la persona. Pendiente de la API de Planillas. */
export async function obtenerVacacionesDisponibles(_p: { token: string; empleadoCodigo: string }): Promise<VacacionesDisponibles> {
  return { disponible: false, dias: null, mensaje: "Planillas aún no ofrece una API de vacaciones" };
}

export type RegistroVacaciones = { registrada: boolean; mensaje: string };

/** Registra las vacaciones aprobadas en Planillas. Pendiente de la API de Planillas: no escribe nada. */
export async function registrarVacacionesEnPlanillas(_p: {
  token: string;
  empleadoId: number;
  tipo: string;
  fechaInicio: string;
  fechaFin: string;
}): Promise<RegistroVacaciones> {
  return { registrada: false, mensaje: "Planillas aún no ofrece una API de vacaciones: la solicitud queda aprobada solo en la aplicación" };
}
