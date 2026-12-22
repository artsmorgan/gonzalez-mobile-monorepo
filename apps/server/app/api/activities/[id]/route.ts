import { tipoFormulario } from "../../../../utils/actividades/tiposFormulario";
import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../utils/verifyAccessTokenByApi";

import { callDynamicPrisma } from "../../../../utils/callDynamicPrisma";
import { prisma } from "../../../../utils/prismaClient";
import { uploadDynamicFiles } from "../../../../utils/callDynamicFilesApi";
import { aPared } from "../../../../utils/zonaHoraria";
import { horaDePared } from "../../../../utils/horaAccion";
import { empleadoPorId } from "../../../../utils/proveedorDatos/personas";
import { reportError } from "../../../../utils/reportError"; import { pncDeInventarioDesdeRuta } from "../../../../utils/pnc/pncAutomaticoDeps"; import { textoRegistro } from "../../../../utils/pnc/inventario";

function isPlanTipoArticulo(tipo: unknown): boolean {
    const s = String(tipo ?? "").trim().toLowerCase();
    if (!s) return false;
    if (s === "plan" || s.includes("plan de")) return true;
    if (s === "asignado" || s.includes("asignado")) return false;
    return s === "plan";
}

function resolveArticuloTipoMantenimiento(tipo: unknown): "Plan" | "Asignado" | null {
    const raw = String(tipo ?? "").trim();
    if (!raw) return null;
    if (isPlanTipoArticulo(raw)) return "Plan";
    const s = raw.toLowerCase();
    if (s === "asignado" || s.includes("asignado")) return "Asignado";
    if (raw === "Plan" || raw === "Asignado") return raw;
    return null;
}

function cantidadNecesariaFromArticulo(articulo: any): number {
    const n = Number(articulo?.cantidad_necesaria ?? articulo?.cantidad_requerida ?? 0);
    return Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
}

function mergeArticlesStateIntoStored(stored: any[], articles_state: any[]): any[] {
    const overridesByKey = new Map<string, any>();
    for (const a of articles_state) {
        const id = Number(a?.id || 0);
        if (!Number.isFinite(id) || id <= 0) continue;
        const tipoKey = resolveArticuloTipoMantenimiento(a?.tipo) ?? "";
        overridesByKey.set(`${tipoKey}:${id}`, a);
        overridesByKey.set(`:${id}`, a);
    }

    return stored.map((item: any) => {
        const id = Number(item?.id || 0);
        const tipoResolved = resolveArticuloTipoMantenimiento(item?.tipo) ?? "";
        const override =
            overridesByKey.get(`${tipoResolved}:${id}`) ?? overridesByKey.get(`:${id}`);
        if (!override) return item;
        const tipoFromOverride = resolveArticuloTipoMantenimiento(override.tipo);
        return {
            ...item,
            ...(tipoFromOverride ? { tipo: tipoFromOverride } : {}),
            estado: override.estado ?? item.estado,
            cantidad_real:
                override.cantidad_real !== undefined && override.cantidad_real !== null
                    ? Number(override.cantidad_real)
                    : item.cantidad_real,
            cantidad_requerida:
                override.cantidad_requerida !== undefined && override.cantidad_requerida !== null
                    ? Number(override.cantidad_requerida)
                    : item.cantidad_requerida,
            observaciones:
                override.observaciones !== undefined && override.observaciones !== null
                    ? String(override.observaciones)
                    : item.observaciones,
            created_at: override.created_at ?? item.created_at,
            mantenimiento_files: Array.isArray(override.mantenimiento_files)
                ? override.mantenimiento_files
                : item.mantenimiento_files,
        };
    });
}

function buildArticlesFromClientState(articles_state: any[]): any[] {
    return articles_state
        .map((a: any) => {
            const id = Number(a?.id || 0);
            if (!Number.isFinite(id) || id <= 0) return null;
            const tipo = resolveArticuloTipoMantenimiento(a?.tipo);
            if (!tipo) return null;
            return {
                id,
                nombre: String(a?.nombre || "Artículo"),
                tipo,
                marca: a?.marca ?? "",
                modelo: a?.modelo ?? "",
                serie: a?.serie ?? "",
                cantidad_requerida: cantidadNecesariaFromArticulo(a),
                cantidad_real: Number(a?.cantidad_real ?? 0),
                estado: String(a?.estado || "Bueno"),
                observaciones: String(a?.observaciones ?? ""),
                created_at: a?.created_at,
                mantenimiento_files: Array.isArray(a?.mantenimiento_files) ? a.mantenimiento_files : [],
            };
        })
        .filter(Boolean) as any[];
}

