import { NextRequest, NextResponse } from "next/server";
import { markInternalRequest } from "../../../../utils/internalRequests";
import { revisarPncProgramadosDesdeRuta } from "../../../../utils/pnc/pncAutomaticoDeps";
import { verifyPncRevisionKey } from "../../../../utils/pnc/revisionAuth";

export const dynamic = "force-dynamic";

/**
 * Revisión programada del PNC automático: registra el PNC «Salida anticipada sin relevo» de las salidas anticipadas recientes en las que, pasada la
 * ventana de espera, nadie relevó (#233), el de «Puesto no cubierto» de los turnos que nadie cubrió (#234) y el de «Supervisión fuera de frecuencia» (#237, apagado por defecto). La llama un proceso programado cada pocos minutos con la llave `PNC_REVISION_KEY` (`Authorization: Bearer <llave>` o
 * `x-pnc-key`); sin la variable la ruta responde 503. Repetirla no duplica nada. Ver `docs/guardify-reports-api.md`.
 */
export async function POST(req: NextRequest) {
    const auth = verifyPncRevisionKey(req.headers);
    if (!auth.ok) return NextResponse.json({ status: false, error: auth.error, message: auth.message }, { status: auth.status });
    // La llave ya autenticó la petición: sus llamadas a la API dinámica y los avisos van con el token móvil del servidor (como la API de acciones de Guardify).
    markInternalRequest(req);
    const { salidaAnticipada, puestosNoCubiertos, supervisionFueraFrecuencia } = await revisarPncProgramadosDesdeRuta(req);
    return NextResponse.json({ status: salidaAnticipada.errores === 0 && puestosNoCubiertos.errores === 0 && supervisionFueraFrecuencia.errores === 0, salidaAnticipada, puestosNoCubiertos, supervisionFueraFrecuencia }, { status: 200 });
}
