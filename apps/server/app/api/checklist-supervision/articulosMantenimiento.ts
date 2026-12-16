/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest } from "next/server";
import { pncDeInventarioDesdeRuta } from "../../../utils/pnc/pncAutomaticoDeps";
import { textoRegistro } from "../../../utils/pnc/inventario";
import { callDynamicPrisma } from "../../../utils/callDynamicPrisma";
import { prisma } from "../../../utils/prismaClient";
import { sendNotificationByRole } from "../../../utils/sendNotification";
import { createReport, updateReport, resolveMarcaModeloSerieFromArticuloEstructura } from "../../../utils/createReporteArticuloMantenimiento";
import { uploadArticuloMantenimientoFiles } from "../../../utils/uploadArticuloMantenimientoFiles";
import { puestoPorId, sucursalPorId } from "../../../utils/proveedorDatos/estructura";
import { aPared } from "../../../utils/zonaHoraria";
import { claveArticulo, conCandadoArticulos, decidirCambioArticulo, normalizarHoraAccion } from "../../../utils/equipoPuesto/reglaEquipoPuesto";

export function articuloIncomingTimestamp(articulo: any, fallbackAccion: Date): Date {
  if (articulo?.created_at != null && String(articulo.created_at).trim()) {
    const d = new Date(articulo.created_at);
    if (!isNaN(d.getTime())) return d;
  }
  return fallbackAccion;
}

export function cantidadNecesariaFromArticulo(articulo: any): number {
  const n = Number(articulo?.cantidad_necesaria ?? articulo?.cantidad_requerida ?? 0);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.floor(n));
}

export type ProcessChecklistArticulosOpts = {
  req: NextRequest;
  articulos_puesto: any;
  accionAt: Date;
  corpo_id: number;
  puesto_id: number;
  payload: any;
  /** Para `sendNotificationByRole` (p. ej. `created_by` del checklist). */
  notifySenderIds: number[];
  /** Fecha/hora mostrada en la notificación (texto). */
  fechaNotificacion: Date;
  isUpdate?: boolean;
  /** El checklist (#231): con su id se registra el PNC automático por inventario en mal estado o con faltante. */
  registro?: { id: number };
};

/**
 * Misma lógica que en POST /api/checklist-supervision: crear/actualizar c_articulo_mantenimiento
 * y notificar si un artículo pasa de Bueno a otro estado.
 */
export async function processChecklistSupervisionArticulosMantenimiento(
  opts: ProcessChecklistArticulosOpts
): Promise<void> {
  // Candado por artículo: leer el último mantenimiento, decidir y escribir no puede intercalarse con otra petición del mismo artículo.
  let claves: string[] = [];
  try {
    const lista = typeof opts.articulos_puesto === "string" ? JSON.parse(opts.articulos_puesto) : opts.articulos_puesto;
    if (Array.isArray(lista)) claves = lista.map((a: any) => claveArticulo(a?.tipo, a?.id));
  } catch {
    /* si no se puede leer la lista, el proceso interno la vuelve a intentar y registra el error */
  }
  return conCandadoArticulos(claves, () => processChecklistSupervisionArticulosMantenimientoSinCandado(opts));
}

