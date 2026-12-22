import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../../utils/verifyAccessTokenByApi";

/**
 * Retirado: la revisión de cada artículo se guarda con la actividad (`/api/activities/[id]`) y el equipo del puesto solo cambia por
 * `/api/articulo-mantenimiento/sincronizar`.
 *
 * Responde «aceptado» sin guardar nada para que las versiones anteriores de la app vacíen las acciones `update-equipo` que tienen atascadas:
 * mandaban el id de un mantenimiento en lugar del de la actividad, así que nunca se podían aplicar.
 */
export async function PUT(req: NextRequest) {
    const { valid, expired, message } = await verifyAccessTokenByApi(req);
    if (!valid) { return NextResponse.json({ status: false, expired: expired, message: message }, { status: expired ? 401 : 403 }); }

    return NextResponse.json({ status: true, message: "Revision de equipo actualizada correctamente" }, { status: 200 });
}
