/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../utils/verifyAccessTokenByApi";
import { callDynamicPrisma } from "../../../../utils/callDynamicPrisma";
import { reportError } from "../../../../utils/reportError";
import { auditCreateFields, auditUpdateFields } from "../../../../utils/auditFields";
import { resolveMarcaModeloSerieFromArticuloEstructura } from "../../../../utils/createReporteArticuloMantenimiento";
import { uploadArticuloMantenimientoFiles } from "../../../../utils/uploadArticuloMantenimientoFiles";
import { sincronizarPncDeMantenimiento } from "../../../../utils/pnc/sincronizarMantenimiento";
import { sendNotificationByRole } from "../../../../utils/sendNotification";
import { empleadoPorId } from "../../../../utils/proveedorDatos/personas";
import { puestoPorId } from "../../../../utils/proveedorDatos/estructura";
import {
  aplicarCambiosArticulos,
  type CambioArticulo,
  type DepsCambios,
  type ResultadoCambio,
} from "../../../../utils/equipoPuesto/aplicarCambiosArticulos";

/**
 * Cambios a los artículos de uno o varios puestos, en una sola llamada: `{ cambios: CambioArticulo[] }`.
 * Devuelve por cada cambio qué pasó y el registro de mantenimiento vigente (con su id).
 */
export async function POST(req: NextRequest) {
  try {
    const { valid, expired, message, payload } = await verifyAccessTokenByApi(req);
    if (!valid) {
      return NextResponse.json({ status: false, expired, message }, { status: expired ? 401 : 403 });
    }

    const body = await req.json();
    const cambios: CambioArticulo[] = Array.isArray(body?.cambios) ? body.cambios : [];
    if (cambios.length === 0) {
      return NextResponse.json({ status: false, message: "No se recibieron cambios" }, { status: 400 });
    }

    const deps: DepsCambios = {
      ultimo: (plan, articuloId) =>
        callDynamicPrisma({
          req,
          data: {
            action: "GET",
            table: "c_articulo_mantenimiento",
            operation: "findFirst",
            where: plan ? { articulo_plan_id: articuloId } : { articulo_asignado_id: articuloId },
            orderBy: [{ updated_at: "desc" }, { id: "desc" }],
          },
        }) as Promise<any>,
      crear: (data) =>
        callDynamicPrisma({
          req,
          data: {
            action: "POST",
            table: "c_articulo_mantenimiento",
            operation: "create",
            data: { ...data, ...auditCreateFields(payload, ["created_by"]), ...auditUpdateFields(payload, ["updated_by"]) },
          },
        }) as Promise<any>,
      actualizar: async (id, data) => {
        await callDynamicPrisma({
          req,
          data: {
            action: "UPDATE",
            table: "c_articulo_mantenimiento",
            operation: "update",
            where: { id },
            data: { ...data, ...auditUpdateFields(payload, ["updated_by"]) },
            returning: false,
          },
        });
        // Un mantenimiento que se resuelve actualiza el PNC que lo originó.
        if (data.fecha_solucion) {
          await sincronizarPncDeMantenimiento(req, id, { fecha_solucion: data.fecha_solucion as string });
        }
      },
      registro: (id) =>
        callDynamicPrisma({
          req,
          data: {
            action: "GET",
            table: "c_articulo_mantenimiento",
            operation: "findUnique",
            where: { id },
            include: { c_archivos_adjuntos_articulo_mantenimiento: true },
          },
        }) as Promise<any>,
      subirArchivos: async (id, archivos) => {
        await uploadArticuloMantenimientoFiles(req, id, archivos);
      },
      identidad: (c) =>
        resolveMarcaModeloSerieFromArticuloEstructura(
          req,
          { id: c.articulo_id, tipo: c.tipo, marca: c.marca, modelo: c.modelo, serie: c.serie },
          { puestoId: c.puesto_id, sucursalId: c.sucursal_id },
        ),
    };

    const resultados = await aplicarCambiosArticulos(cambios, deps);

    const fallidos = resultados.filter((r) => r.resultado === "error");
    if (fallidos.length > 0) {
      await reportError(
        req,
        "api/articulo-mantenimiento/sincronizar",
        "POST",
        500,
        `${fallidos.length} de ${resultados.length} cambios sin aplicar: ${fallidos[0].mensaje}`,
      );
    }

    await avisarArticulosEnMalEstado(req, Number(payload?.id) || 0, cambios, resultados);

    return NextResponse.json({ status: true, message: "Artículos del puesto sincronizados", data: resultados }, { status: 200 });
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Error desconocido";
    console.error("Error in POST /api/articulo-mantenimiento/sincronizar:", errorMessage);
    await reportError(req, "api/articulo-mantenimiento/sincronizar", "POST", 500, errorMessage);
    return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
  }
}

/** Un aviso por puesto con los artículos que dejaron de estar en buen estado. Nunca hace fallar la sincronización. */
async function avisarArticulosEnMalEstado(req: NextRequest, usuarioId: number, cambios: CambioArticulo[], resultados: ResultadoCambio[]) {
  try {
    const porPuesto = new Map<number, string[]>();
    const sucursales = new Map<number, number>();
    for (const r of resultados) {
      if (!r.alerta) continue;
      const c = cambios.find((x) => String(x.uid) === r.uid);
      if (!c) continue;
      const origen = c.origen ? ` [${c.origen}]` : "";
      const linea = `- ${c.cantidad_real ?? 0} de ${c.cantidad_requerida ?? 0} unidades de "${c.nombre ?? "Artículo"}" (Estado: ${c.estado})${origen}`;
      porPuesto.set(r.puesto_id, [...(porPuesto.get(r.puesto_id) ?? []), linea]);
      sucursales.set(r.puesto_id, Number(c.sucursal_id ?? 0));
    }
    if (porPuesto.size === 0) return;
    const empleado = await empleadoPorId(usuarioId);
    const quien = empleado ? `${empleado.nombre} ${empleado.primer_apellido} ${empleado.segundo_apellido}` : "Desconocido";
    for (const [puestoId, lineas] of porPuesto) {
      const puesto = await puestoPorId(puestoId);
      const sucursalId = sucursales.get(puestoId) || Number(puesto?.sucursal_id ?? 0);
      const nombre = puesto ? `${puesto.nombre} (${puesto.codigo})` : String(puestoId);
      await sendNotificationByRole(
        req,
        sucursalId,
        usuarioId ? [usuarioId] : [],
        "Artículos del puesto en mal estado",
        `El usuario ${quien} registró artículos con detalles en el puesto ${nombre}:\n${lineas.join("\n")}`,
        ["ADMINISTRATIVO", "SUPERVISOR"],
      );
    }
  } catch (e) {
    console.error("No se pudo avisar de artículos en mal estado:", e);
  }
}
