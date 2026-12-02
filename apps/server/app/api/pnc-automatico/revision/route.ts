import { NextRequest, NextResponse } from "next/server";
import { markInternalRequest } from "../../../../utils/internalRequests";
import { revisarPncProgramadosDesdeRuta } from "../../../../utils/pnc/pncAutomaticoDeps";
import { crearEjecutorSegundoPlano } from "../../../../utils/pnc/ejecutorSegundoPlano";
import { verifyPncRevisionKey } from "../../../../utils/pnc/revisionAuth";

export const dynamic = "force-dynamic";

type Revision = Awaited<ReturnType<typeof revisarPncProgramadosDesdeRuta>>;

/** Una revisión a la vez en este proceso; su estado se consulta con GET. */
const ejecutor = crearEjecutorSegundoPlano<Revision & { status: boolean }>();

const todoBien = (r: Revision) => r.salidaAnticipada.errores === 0 && r.puestosNoCubiertos.errores === 0 && r.supervisionFueraFrecuencia.errores === 0;

/**
 * Revisión programada del PNC automático: registra el PNC «Salida anticipada sin relevo» de las salidas anticipadas recientes en las que, pasada la
 * ventana de espera, nadie relevó (#233), el de «Puesto no cubierto» de los turnos que nadie cubrió (#234) y el de «Supervisión fuera de frecuencia» (#237, apagado por defecto). La llama un proceso programado cada pocos minutos con la llave `PNC_REVISION_KEY` (`Authorization: Bearer <llave>` o
 * `x-pnc-key`); sin la variable la ruta responde 503. Repetirla no duplica nada. Ver `docs/guardify-reports-api.md`.
 *
 * La revisión puede tardar más de los 5 minutos que el proxy de Railway deja a una petición (el cron recibía 502 y el log, 499). Por eso, por defecto, la ruta
 * arranca la revisión en segundo plano y responde 202 enseguida; el resultado se consulta con `GET`. Una sola corrida a la vez: si ya hay una, responde 202 con
 * `en_curso: true` y no arranca otra. Con `?esperar=1` espera el resultado (para pruebas manuales: debe terminar antes del límite del proxy), y responde 409 si ya hay una corriendo.
 */
export async function POST(req: NextRequest) {
    const auth = verifyPncRevisionKey(req.headers);
    if (!auth.ok) return NextResponse.json({ status: false, error: auth.error, message: auth.message }, { status: auth.status });
    // La llave ya autenticó la petición: sus llamadas a la API dinámica y los avisos van con el token móvil del servidor (como la API de acciones de Guardify).
    markInternalRequest(req);

    const inicio = ejecutor.iniciar(async () => {
        const t0 = Date.now();
        const r = await revisarPncProgramadosDesdeRuta(req);
        console.log(`[pnc-automatico] revisión terminada en ${Math.round((Date.now() - t0) / 1000)} s`);
        return { status: todoBien(r), ...r };
    });

    const esperar = new URL(req.url).searchParams.get("esperar") === "1";
    if (!esperar) {
        return NextResponse.json(
            inicio.iniciada
                ? { status: true, iniciada: true, en_curso: true, mensaje: "Revisión iniciada en segundo plano. Consulte el resultado con GET en esta misma ruta." }
                : { status: true, iniciada: false, en_curso: true, mensaje: "Ya hay una revisión en curso; no se inició otra." },
            { status: 202 },
        );
    }
    if (!inicio.iniciada) return NextResponse.json({ status: false, iniciada: false, en_curso: true, message: "Ya hay una revisión en curso." }, { status: 409 });
    const fin = await ejecutor.esperar();
    if (fin.error) return NextResponse.json({ status: false, error: "revision_failed", message: fin.error }, { status: 500 });
    return NextResponse.json(fin.resultado, { status: 200 });
}

/** Estado de la última revisión (o de la que está corriendo): cuándo empezó, cuánto tardó y su resultado o error. Misma llave que el POST. */
export async function GET(req: NextRequest) {
    const auth = verifyPncRevisionKey(req.headers);
    if (!auth.ok) return NextResponse.json({ status: false, error: auth.error, message: auth.message }, { status: auth.status });
    return NextResponse.json({ status: true, ...ejecutor.estado() }, { status: 200 });
}
