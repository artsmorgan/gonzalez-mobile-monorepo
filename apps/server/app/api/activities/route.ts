import { esCuandoAplica } from "../../../utils/frecuenciaCuandoAplica";
import { tipoFormulario, validarTipoFormulario } from "../../../utils/actividades/tiposFormulario";
import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../utils/verifyAccessTokenByApi";
import { sendNotificationByPlaza, fetchActivePlazaIdsForPuestos } from "../../../utils/sendNotification";
import { callDynamicPrisma } from "../../../utils/callDynamicPrisma";
import { prisma } from "../../../utils/prismaClient";
import { toZonedTime } from "date-fns-tz";
import { reportError } from "../../../utils/reportError";

import { auditCreateFields } from "../../../utils/auditFields";
import { syncActividadHierarchy } from "../../../utils/syncActividadHierarchy";
import { replaceTiposTurno, tipoTurnoRespaldo, tiposTurnoDeLaPeticion } from "../../../utils/actividadTipoTurno";
export async function GET(req: NextRequest) {
    try {
        return NextResponse.json({ status: true, message: "M√©todo GET" }, { status: 200 });
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Error desconocido";
        await reportError(req, "api/activities", "GET", 500, errorMessage);
        return NextResponse.json({ message: errorMessage }, { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    try {
        const { valid, expired, payload, message } = await verifyAccessTokenByApi(req);

        if (!valid) { return NextResponse.json({ status: false, expired: expired, message: message }, { status: expired ? 401 : 403 }); }

        const { marca_id, nombre_actividad, fecha_inicio, fecha_fin, frecuencia, es_revision_equipo, descripcion_actividad, reglas, puestos_plazas, firma_responsable, tipo_turno, tipos_turno, tipo_formulario } = await req.json();

        // Tipos de turno de la actividad (uno o varios: D, M, N). `tipo_turno` (uno solo) lo mandan las apps anteriores.
        const tiposTurno = tiposTurnoDeLaPeticion({ tipos_turno, tipo_turno });

        if (!marca_id || !nombre_actividad || !fecha_inicio || !frecuencia || es_revision_equipo === undefined || !descripcion_actividad || !reglas || !firma_responsable) {
            console.log("marca_id", marca_id);
            console.log("nombre_actividad", nombre_actividad);
            console.log("fecha_inicio", fecha_inicio);
            console.log("fecha_fin", fecha_fin);
            console.log("frecuencia", frecuencia);
            console.log("es_revision_equipo", es_revision_equipo);
            console.log("descripcion_actividad", descripcion_actividad);
            console.log("reglas", reglas);
            console.log("puestos_plazas", puestos_plazas);
            console.log("firma_responsable", firma_responsable);
            console.log("--------------------------------");
            await reportError(req, "api/activities", "POST", 500, "Datos incompletos");
            return NextResponse.json({ status: false, message: "Datos incompletos" }, { status: 500 });
        }

        // #240: actividad de formulario (solo de los formularios ya conectados).
        const formulario = validarTipoFormulario(tipo_formulario);
        if (!formulario.ok) {
            await reportError(req, "api/activities", "POST", 400, formulario.message);
            return NextResponse.json({ status: false, message: formulario.message }, { status: 400 });
        }

        // Los formularios ´cuando aplicaª llevan siempre esa frecuencia (no tienen esperado).
        if (formulario.tipo && tipoFormulario(formulario.tipo)?.grupo === "cuando_aplica" && !esCuandoAplica(frecuencia)) {
            const msg = `La actividad del formulario ´${tipoFormulario(formulario.tipo)!.etiqueta}ª debe tener la frecuencia ´Cuando aplicaª.`;
            await reportError(req, "api/activities", "POST", 400, msg);
            return NextResponse.json({ status: false, message: msg }, { status: 400 });
        }

        const marca = await prisma.c_marca_dia.findUnique({ where: { id: marca_id } });
        if (!marca) {
            await reportError(req, "api/activities", "POST", 404, "Marca no encontrada");
            return NextResponse.json({ status: false, message: "Marca no encontrada" }, { status: 404 });
        }

        const actividad = await callDynamicPrisma({
            req,
            data: {
                action: "POST",
                table: "e_actividades",
                data: {
                    ...auditCreateFields(payload, ["created_at", "created_by"]),
                    nombre_actividad: nombre_actividad,
                    fecha_inicio: new Date(fecha_inicio).toISOString(),
                    fecha_fin: fecha_fin ? new Date(fecha_fin).toISOString() : new Date(fecha_inicio).toISOString(),
                    frecuencia: frecuencia,
                    es_revision_equipo: es_revision_equipo,
                    tipo_formulario: formulario.tipo,
                    descripcion_actividad: descripcion_actividad,
                    firma_responsable: firma_responsable,
                    // Respaldo de un solo valor (el primero); los tipos de turno viven en `c_actividades_tipo_turno`.
                    tipo_turno: tipoTurnoRespaldo(tiposTurno),
                }
            }
        });

        if (actividad) {
            await replaceTiposTurno(req, Number(actividad.id), tiposTurno);

            let plazas_ids: number[] = [];
            const puestos_plazas_parse =
                typeof puestos_plazas === "string"
                    ? (Array.isArray(JSON.parse(puestos_plazas || "[]")) ? JSON.parse(puestos_plazas || "[]") : [])
                    : (Array.isArray(puestos_plazas) ? puestos_plazas : []);
            const uniquePuestoIds = Array.from(
                new Set(
                    puestos_plazas_parse
                        .map((p: any) => Number(p?.puesto_id))
                        .filter((v: number) => Number.isFinite(v) && v > 0)
                )
            );

            // 1) Confirmar puestos existentes en BD (findMany con ids recibidos)
            const existingPuestos = uniquePuestoIds.length > 0
                ? await prisma.e_estructura_puesto.findMany({
                    where: { id: { in: uniquePuestoIds as number[] } },
                    select: { id: true },
                })
                : [];

            const existingPuestosArray = Array.isArray(existingPuestos) ? existingPuestos : [];
            const confirmedPuestoIds = Array.from(
                new Set(
                    existingPuestosArray
                        .map((p: any) => Number(p?.id))
                        .filter((v: number) => Number.isFinite(v) && v > 0)
                )
            );

            // 2) Crear relaci√≥n actividad-puesto en un solo createMany con ids confirmados
            if (confirmedPuestoIds.length > 0) {
                await callDynamicPrisma({
                    req,
                    data: {
                        action: "POST",
                        table: "e_actividades_puesto",
                        operation: "createMany",
                        many: true,
                        data: confirmedPuestoIds.map((puesto_id: number) => ({
                            actividad_id: actividad.id,
                            puesto_id,
                        })),
                    },
                });
                // Jerarqu√≠a propia de la actividad: la de sus puestos (cada nivel solo si todos coinciden).
                await syncActividadHierarchy(req, Number(actividad.id));
            }

            // 3) Plazas activas (misma l√≥gica que main_structure_cache) para notificaciones
            if (confirmedPuestoIds.length > 0) {
                plazas_ids = await fetchActivePlazaIdsForPuestos(req, confirmedPuestoIds);
            }

            const frecuencia_parse = JSON.parse(frecuencia);
            if (plazas_ids.length > 0) {
                await sendNotificationByPlaza(
                    req,
                    marca_id,
                    "Actividad asignada",
                    `Se te ha asignado la actividad ${nombre_actividad}, la cual deber√° realizarse "${frecuencia_parse.title}"`,
                    plazas_ids
                );
            }

            const createdBy = payload?.id ? Number(payload.id) : 0;
            await callDynamicPrisma({
                req,
                data: {
                    action: "POST",
                    table: "c_cambios_apps_modules",
                    operation: "create",
                    data: {
                        nombre_tabla: "e_actividades",
                        registro_id: actividad.id,
                        cambios: JSON.stringify([{
                            prop: "__created__",
                            before: null,
                            after: {
                                id: actividad.id,
                                nombre_actividad,
                                descripcion_actividad,
                                fecha_inicio,
                                fecha_fin: fecha_fin || fecha_inicio,
                                frecuencia,
                                es_revision_equipo,
                                firma_responsable,
                                tipo_turno: tipoTurnoRespaldo(tiposTurno),
                                tipos_turno: tiposTurno,
                                puestos_ids: confirmedPuestoIds,
                            },
                        }]),
                        created_at: toZonedTime(new Date(), "America/Costa_Rica").toISOString(),
                        created_by: createdBy,
                    },
                },
            });
        }

        return NextResponse.json({ status: true, message: "Actividad creada correctamente" }, { status: 200 });
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Error desconocido";
        console.log("errorMessage", errorMessage);
        await reportError(req, "api/activities", "POST", 500, errorMessage);
        return NextResponse.json({ message: errorMessage }, { status: 500 });
    }
}
