import { NextRequest, NextResponse } from "next/server";
import { markInternalRequest } from "../../../../utils/internalRequests";
import { pncAutomaticoDeps } from "../../../../utils/pnc/pncAutomaticoDeps";
import { MAX_RONDAS_POR_ENVIO, pncDeRondas } from "../../../../utils/pnc/rondas";
import { verifyPncRevisionKey } from "../../../../utils/pnc/revisionAuth";

export const dynamic = "force-dynamic";

/**
 * PNC automático «Ronda omitida o incompleta» (#241). Vigicontrol (la app de rondas de Guardify) manda las rondas que NO se cumplieron (omitidas, incompletas
 * o fuera de la frecuencia) y este servidor registra el PNC de cada una con la base de #230. Misma llave que la revisión programada (`x-pnc-key`,
 * `PNC_REVISION_KEY`); sin la variable responde 503. Repetir un envío no duplica nada. Contrato en `docs/guardify-reports-api.md` y en `utils/pnc/rondas.ts`.
 */
export async function POST(req: NextRequest) {
    const auth = verifyPncRevisionKey(req.headers);
    if (!auth.ok) return NextResponse.json({ status: false, error: auth.error, message: auth.message }, { status: auth.status });
    let body: { rondas?: unknown } | null = null;
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ status: false, error: "invalid_body", message: "El cuerpo debe ser un JSON { rondas: [...] }." }, { status: 400 });
    }
    if (!Array.isArray(body?.rondas)) return NextResponse.json({ status: false, error: "invalid_body", message: "Falta la lista `rondas`." }, { status: 400 });
    if (body!.rondas.length > MAX_RONDAS_POR_ENVIO) {
        return NextResponse.json({ status: false, error: "too_many", message: `Máximo ${MAX_RONDAS_POR_ENVIO} rondas por envío.` }, { status: 413 });
    }
    // La llave ya autenticó la petición: las llamadas a la API dinámica y los avisos van con el token móvil del servidor (como la revisión programada).
    markInternalRequest(req);
    const resumen = await pncDeRondas(pncAutomaticoDeps(req), body!.rondas);
    return NextResponse.json({ status: resumen.errores === 0, ...resumen }, { status: 200 });
}