async function processChecklistSupervisionArticulosMantenimientoSinCandado(
  opts: ProcessChecklistArticulosOpts
): Promise<void> {
  const {
    req,
    articulos_puesto,
    accionAt,
    corpo_id,
    puesto_id,
    payload,
    notifySenderIds,
    fechaNotificacion,
    isUpdate,
    registro,
  } = opts;

  let empNombre = "Desconocido";
  let sucursalNombre = "Desconocida";
  let puestoNombre = "Desconocido";
  if (puesto_id) {
    const puesto = await puestoPorId(puesto_id);
    if (puesto) {
      puestoNombre = puesto.nombre + " (" + puesto.codigo + ")";
    }
  }
  const empleado = await prisma.c_empleado.findUnique({
    where: { id: parseInt(String((payload as any)?.id ?? 0)) || 0 },
  });
  if (empleado) {
    empNombre = empleado.nombre + " " + empleado.primer_apellido + " " + empleado.segundo_apellido;
  }
  const sucursal = await sucursalPorId(corpo_id);
  if (sucursal) {
    sucursalNombre = sucursal.nombre;
  }

  const fechaRegistro = fechaNotificacion.toISOString().split("T")[0];
  const horaRegistro = fechaNotificacion.toISOString().split("T")[1].split(".")[0];

  let articulos_desc = ".";
  let send_notification = false;
  const articulos_reporte: any[] = [];
  const articulos_reporte_update: any[] = [];

  if (!articulos_puesto) return;

  try {
    const articulos_puesto_array =
      typeof articulos_puesto === "string" ? JSON.parse(articulos_puesto) : articulos_puesto;
    if (Array.isArray(articulos_puesto_array) && articulos_puesto_array.length > 0) {
      let init_desc = false;
      const estructuraContext = { puestoId: puesto_id, sucursalId: corpo_id };
      for (const articulo of articulos_puesto_array) {
        const articulo_desc = `- ${articulo.cantidad_real} de ${articulo.cantidad_requerida} unidades de "${articulo.nombre}" (Estado: ${articulo.estado})\n`;

        // La hora de la acción llega como instante real: se pasa a hora de pared para comparar y guardar (mismo criterio que la base).
        const horaAccion = normalizarHoraAccion(articuloIncomingTimestamp(articulo, accionAt));
        if (!horaAccion.ok && horaAccion.motivo === "adelantada") {
          // Hora muy adelantada: el checklist se guarda, pero no se toca el equipo del puesto.
          console.warn(`[equipo-puesto] checklist: hora de acción adelantada (${horaAccion.instante?.toISOString()}); se omite el artículo ${articulo.id}.`);
          continue;
        }
        const incomingTs = horaAccion.ok ? horaAccion.pared : aPared(new Date());
        const cantidadNec = cantidadNecesariaFromArticulo(articulo);
        const serverNow = incomingTs;
        const estado_actual = String(articulo.estado || "").trim();

        const isPlanTipo =
          String(articulo.tipo ?? "").trim().toLowerCase() === "plan" ||
          String(articulo.tipo ?? "").toLowerCase().includes("plan de");
        const whereByTipo = isPlanTipo
          ? { articulo_plan_id: articulo.id }
          : { articulo_asignado_id: articulo.id };

        const last_mantenimiento = await callDynamicPrisma({
          req,
          data: {
            action: "GET",
            table: "c_articulo_mantenimiento",
            operation: "findFirst",
            where: whereByTipo,
            orderBy: { updated_at: "desc" },
          },
        });

        // Más viejo que el último mantenimiento: no crea ni modifica nada de ese artículo.
        if (decidirCambioArticulo(last_mantenimiento, estado_actual, incomingTs).accion === "descartar") {
          continue;
        }

        const mantenimientoFiles = Array.isArray(articulo.mantenimiento_files)
          ? articulo.mantenimiento_files
          : [];

        const pushCreate = async () => {
          const ts = incomingTs;
          const { marca, modelo, serie } = await resolveMarcaModeloSerieFromArticuloEstructura(
            req,
            articulo,
            estructuraContext,
          );
          articulos_reporte.push({
            id: articulo.id,
            nombre: articulo.nombre,
            tipo: articulo.tipo,
            marca,
            modelo,
            serie,
            cantidad_requerida: cantidadNec,
            cantidad_real: Number(articulo.cantidad_real ?? 0),
            estado: estado_actual,
            observaciones: articulo.observaciones ?? "",
            created_at: ts,
            updated_at: ts,
            mantenimiento_files: mantenimientoFiles,
          });
        };

        if (!last_mantenimiento?.id) {
          await pushCreate();
          if (estado_actual !== "Bueno") {
            send_notification = true;
            if (!init_desc) {
              articulos_desc = ". Sin embargo, los artículos registrados presentan los siguientes detalles:\n";
              init_desc = true;
            }
            articulos_desc += articulo_desc;
          }
          continue;
        }

        const last_estado = String(last_mantenimiento.estado || "").trim();

        if (last_estado !== "Bueno" && estado_actual === "Bueno") {
          articulos_reporte_update.push({
            id: last_mantenimiento.id,
            estado: estado_actual,
            cantidad_real: cantidadNec,
            cantidad_necesaria: cantidadNec,
            fecha_solucion: serverNow,
            observaciones: articulo.observaciones ?? "",
            marca: articulo.marca,
            modelo: articulo.modelo ?? null,
            serie_placa: articulo.serie,
            updated_at: serverNow,
            mantenimiento_files: mantenimientoFiles,
          });
        } else if (last_estado !== "Bueno" && estado_actual !== "Bueno") {
          const upd: Record<string, unknown> = {
            id: last_mantenimiento.id,
            estado: estado_actual,
            cantidad_real: Number(articulo.cantidad_real ?? 0),
            cantidad_necesaria: cantidadNec,
            observaciones: articulo.observaciones ?? "",
            marca: articulo.marca,
            modelo: articulo.modelo ?? null,
            serie_placa: articulo.serie,
            updated_at: serverNow,
            mantenimiento_files: mantenimientoFiles,
          };
          if (last_estado !== estado_actual) {
            upd.fecha_solucion = null;
          }
          articulos_reporte_update.push(upd);
        } else if (last_estado === "Bueno" && estado_actual !== "Bueno") {
          send_notification = true;
          if (!init_desc) {
            articulos_desc = ". Sin embargo, los artículos registrados presentan los siguientes detalles:\n";
            init_desc = true;
          }
          articulos_desc += articulo_desc;
          await pushCreate();
        } else {
          articulos_reporte_update.push({
            id: last_mantenimiento.id,
            estado: estado_actual,
            cantidad_real: Number(articulo.cantidad_real ?? 0),
            cantidad_necesaria: cantidadNec,
            observaciones: articulo.observaciones ?? "",
            marca: articulo.marca,
            modelo: articulo.modelo ?? null,
            serie_placa: articulo.serie,
            updated_at: serverNow,
            mantenimiento_files: mantenimientoFiles,
          });
        }
      }
    }
  } catch (error) {
    console.error("Error procesando artículos para notificación y reportes (checklist):", error);
  }

  if (articulos_reporte_update.length > 0) {
    await updateReport(req, articulos_reporte_update);
    for (const upd of articulos_reporte_update) {
      const files = Array.isArray(upd.mantenimiento_files) ? upd.mantenimiento_files : [];
      if (files.length > 0 && upd.id) {
        try {
          await uploadArticuloMantenimientoFiles(req, Number(upd.id), files);
        } catch (e) {
          console.error("Error subiendo archivos de mantenimiento (update checklist):", e);
        }
      }
    }
  }
  if (articulos_reporte.length > 0) {
    const created = await createReport(req, articulos_reporte);
    const reporteByArticuloId = new Map(
      articulos_reporte.map((art) => [Number(art.id), art] as const),
    );
    for (const item of created) {
      const art = reporteByArticuloId.get(item.articuloId);
      const files = Array.isArray(art?.mantenimiento_files) ? art.mantenimiento_files : [];
      if (files.length > 0 && item.mantenimientoId) {
        try {
          await uploadArticuloMantenimientoFiles(req, item.mantenimientoId, files);
        } catch (e) {
          console.error("Error subiendo archivos de mantenimiento (create checklist):", e);
        }
      }
    }
  }

  if (send_notification) {
    const verb = isUpdate ? "ha actualizado" : "ha registrado";
    const title = isUpdate ? "Checklist de supervisión actualizado" : "Checklist de supervisión registrado";
    const description =
      "El empleado " +
      empNombre +
      " " +
      verb +
      " un checklist de supervisión en el puesto " +
      puestoNombre +
      " en la sucursal " +
      sucursalNombre +
      " el día " +
      fechaRegistro +
      " a las " +
      horaRegistro +
      articulos_desc;
    await sendNotificationByRole(req, corpo_id, notifySenderIds, title, description, [
      "ADMINISTRATIVO",
      "SUPERVISOR",
    ]);
  }

  // #231: inventario en mal estado o con faltante → PNC automático (uno por registro y regla). Nunca hace fallar el checklist.
  if (registro?.id && puesto_id) {
    await pncDeInventarioDesdeRuta(req, {
      registro: { tabla: "c_checklist_supervision", id: Number(registro.id), texto: textoRegistro("Checklist de supervisión", Number(registro.id), fechaNotificacion) },
      puestoId: puesto_id,
      personaOrigino: empNombre,
      articulos: articulos_puesto,
    });
  }
}
