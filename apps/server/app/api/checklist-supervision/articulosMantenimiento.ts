/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest } from "next/server";
import { pncDeInventarioDesdeRuta } from "../../../utils/pnc/pncAutomaticoDeps";
import { textoRegistro } from "../../../utils/pnc/inventario";
import { prisma } from "../../../utils/prismaClient";

/**
 * #231: inventario en mal estado o con faltante en un checklist → PNC automático (uno por registro y regla). Nunca hace fallar el checklist.
 * El equipo del puesto NO se cambia aquí: la app lo envía a /api/articulo-mantenimiento/sincronizar.
 */
export async function pncDeChecklist(opts: {
  req: NextRequest;
  articulos_puesto: any;
  puesto_id: number;
  empleadoId: number;
  fechaNotificacion: Date;
  registroId: number;
}): Promise<void> {
  const { req, articulos_puesto, puesto_id, empleadoId, fechaNotificacion, registroId } = opts;
  if (!registroId || !puesto_id || !articulos_puesto) return;
  const empleado = await prisma.c_empleado.findUnique({ where: { id: empleadoId || 0 } });
  await pncDeInventarioDesdeRuta(req, {
    registro: { tabla: "c_checklist_supervision", id: registroId, texto: textoRegistro("Checklist de supervisión", registroId, fechaNotificacion) },
    puestoId: puesto_id,
    personaOrigino: empleado ? `${empleado.nombre} ${empleado.primer_apellido} ${empleado.segundo_apellido}` : "Desconocido",
    articulos: articulos_puesto,
  });
}