/** Turno (marca), persona y hora del marcado (#238). Si no se encuentra el turno, `marca_id` queda vacío y el marcado sigue igual. */
async function datosDeMarcado(registro: any, empleadoId: number, now: string) {
    let marca_id: number | null = null;
    try {
        const creada = registro?.created_at ? new Date(registro.created_at) : null;
        const marca = await prisma.c_marca_dia.findFirst({
            where: { plaza_id: registro.plaza_id, ...(creada && !isNaN(creada.getTime()) ? { hora_entrada_digitada: { lte: creada } } : {}) },
            orderBy: { hora_entrada_digitada: "desc" },
            select: { id: true },
        });
        marca_id = marca?.id ?? null;
    } catch { /* sin turno: se marca igual */ }
    return { marca_id, marcada_por: empleadoId, marcada_at: now };
}

export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    try {
        const { valid, expired, message } = await verifyAccessTokenByApi(req);

        if (!valid) { return NextResponse.json({ status: false, expired: expired, message: message }, { status: expired ? 401 : 403 }); }

        const resolvedParams = await context.params;
        const id = parseInt(resolvedParams.id);

        const { e, estado, bitacora, file, articles_state, hora_accion, firma_marcado } = await req.json();

        const now = aPared(new Date()).toISOString();
        /** Instante en que el cliente realizó la acción (marcar); para no pisar mantenimientos ya actualizados después. */
        const accionAtMs = (() => {
            if (hora_accion != null && String(hora_accion).trim()) {
                const d = new Date(hora_accion);
                if (!isNaN(d.getTime())) return d.getTime();
            }
            return Date.now();
        })();

        const empleado = await empleadoPorId(e);
        if (!empleado) {
            await reportError(req, "api/activities/[id]", "PUT", 404, "Empleado no encontrado");
            return NextResponse.json({ status: false, message: "Empleado no encontrado" }, { status: 404 });
        }

        const actividad_marcada = await callDynamicPrisma({
            req,
            data: { action: "GET", table: "e_actividades_puesto_plaza", operation: "findUnique", where: { id } }
        });
        if (!actividad_marcada) {
            await reportError(req, "api/activities/[id]", "PUT", 404, "Marca de la actividad no encontrada");
            return NextResponse.json({ status: false, message: "Marca de la actividad no encontrada" }, { status: 404 });
        }

        const actividadPuesto = await callDynamicPrisma({
            req,
            data: { action: "GET", table: "e_actividades_puesto", operation: "findUnique", where: { id: actividad_marcada.actividad_puesto_id } }
        });
        if (!actividadPuesto) {
            await reportError(req, "api/activities/[id]", "PUT", 404, "Actividad/puesto no encontrada");
            return NextResponse.json({ status: false, message: "Actividad/puesto no encontrada" }, { status: 404 });
        }

        const actividad = await callDynamicPrisma({
            req,
            data: { action: "GET", table: "e_actividades", operation: "findUnique", where: { id: actividadPuesto.actividad_id } }
        });
        if (!actividad) {
            await reportError(req, "api/activities/[id]", "PUT", 404, "Actividad no encontrada");
            return NextResponse.json({ status: false, message: "Actividad no encontrada" }, { status: 404 });
        }

        if (estado === "marcar") {
            // #240: una actividad de formulario se cumple al guardar el formulario; a mano no se puede (sin el registro no estaría cumplida).
            if (actividad.tipo_formulario) {
                const etiqueta = tipoFormulario(actividad.tipo_formulario)?.etiqueta ?? "el formulario";
                await reportError(req, "api/activities/[id]", "PUT", 409, "Actividad de formulario: no se marca a mano");
                return NextResponse.json({ status: false, code: "actividad_de_formulario", message: `Esta actividad se cumple al llenar «${etiqueta}». Llene el formulario y se marcará sola.` }, { status: 409 });
            }
            const relatedActividadPuestos = await callDynamicPrisma({
                req,
                data: {
                    action: "GET",
                    table: "e_actividades_puesto",
                    operation: "findMany",
                    where: { actividad_id: actividad.id },
                    select: { id: true },
                },
            });
            const relatedIds = (Array.isArray(relatedActividadPuestos) ? relatedActividadPuestos : []).map((x: any) => x.id);

            const marcado_exitoso = await callDynamicPrisma({
                req,
                data: {
                    action: "UPDATE",
                    table: "e_actividades_puesto_plaza",
                    operation: "updateMany",
                    many: true,
                    where: {
                        actividad_puesto_id: { in: relatedIds },
                        plaza_id: actividad_marcada.plaza_id,
                        marcada: false,
                    },
                    // #238: además se guarda en qué turno, quién y cuándo se marcó (para contar las realizadas por turno).
                    data: { marcada: true, bitacora: bitacora || "-", updated_at: now, ...(await datosDeMarcado(actividad_marcada, empleado.id, now)) },
                    returning: false
                }
            });

            // Guardar imagen si existe
            if (file) {
                const matches = file.match(/^data:(.+);base64,(.+)$/);
                if (!matches) throw new Error("Formato base64 inválido");
                const extension = matches[1].split("/")[1]?.replace("jpeg", "jpg") || "jpg";
                const uploadResp = await uploadDynamicFiles({
                    req,
                    folderPath: `activities/${actividad_marcada.id}`,
                    files: [{ type: "image", extension, file_base64: file }],
                });
                const uploaded = Array.isArray(uploadResp?.files) ? uploadResp.files : [];
                const file_name = uploaded[0]?.name || "";
                if (file_name) {
                    await callDynamicPrisma({
                        req,
                        data: {
                            action: "UPDATE",
                            table: "e_actividades_puesto_plaza",
                            where: { id: actividad_marcada.id },
                            data: { file_name },
                            returning: false
                        }
                    });
                }
            }

            if (
                actividad.es_revision_equipo &&
                ((Array.isArray(articles_state) && articles_state.length > 0) ||
                    (typeof actividad_marcada.articles === "string" && actividad_marcada.articles.trim()))
            ) {
                try {
                    let articlesForEvaluation: any[] = [];
                    if (typeof actividad_marcada.articles === "string" && actividad_marcada.articles.trim()) {
                        const parsedArticles = JSON.parse(actividad_marcada.articles);
                        articlesForEvaluation = Array.isArray(parsedArticles) ? parsedArticles : [];
                    }

                    if (Array.isArray(articles_state) && articles_state.length > 0) {
                        if (articlesForEvaluation.length > 0) {
                            articlesForEvaluation = mergeArticlesStateIntoStored(
                                articlesForEvaluation,
                                articles_state,
                            );
                        } else {
                            articlesForEvaluation = buildArticlesFromClientState(articles_state);
                        }
                    }

                    if (articlesForEvaluation.length === 0) {
                        console.warn(
                            "[activities PUT] es_revision_equipo sin artículos evaluables tras merge",
                        );
                    } else {
                        await callDynamicPrisma({
                            req,
                            data: {
                                action: "UPDATE",
                                table: "e_actividades_puesto_plaza",
                                where: { id: actividad_marcada.id },
                                // Los archivos de los artículos viajan a /api/articulo-mantenimiento/sincronizar: aquí no se guardan.
                                data: { articles: JSON.stringify(articlesForEvaluation.map(({ mantenimiento_files: _archivos, ...a }: any) => a)), updated_at: now },
                                returning: false,
                            },
                        });

                        // #231: inventario en mal estado o con faltante → PNC automático (uno por registro y regla). Nunca hace fallar el marcado.
                        await pncDeInventarioDesdeRuta(req, {
                            registro: { tabla: "e_actividades_puesto_plaza", id: Number(actividad_marcada.id), texto: textoRegistro(`Actividad «${actividad.nombre_actividad || "inventario"}»`, Number(actividad_marcada.id), horaDePared(new Date(accionAtMs))) },
                            puestoId: Number(actividadPuesto.puesto_id),
                            empleadoId: Number(empleado.id) || undefined,
                            horaAccionMs: accionAtMs,
                            personaOrigino: `${empleado.codigo ? `${empleado.codigo} - ` : ""}${[empleado.nombre, empleado.primer_apellido, empleado.segundo_apellido].filter(Boolean).join(" ")}`.trim(),
                            articulos: articlesForEvaluation,
                        });
                    }
                } catch (err) {
                    console.error("[activities PUT] Error procesando artículos de revisión:", err);
                }
            }

            return NextResponse.json({ status: true, message: "Actividad marcada correctamente" }, { status: 200 });
        }
        else {
            await callDynamicPrisma({
                req,
                data: {
                    action: "UPDATE",
                    table: "e_actividades_puesto_plaza",
                    where: { id },
                    data: { marcada: false, file_name: null, updated_at: now },
                    returning: false
                }
            });

            return NextResponse.json({ status: true, message: "Actividad desmarcada correctamente" }, { status: 200 });
        }
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Error desconocido";
        console.log(errorMessage);
        await reportError(req, "api/activities/[id]", "PUT", 500, errorMessage);
        return NextResponse.json({ message: errorMessage }, { status: 500 });
    }
}
