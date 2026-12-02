import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../../utils/verifyAccessTokenByApi";
import { callDynamicPrisma } from "../../../../../utils/callDynamicPrisma";
import { prisma } from "../../../../../utils/prismaClient";

import { sendNotificationByEmployee, sendNotificationByRole } from "../../../../../utils/sendNotification";
import { uploadDynamicFiles } from "../../../../../utils/callDynamicFilesApi";
import { reportError } from "../../../../../utils/reportError";
import { aPared } from "../../../../../utils/zonaHoraria";
import { empleadoPorId } from "../../../../../utils/proveedorDatos/personas";

export const runtime = "nodejs";

type VisualizationFileInput = {
    type: string; // image | audio | video | document
    extension: string;
    original_name?: string;
    file_base64: string;
};

function safeParseJson<T>(value: any, fallback: T): T {
    try {
        if (typeof value === "string") {
            const trimmed = value.trim();
            if (trimmed.length === 0) return fallback;
            return JSON.parse(trimmed) as T;
        }
        if (value === null || value === undefined) return fallback;
        return value as T;
    } catch {
        return fallback;
    }
}

export async function POST(
    req: NextRequest,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const { valid, expired, payload, message } = await verifyAccessTokenByApi(req);
        if (!valid) { return NextResponse.json({ status: false, expired: expired, message: message }, { status: expired ? 401 : 403 }); }

        const resolvedParams = await context.params;
        const id = parseInt(resolvedParams.id);

        if (!id) {
            await reportError(req, "api/job-manuals/[id]/sign", "POST", 400, "Manual no especificado");
            return NextResponse.json(
                { status: false, message: "Manual no especificado" },
                { status: 400 }
            );
        }

        const manual = await callDynamicPrisma({
            req,
            data: {
                action: "GET",
                table: "e_manual_puesto",
                operation: "findUnique",
                where: { id },
            },
        });
        if (!manual) {
            await reportError(req, "api/job-manuals/[id]/sign", "POST", 404, "Manual no encontrado");
            return NextResponse.json(
                { status: false, message: "Manual no encontrado" },
                { status: 404 }
            );
        }
        const manualObj = manual as any;
        if (manualObj.isActive === false) {
            await reportError(req, "api/job-manuals/[id]/sign", "POST", 404, "El manual no está disponible");
            return NextResponse.json(
                { status: false, message: "El manual no está disponible" },
                { status: 404 }
            );
        }

        const { firma_empleado, marca_id, quiz_answear, files, firma_empleado_manual, version: bodyVersion } = await req.json();
        if (!firma_empleado || !marca_id) {
            await reportError(req, "api/job-manuals/[id]/sign", "POST", 400, "Firma del empleado requerida");
            return NextResponse.json(
                { status: false, message: "Firma del empleado requerida" },
                { status: 400 }
            );
        }

        // Parse de archivos similar a /api/job-manuals (estricto: si viene inválido, devolver error)
        let filesParsed: VisualizationFileInput[] = [];
        if (files) {
            try {
                if (typeof files === "string") {
                    filesParsed = JSON.parse(files) as VisualizationFileInput[];
                } else if (Array.isArray(files)) {
                    filesParsed = files as VisualizationFileInput[];
                } else {
                    filesParsed = [];
                }
            } catch (err) {
                console.error("Error parsing files JSON (sign):", err);
                await reportError(req, "api/job-manuals/[id]/sign", "POST", 400, "Formato de archivos inválido");
                return NextResponse.json(
                    { status: false, message: "Formato de archivos inválido" },
                    { status: 400 }
                );
            }
        }

        const marca = await prisma.c_marca_dia.findUnique({
            where: { id: marca_id },
        });
        if (!marca) {
            await reportError(req, "api/job-manuals/[id]/sign", "POST", 404, "Marca no encontrada");
            return NextResponse.json(
                { status: false, message: "Marca no encontrada" },
                { status: 404 }
            );
        }

        const marcaObj = marca as any;
        const empleadoId = marcaObj.empleadoFijo_id;
        if (!empleadoId) {
            await reportError(req, "api/job-manuals/[id]/sign", "POST", 404, "Empleado no encontrado");
            return NextResponse.json(
                { status: false, message: "Empleado no encontrado" },
                { status: 404 }
            );
        }

        const empleado = await prisma.c_empleado.findUnique({
            where: { id: empleadoId },
        });

        if (!empleado) {
            await reportError(req, "api/job-manuals/[id]/sign", "POST", 404, "Empleado no encontrado");
            return NextResponse.json(
                { status: false, message: "Empleado no encontrado" },
                { status: 404 }
            );
        }

        const empleadoObj = empleado as any;
        const puesto = await prisma.e_estructura_puesto.findUnique({
            // Los documentos que publica Guardify no tienen puesto propio (puesto_id 0): se usa el de la marca de quien firma.
            where: { id: Number(manualObj.puesto_id) > 0 ? manualObj.puesto_id : marcaObj.puesto_id ?? 0 },
        });
        if (!puesto) {
            await reportError(req, "api/job-manuals/[id]/sign", "POST", 404, "Puesto no encontrado");
            return NextResponse.json(
                { status: false, message: "Puesto no encontrado" },
                { status: 404 }
            );
        }

        const puestoObj = puesto as any;
        const corpo = await prisma.e_estructura_sucursal.findUnique({
            where: { id: marcaObj.corpo_id },
        });
        if (!corpo) {
            await reportError(req, "api/job-manuals/[id]/sign", "POST", 404, "Sucursal no encontrada");
            return NextResponse.json(
                { status: false, message: "Sucursal no encontrada" },
                { status: 404 }
            );
        }

        const corpoObj = corpo as any;
        // Versión que se firma (issue #155): la que la app mostraba. Una firma hecha sin conexión sobre una versión anterior se guarda como firma de
        // ESA versión (no de la vigente): el empleado deberá firmar la nueva. Sin versión (app anterior) o inválida, la vigente.
        const versionVigente = Number(manualObj.version ?? 1);
        let versionFirmada = Number(bodyVersion);
        if (!Number.isInteger(versionFirmada) || versionFirmada < 1 || versionFirmada > versionVigente) versionFirmada = versionVigente;
        let selloVersion: string | null = manualObj.sello ?? null;
        if (versionFirmada !== versionVigente) {
            const anterior = await callDynamicPrisma({
                req,
                data: { action: "GET", table: "e_manual_puesto_version", operation: "findFirst", where: { manual_puesto_id: id, version: versionFirmada } },
            });
            selloVersion = (anterior as any)?.sello ?? null;
        }

        // Upsert: reutiliza la visualización existente del mismo empleado para el mismo manual y la misma versión
        // en lugar de borrarla y recrearla (evita perder firma_empleado_manual, archivos u otros
        // datos guardados por una llamada anterior, p. ej. la visualización automática al abrir el manual).
        const existing = await callDynamicPrisma({
            req,
            data: {
                action: "GET",
                table: "e_empleado_visualizacion_manual_puesto",
                operation: "findFirst",
                where: {
                    empleado_id: empleadoId,
                    manual_puesto_id: id,
                    version: versionFirmada,
                }
            },
        });

        const created_at = aPared(
            new Date()) as Date;

        const quizAnswearToStore =
            typeof quiz_answear === "string" && quiz_answear.trim().length > 0
                ? quiz_answear.trim()
                : null;

        let createdVisObj: any;
        if (existing) {
            const existingObj = existing as any;
            const updated = await callDynamicPrisma({
                req,
                data: {
                    action: "UPDATE",
                    table: "e_empleado_visualizacion_manual_puesto",
                    operation: "update",
                    where: { id: existingObj.id },
                    data: {
                        nombre_empleado: `${empleadoObj.nombre} ${empleadoObj.primer_apellido} ${empleadoObj.segundo_apellido}`,
                        firma_empleado,
                        // Solo se pisa el quiz si esta llamada trae uno; si no, se conserva el existente
                        // (permite crear la visualización automática y completar el quiz después, sin perder datos).
                        ...(quizAnswearToStore !== null ? { quiz_answear: quizAnswearToStore, approved: null } : {}),
                        // La firma manual es de una sola vez: no se pisa si ya existía una registrada.
                        ...(firma_empleado_manual !== undefined && !existingObj.firma_empleado_manual ? { firma_empleado_manual } : {}),
                        updated_at: created_at.toISOString(),
                    },
                },
            });
            createdVisObj = updated as any;
        } else {
            const createdVis = await callDynamicPrisma({
                req,
                data: {
                    action: "POST",
                    table: "e_empleado_visualizacion_manual_puesto",
                    operation: "create",
                    data: {
                        empleado_id: empleadoId,
                        manual_puesto_id: id,
                        version: versionFirmada,
                        sello_version: selloVersion,
                        nombre_empleado: `${empleadoObj.nombre} ${empleadoObj.primer_apellido} ${empleadoObj.segundo_apellido}`,
                        firma_empleado,
                        quiz_answear: quizAnswearToStore,
                        approved: null,
                        firma_empleado_manual: firma_empleado_manual ?? null,
                        created_at: created_at.toISOString(),
                        updated_at: created_at.toISOString()
                    }
                }
            });
            createdVisObj = createdVis as any;
        }

        // Guardar archivos adjuntos (opcional), delegando a /api/dynamic-prisma/files
        if (filesParsed.length > 0) {
            const uploadResp = await uploadDynamicFiles({
                req,
                folderPath: `job-manuals/${id}/visualizaciones/${createdVisObj.id}`,
                files: filesParsed.map((f) => ({
                    type: f.type,
                    extension: f.extension,
                    original_name: f.original_name,
                    file_base64: f.file_base64,
                })),
            });

            const uploadedFiles = Array.isArray(uploadResp?.files) ? uploadResp.files : [];
            for (const uploaded of uploadedFiles) {
                await callDynamicPrisma({
                    req,
                    data: {
                        action: "POST",
                        table: "e_empleado_visualizacion_archivos",
                        operation: "create",
                        data: {
                            name: uploaded.name,
                            original_name: uploaded.original_name || uploaded.name,
                            type: String(uploaded.type),
                            extension: uploaded.extension,
                            visualizacion_id: createdVisObj.id,
                        }
                    }
                });
            }
        }

        const fecha_string = created_at.toISOString().split("T")[0];
        const hora_string = created_at.toISOString().split("T")[1].split(".")[0];
        const description = `El empleado ${empleadoObj.nombre} ${empleadoObj.primer_apellido} ${empleadoObj.segundo_apellido} ha visualizado el manual ${manualObj.title} desde el puesto ${puestoObj.nombre} en la sucursal ${corpoObj.nombre} el día ${fecha_string} a las ${hora_string}`;
        // Notificaciones NO deben bloquear la firma (si fallan, solo registrar warning)
        try {
            await sendNotificationByRole(req, marcaObj.corpo_id, [marcaObj.plaza_id], "Firma de manual", description, ["ADMINISTRATIVO", "SUPERVISOR"]);
        } catch (err) {
            console.warn("Fallo enviando notificación por rol (no bloquea la firma):", err);
        }

        // `created_by` de un documento publicado desde Guardify es un correo, no un id de empleado: no hay a quién notificar.
        const creatorId = parseInt(manualObj.created_by);
        const creator = Number.isFinite(creatorId) && creatorId > 0 && String(creatorId) === String(manualObj.created_by).trim()
            ? await empleadoPorId(creatorId)
            : null;

        if (creator) {
            const creatorObj = creator as any;
            const description = `El empleado ${creatorObj.nombre} ${creatorObj.primer_apellido} ${creatorObj.segundo_apellido} ha visualizado el manual ${manualObj.title} desde el puesto ${puestoObj.nombre} en la sucursal ${corpoObj.nombre} el día ${fecha_string} a las ${hora_string}`;
            try {
                await sendNotificationByEmployee(req, marcaObj.corpo_id, [creatorObj.id], "Firma de manual", description, [creatorObj.id]);
            } catch (err) {
                console.warn("Fallo enviando notificación al creador (no bloquea la firma):", err);
            }
        }

        return NextResponse.json(
            {
                status: true,
                message: "Manual firmado correctamente",
                id: createdVisObj.id,
                visualizacion_id: createdVisObj.id,
            },
            { status: 200 }
        );
    } catch (error: unknown) {
        const errorMessage =
            error instanceof Error ? error.message : "Error desconocido";
        console.error(
            "Error in POST /api/job-manuals/[id]/sign:",
            errorMessage
        );
        await reportError(req, "api/job-manuals/[id]/sign", "POST", 500, errorMessage);
        return NextResponse.json(
            { status: false, message: errorMessage },
            { status: 500 }
        );
    }
}


