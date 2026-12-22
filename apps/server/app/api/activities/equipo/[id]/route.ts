import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../../utils/verifyAccessTokenByApi";
import { callDynamicPrisma } from "../../../../../utils/callDynamicPrisma";
import { prisma } from "../../../../../utils/prismaClient";
import { uploadDynamicFiles } from "../../../../../utils/callDynamicFilesApi";
import { empleadoPorId } from "../../../../../utils/proveedorDatos/personas";
import { reportError } from "../../../../../utils/reportError"; import { horaDePared } from "../../../../../utils/horaAccion";

export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    try {
        const { valid, expired, message } = await verifyAccessTokenByApi(req);

        if (!valid) { return NextResponse.json({ status: false, expired: expired, message: message }, { status: expired ? 401 : 403 }); }

        const resolvedParams = await context.params;
        const id = parseInt(resolvedParams.id);

        const { e, es_correcto, motivo_incorrecto, file, articulo_id, estado: estadoBody, cantidad_real: cantidadRealBody, hora_accion } = await req.json();

        const empleado = await empleadoPorId(e);
        if (!empleado) {
            await reportError(req, "api/activities/equipo/[id]", "PUT", 404, "Empleado no encontrado");
            return NextResponse.json({ status: false, message: "Empleado no encontrado" }, { status: 404 });
        }

        const actividad_marcada = await callDynamicPrisma({
            req,
            data: { action: "GET", table: "e_actividades_puesto_plaza", operation: "findUnique", where: { id } }
        });
        if (!actividad_marcada) {
            await reportError(req, "api/activities/equipo/[id]", "PUT", 404, "Actividad de revisión no encontrada");
            return NextResponse.json({ status: false, message: "Actividad de revisión no encontrada" }, { status: 404 });
        }

        const actividadPuesto = await callDynamicPrisma({
            req,
            data: { action: "GET", table: "e_actividades_puesto", operation: "findUnique", where: { id: actividad_marcada.actividad_puesto_id } },
        });
        if (!actividadPuesto) {
            await reportError(req, "api/activities/equipo/[id]", "PUT", 404, "Actividad/puesto no encontrada");
            return NextResponse.json({ status: false, message: "Actividad/puesto no encontrada" }, { status: 404 });
        }

        const actividad = await callDynamicPrisma({
            req,
            data: { action: "GET", table: "e_actividades", operation: "findUnique", where: { id: actividadPuesto.actividad_id } },
        });
        if (!actividad) {
            await reportError(req, "api/activities/equipo/[id]", "PUT", 404, "Actividad no encontrada");
            return NextResponse.json({ status: false, message: "Actividad no encontrada" }, { status: 404 });
        }

        let articles: any[] = [];
        try {
            articles = actividad_marcada.articles ? JSON.parse(actividad_marcada.articles) : [];
        } catch {
            articles = [];
        }
        if (!Array.isArray(articles) || articles.length === 0) {
            await reportError(req, "api/activities/equipo/[id]", "PUT", 500, "No hay artículos configurados para esta revisión");
            return NextResponse.json({ status: false, message: "No hay artículos configurados para esta revisión" }, { status: 500 });
        }

        const articuloId = Number(articulo_id || 0);
        const articleIndex = articles.findIndex((a: any) => Number(a?.id) === articuloId);
        if (articleIndex === -1) {
            await reportError(req, "api/activities/equipo/[id]", "PUT", 404, "Artículo no encontrado en la revisión");
            return NextResponse.json({ status: false, message: "Artículo no encontrado en la revisión" }, { status: 404 });
        }

        const selected = { ...articles[articleIndex] };
        selected.marcada = true;
        const estadoFinal = estadoBody === "Bueno" || estadoBody === "Malo" || estadoBody === "No está"
            ? estadoBody
            : (es_correcto ? "Bueno" : (selected.estado === "No está" ? "No está" : "Malo"));
        selected.estado = estadoFinal;
        selected.observaciones = estadoFinal === "Bueno" ? "-" : String(motivo_incorrecto || "").trim();
        if (typeof cantidadRealBody === "number" && cantidadRealBody >= 0) {
            selected.cantidad_real = cantidadRealBody;
        } else if (selected.estado === "No está") {
            selected.cantidad_real = 0;
        }
        if (typeof selected.cantidad_real !== "number") selected.cantidad_real = Number(selected.cantidad_real || 0);

        if (file) {
            const matches = file.match(/^data:(.+);base64,(.+)$/);
            if (!matches) throw new Error("Formato base64 inválido");
            const extension = matches[1].split("/")[1]?.replace("jpeg", "jpg") || "jpg";
            const uploadResp = await uploadDynamicFiles({
                req,
                folderPath: `activities/equipo/${actividad_marcada.id}/${articuloId}`,
                files: [{ type: "image", extension, file_base64: file }],
            });
            const uploaded = Array.isArray(uploadResp?.files) ? uploadResp.files : [];
            const file_name = uploaded[0]?.name || "";
            if (file_name) selected.file_name = file_name;
        }

        articles[articleIndex] = selected;
        const nowIso = horaDePared(hora_accion ? new Date(hora_accion) : null).toISOString();
        await callDynamicPrisma({
            req,
            data: {
                action: "UPDATE",
                table: "e_actividades_puesto_plaza",
                where: { id: actividad_marcada.id },
                data: {
                    articles: JSON.stringify(articles),
                    updated_at: nowIso,
                },
                returning: false
            }
        });

        const allReviewed = articles.every((a: any) => Boolean(a?.marcada));
        if (allReviewed) {
            await callDynamicPrisma({
                req,
                data: {
                    action: "UPDATE",
                    table: "e_actividades_puesto_plaza",
                    where: { id: actividad_marcada.id },
                    data: { marcada: true, updated_at: nowIso },
                    returning: false,
                },
            });
        }

        if (allReviewed) {
            const relatedActividadPuestos = await callDynamicPrisma({
                req,
                data: { action: "GET", table: "e_actividades_puesto", operation: "findMany", where: { actividad_id: actividad.id }, select: { id: true } },
            });
            const relatedIds = (Array.isArray(relatedActividadPuestos) ? relatedActividadPuestos : []).map((x: any) => x.id);
            await callDynamicPrisma({
                req,
                data: {
                    action: "UPDATE",
                    table: "e_actividades_puesto_plaza",
                    operation: "updateMany",
                    many: true,
                    where: { actividad_puesto_id: { in: relatedIds }, plaza_id: actividad_marcada.plaza_id, marcada: false },
                    data: { marcada: true, updated_at: nowIso },
                    returning: false,
                },
            });
        }

        return NextResponse.json({ status: true, message: "Revision de equipo actualizada correctamente" }, { status: 200 });
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Error desconocido";
        console.error(errorMessage);
        await reportError(req, "api/activities/equipo/[id]", "PUT", 500, errorMessage);
        return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
    }
}
