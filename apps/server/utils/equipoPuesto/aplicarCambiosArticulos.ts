/**
 * Aplica en lote los cambios a los artículos de los puestos (datos y archivos) sobre `c_articulo_mantenimiento`.
 * Es el ÚNICO camino por el que Actividades, Checklist y Entrega de puestos cambian el equipo del puesto:
 * sus endpoints solo guardan en su propio registro. Las reglas están en `reglaEquipoPuesto.ts`.
 *
 * Los cambios se aplican del más viejo al más nuevo; uno anterior al último mantenimiento del artículo se descarta.
 * Reenviar el mismo lote no duplica registros ni archivos.
 * Sin dependencias de base de datos (llegan en `deps`): se prueba en Node.
 */
import { claveArticulo, conCandadoArticulos, decidirCambioArticulo, normalizarHoraAccion } from "./reglaEquipoPuesto";

export type ArchivoCambio = { type: string; extension: string; original_name?: string; file_base64: string };

export type CambioArticulo = {
  /** Identificador que pone la app para saber qué cambio se resolvió. */
  uid: string;
  puesto_id: number;
  sucursal_id?: number;
  /** id del artículo en la estructura (plan o entrega, según `tipo`). */
  articulo_id: number;
  tipo: string;
  nombre?: string;
  /** Módulo que hizo el cambio, para el aviso. */
  origen?: string;
  estado: string;
  cantidad_requerida?: number;
  cantidad_real?: number;
  observaciones?: string;
  marca?: string;
  modelo?: string;
  serie?: string;
  hora_accion: string | number;
  mantenimiento_files?: ArchivoCambio[];
};

export type ResultadoCambio = {
  uid: string;
  puesto_id: number;
  articulo_id: number;
  tipo: "plan" | "asignado";
  /** `error` = no se pudo aplicar; la app lo conserva y lo reintenta. */
  resultado: "creado" | "actualizado" | "descartado" | "error";
  mantenimiento_id: number | null;
  mantenimiento: any | null;
  /** El artículo quedó en mal estado cuando antes no lo estaba: hay que avisar. */
  alerta: boolean;
  mensaje?: string;
};

export type DepsCambios = {
  ultimo(plan: boolean, articuloId: number): Promise<any | null>;
  crear(data: Record<string, unknown>): Promise<{ id?: number } | null>;
  actualizar(id: number, data: Record<string, unknown>): Promise<void>;
  /** Mantenimiento con sus archivos adjuntos. */
  registro(id: number): Promise<any | null>;
  subirArchivos(id: number, archivos: ArchivoCambio[]): Promise<void>;
  identidad(cambio: CambioArticulo): Promise<{ marca: string | null; modelo: string | null; serie: string | null }>;
  ahora?: () => Date;
};

export function esPlan(tipo: unknown): boolean {
  return claveArticulo(tipo, 0).startsWith("plan:");
}

function cantidadNecesaria(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
}

/** Solo lo que viene con contenido: un dato vacío no borra la marca, el modelo o la serie ya registrados. */
function identidadEnviada(c: CambioArticulo): Record<string, string> {
  const out: Record<string, string> = {};
  const poner = (campo: string, v: unknown) => {
    const s = String(v ?? "").trim();
    if (s) out[campo] = s;
  };
  poner("marca", c.marca);
  poner("modelo", c.modelo);
  poner("serie_placa", c.serie);
  return out;
}

