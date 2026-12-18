import { NextRequest, NextResponse } from "next/server";
import { markInternalRequest } from "../../../../utils/internalRequests";
import { pncAutomaticoDeps, supervisionDeps } from "../../../../utils/pnc/pncAutomaticoDeps";
import { verifyPncRevisionKey } from "../../../../utils/pnc/revisionAuth";
import { simularSupervisionFueraDeFrecuencia } from "../../../../utils/pnc/supervisionFrecuencia";
import { loadPuestoHierarchy } from "../../../../utils/guardifyReports/scope";
import { prisma } from "../../../../utils/prismaClient";

export const dynamic = "force-dynamic";

/**
 * Simulación de «Supervisión fuera de frecuencia» (#237): qué PNC se registrarían si la regla estuviera encendida, SIN crear nada ni avisar a nadie. Misma llave que la
 * revisión programada (`x-pnc-key`, `PNC_REVISION_KEY`; sin la variable responde 503). Cuerpo opcional: `{ "exceso": true | false, "hoy": "AAAA-MM-DD" }` (por defecto, la
 * configuración y el día de hoy). Ver `docs/guardify-reports-api.md`.
 */
export async function POST(req: NextRequest) {
    const auth = verifyPncRevisionKey(req.headers);
    if (!auth.ok) return NextResponse.json({ status: false, error: auth.error, message: auth.message }, { status: auth.status });
    let body: { exceso?: unknown; hoy?: unknown } = {};
    try {
        body = (await req.json()) ?? {};
    } catch {
        body = {};
    }
    const hoy = typeof body.hoy === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.hoy) ? body.hoy : undefined;
    const exceso = typeof body.exceso === "boolean" ? body.exceso : undefined;
    markInternalRequest(req);
    const deps = supervisionDeps(req);
    const resumen = await simularSupervisionFueraDeFrecuencia(pncAutomaticoDeps(req), deps, { exceso, hoy });
    // Los puestos con su nombre, para leer el resultado sin buscar ids.
    const ids = resumen.detalle.map((d) => d.puestoId);
    const hier = await loadPuestoHierarchy(prisma as any, ids);
    const textos = ids.length ? await deps.textos(ids.map((id) => hier.get(id) ?? { puesto: id })) : null;
    const detalle = resumen.detalle.map((d) => ({ ...d, puesto: textos ? (textos(hier.get(d.puestoId) ?? { puesto: d.puestoId }).puesto ?? null) : null }));
    return NextResponse.json({ status: resumen.errores === 0, ...resumen, detalle }, { status: 200 });
}