async function aplicarUno(c: CambioArticulo, deps: DepsCambios): Promise<ResultadoCambio> {
  const plan = esPlan(c.tipo);
  const base: ResultadoCambio = {
    uid: String(c.uid ?? ""),
    puesto_id: Number(c.puesto_id),
    articulo_id: Number(c.articulo_id),
    tipo: plan ? "plan" : "asignado",
    resultado: "descartado",
    mantenimiento_id: null,
    mantenimiento: null,
    alerta: false,
  };
  const hora = normalizarHoraAccion(c.hora_accion, deps.ahora?.() ?? new Date());
  if (!hora.ok) return { ...base, mensaje: `Hora de acción ${hora.motivo}` };
  if (!(base.articulo_id > 0)) return { ...base, mensaje: "Artículo sin identificar" };

  const ultimo = await deps.ultimo(plan, base.articulo_id);
  const estado = String(c.estado ?? "").trim() || "Bueno";
  const decision = decidirCambioArticulo(ultimo, estado, hora.pared);
  if (decision.accion === "descartar") {
    // Se devuelve el último registro para que el teléfono muestre lo vigente.
    const vigente = await deps.registro(Number(ultimo.id));
    return { ...base, mantenimiento_id: Number(ultimo.id), mantenimiento: vigente, mensaje: "Anterior al último mantenimiento" };
  }

  const necesaria = cantidadNecesaria(c.cantidad_requerida);
  const real = Math.max(0, Number(c.cantidad_real) || 0);
  const observaciones = String(c.observaciones ?? "");
  const horaIso = hora.pared.toISOString();

  let id: number;
  if (decision.accion === "crear") {
    const identidad = await deps.identidad(c);
    const creado = await deps.crear({
      articulo_plan_id: plan ? base.articulo_id : null,
      articulo_asignado_id: plan ? null : base.articulo_id,
      estado,
      cantidad_necesaria: necesaria,
      cantidad_real: real,
      observaciones,
      marca: identidad.marca,
      modelo: identidad.modelo,
      serie_placa: identidad.serie,
      created_at: horaIso,
      updated_at: horaIso,
    });
    id = Number(creado?.id ?? 0);
    if (!(id > 0)) throw new Error("No se obtuvo el id del mantenimiento creado");
    base.resultado = "creado";
    base.alerta = estado !== "Bueno";
  } else {
    id = decision.id;
    const data: Record<string, unknown> = {
      estado,
      cantidad_necesaria: necesaria,
      cantidad_real: decision.accion === "completar" ? necesaria : real,
      observaciones,
      ...identidadEnviada(c),
      updated_at: horaIso,
    };
    if (decision.accion === "completar") data.fecha_solucion = horaIso;
    else if (decision.accion === "actualizar" && decision.reabre) data.fecha_solucion = null;
    await deps.actualizar(id, data);
    base.resultado = "actualizado";
  }

  const archivos = Array.isArray(c.mantenimiento_files) ? c.mantenimiento_files.filter((f) => f?.file_base64) : [];
  if (archivos.length > 0) {
    // Un reenvío del mismo cambio (misma hora que el registro) no vuelve a subir lo que ya está.
    let faltan = archivos;
    if (ultimo?.id && Number(ultimo.id) === id && new Date(ultimo.updated_at).getTime() === hora.pared.getTime()) {
      const actual = await deps.registro(id);
      const subidos = new Set(
        (actual?.c_archivos_adjuntos_articulo_mantenimiento ?? []).map((a: any) => String(a?.original_name ?? "")),
      );
      faltan = archivos.filter((f) => !f.original_name || !subidos.has(f.original_name));
    }
    if (faltan.length > 0) {
      try {
        await deps.subirArchivos(id, faltan);
      } catch (e) {
        // El registro ya quedó: se conserva el aviso y la app reintenta para subir los archivos.
        return { ...base, resultado: "error", mantenimiento_id: id, mensaje: e instanceof Error ? e.message : "No se subieron los archivos" };
      }
    }
  }

  return { ...base, mantenimiento_id: id, mantenimiento: await deps.registro(id) };
}

export async function aplicarCambiosArticulos(cambios: CambioArticulo[], deps: DepsCambios): Promise<ResultadoCambio[]> {
  const ms = (c: CambioArticulo) => new Date(c.hora_accion).getTime() || 0;
  const ordenados = [...cambios].sort((a, b) => ms(a) - ms(b));
  const fallidos = new Set<string>();
  const salida: ResultadoCambio[] = [];
  for (const c of ordenados) {
    const clave = claveArticulo(c?.tipo, c?.articulo_id);
    const fallo = (mensaje: string): ResultadoCambio => ({
      uid: String(c?.uid ?? ""),
      puesto_id: Number(c?.puesto_id),
      articulo_id: Number(c?.articulo_id),
      tipo: esPlan(c?.tipo) ? "plan" : "asignado",
      resultado: "error",
      mantenimiento_id: null,
      mantenimiento: null,
      alerta: false,
      mensaje,
    });
    // Si falló un cambio anterior del artículo, los siguientes esperan: aplicarlos haría que el anterior se descartara al reintentar.
    if (fallidos.has(clave)) {
      salida.push(fallo("Espera a un cambio anterior del mismo artículo"));
      continue;
    }
    try {
      const hecho = await conCandadoArticulos([clave], () => aplicarUno(c, deps));
      if (hecho.resultado === "error") fallidos.add(clave);
      salida.push(hecho);
    } catch (e) {
      fallidos.add(clave);
      salida.push(fallo(e instanceof Error ? e.message : "Error desconocido"));
    }
  }
  return salida;
}
