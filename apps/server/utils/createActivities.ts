import { NextRequest } from "next/server";
import { toZonedTime } from "date-fns-tz";
import { callDynamicPrisma } from "./callDynamicPrisma";
import { prisma } from "./prismaClient";
import { actividadAplicaAlTurno, loadTiposTurnoByActividad } from "./actividadTipoTurno";
import { esCuandoAplica, vigenteCuandoAplica } from "./frecuenciaCuandoAplica";
import { validateDates } from "./actividadFrecuencia";

export async function getActivities(req: NextRequest, id: number) {
    try {
        const marcaDia = await prisma.c_marca_dia.findUnique({ where: { id } });
        if (!marcaDia) {
            return { status: false, message: "Marca no encontrada" };
        }

        const fechaMarca = marcaDia.fecha instanceof Date ? marcaDia.fecha : new Date(marcaDia.fecha);
        const now = toZonedTime(new Date(), "America/Costa_Rica");

        if (!marcaDia.hora_entrada_digitada) {
            return { status: false, message: "Hora de entrada digitada no establecida" };
        }

        // `hora_entrada_digitada` ya trae fecha + hora reales del marcado de ingreso, a diferencia de
        // `hora_inicio` (solo la hora programada, combinada con la fecha de la marca): si el ingreso se
        // marca antes de la hora programada, usar `hora_inicio` producía una ventana `[shiftStart, now]`
        // inválida (shiftStart > now) que nunca encontraba el registro recién creado y generaba uno
        // duplicado en la siguiente consulta.
        const shiftStart = marcaDia.hora_entrada_digitada instanceof Date
            ? marcaDia.hora_entrada_digitada
            : new Date(marcaDia.hora_entrada_digitada);

        const actividadesPuesto = await callDynamicPrisma({
            req,
            data: {
                action: "GET",
                table: "e_actividades_puesto",
                operation: "findMany",
                where: { puesto_id: marcaDia.puesto_id },
            },
        });

        const actividadIds = Array.from(
            new Set((Array.isArray(actividadesPuesto) ? actividadesPuesto : []).map((item: any) => Number(item.actividad_id)).filter(Boolean))
        );
        if (actividadIds.length === 0) return { status: true, actividades: [] };

        const actividadesBd = await callDynamicPrisma({
            req,
            data: {
                action: "GET",
                table: "e_actividades",
                operation: "findMany",
                where: { id: { in: actividadIds } },
            },
        });
        const actividadById = new Map<number, any>((Array.isArray(actividadesBd) ? actividadesBd : []).map((a: any) => [Number(a.id), a]));
        const tiposTurnoPorActividad = await loadTiposTurnoByActividad(req, actividadIds);

        const actividades: any[] = [];
        for (const actividadPuesto of Array.isArray(actividadesPuesto) ? actividadesPuesto : []) {
            const actividad = actividadById.get(Number(actividadPuesto.actividad_id));
            if (!actividad) continue;
            let is_today = false;

            const fechaInicio = actividad.fecha_inicio instanceof Date
                ? actividad.fecha_inicio
                : new Date(actividad.fecha_inicio);

            const fechaFin = actividad.fecha_fin
                ? (actividad.fecha_fin instanceof Date ? actividad.fecha_fin : new Date(actividad.fecha_fin))
                : null;

            // Una actividad con tipos de turno (uno o varios: D, M, N) solo aplica al turno de la marca actual.
            // Sin tipos en `c_actividades_tipo_turno` se usa el valor único anterior y, sin ninguno, no se restringe.
            if (!actividadAplicaAlTurno(tiposTurnoPorActividad.get(Number(actividad.id)) ?? [], actividad.tipo_turno, marcaDia.tipo_turno)) {
                continue;
            }

            // «Cuando aplica» (#229): no se repite ni tiene esperado. Dentro de su vigencia se muestra siempre en el turno, con UNA fila abierta
            // (sin marcar) a la vez: así se puede marcar cada vez que hace falta, sin arrastrar pendientes de turnos anteriores.
            const cuandoAplica = esCuandoAplica(actividad.frecuencia);
            is_today = cuandoAplica
                ? vigenteCuandoAplica(fechaInicio, fechaMarca, fechaFin)
                : validateDates(fechaInicio, fechaMarca, actividad.frecuencia, fechaFin);

            let pendiente = false;
            let registro: any = null;

            if (is_today) {
                registro = await callDynamicPrisma({
                    req,
                    data: {
                        action: "GET",
                        table: "e_actividades_puesto_plaza",
                        operation: "findFirst",
                        where: cuandoAplica
                            ? { actividad_puesto_id: actividadPuesto.id, plaza_id: marcaDia.plaza_id, marcada: false }
                            : {
                                actividad_puesto_id: actividadPuesto.id,
                                plaza_id: marcaDia.plaza_id,
                                created_at: { gte: shiftStart.toISOString(), lte: now.toISOString() },
                            },
                        orderBy: { id: "desc" },
                    }
                });
                if (!registro) {
                    registro = await callDynamicPrisma({
                        req,
                        data: {
                            action: "POST",
                            table: "e_actividades_puesto_plaza",
                            data: {
                                actividad_puesto_id: actividadPuesto.id,
                                plaza_id: marcaDia.plaza_id,
                                bitacora: "-",
                                articles: null,
                                marcada: false,
                                created_at: now.toISOString(),
                                updated_at: now.toISOString(),
                            },
                        },
                    });
                }
            } else if (cuandoAplica) {
                // Fuera de su vigencia no se muestra ni queda como pendiente.
                continue;
            } else {
                registro = await callDynamicPrisma({
                    req,
                    data: {
                        action: "GET",
                        table: "e_actividades_puesto_plaza",
                        operation: "findFirst",
                        where: { actividad_puesto_id: actividadPuesto.id, plaza_id: marcaDia.plaza_id, marcada: false },
                        orderBy: { id: "asc" },
                    }
                });
                if (registro) {
                    pendiente = true;
                }
            }

            if (!registro) continue;

            const es_revision_equipo = Boolean(actividad.es_revision_equipo);
            let articlesParsed: any[] = [];
            // Para actividades de tipo Inventario: siempre refrescar artículos del puesto y actualizar el registro
            // (tanto si el registro se acaba de crear como si ya existía al recargar la ventana).
            if (es_revision_equipo) {
                if (!marcaDia.puesto_id) {
                    continue;
                }
                const articlesFromPuesto = await buildArticlesFromPuesto(req, marcaDia.puesto_id);
                let existingParsed: any[] = [];
                try {
                    existingParsed = registro.articles ? (typeof registro.articles === "string" ? JSON.parse(registro.articles) : registro.articles) : [];
                } catch {
                    existingParsed = [];
                }
                if (!Array.isArray(existingParsed)) existingParsed = [];
                // Clave compuesta tipo:id para no mezclar Plan y Asignado que pueden compartir id
                const existingByKey = new Map<string, any>(
                    existingParsed.map((a: any) => [`${String(a?.tipo ?? "")}:${Number(a?.id)}`, a])
                );
                articlesParsed = (Array.isArray(articlesFromPuesto) ? articlesFromPuesto : []).map((item: any) => {
                    const key = `${String(item?.tipo ?? "")}:${Number(item?.id)}`;
                    const existing = existingByKey.get(key);
                    if (!existing) return { ...item };
                    return {
                        ...item,
                        cantidad_real: existing.cantidad_real !== undefined ? existing.cantidad_real : item.cantidad_real,
                        estado: existing.estado !== undefined && existing.estado !== "" ? existing.estado : item.estado,
                        observaciones: existing.observaciones !== undefined ? existing.observaciones : item.observaciones,
                        marcada: existing.marcada !== undefined ? existing.marcada : item.marcada,
                        file_name: existing.file_name !== undefined ? existing.file_name : item.file_name,
                    };
                });
                // Persistir en BD siempre (creación o invocación del registro) para que al recargar se vea actualizado
                console.log("Actualizando artículos en la actividad", registro.id);
                await callDynamicPrisma({
                    req,
                    data: {
                        action: "UPDATE",
                        table: "e_actividades_puesto_plaza",
                        where: { id: registro.id },
                        data: { articles: JSON.stringify(articlesParsed), updated_at: now.toISOString() },
                        returning: false,
                    },
                });
            }

            const inventario = es_revision_equipo
                ? (Array.isArray(articlesParsed) ? articlesParsed : []).map((item: any) => ({
                    id: Number(item.id),
                    nombre: String(item.nombre || "Artículo"),
                    tipo: String(item.tipo || ""),
                    cantidad_requerida: Number(item.cantidad_requerida || 0),
                    cantidad_real: Number(item.cantidad_real || 0),
                    estado: String(item.estado || "Bueno"),
                    observaciones: String(item.observaciones || ""),
                    reglas: [],
                    revision_equipo: {
                        id: Number(registro.id),
                        marcada: Boolean(item.marcada),
                        es_correcto: String(item.estado || "Bueno") === "Bueno",
                        motivo_incorrecto: String(item.observaciones || ""),
                        imagen_adjunta: item.file_name || null,
                    },
                }))
                : [];

            let frecuencia = "";
            let scheduleTimes: string[] = [];
            try {
                const frecuencia_json = JSON.parse(actividad.frecuencia);
                frecuencia = frecuencia_json.title || "";
                if (Array.isArray(frecuencia_json.schedule)) {
                    scheduleTimes = (frecuencia_json.schedule as unknown[])
                        .filter((x): x is string => typeof x === "string" && /^\d{2}:\d{2}$/.test(String(x).trim()))
                        .map((x) => String(x).trim());
                }
            } catch (error: unknown) {
                const errorMessage = error instanceof Error ? error.message : "Error desconocido";
                console.log(errorMessage);
            }

            actividades.push({
                id: registro.id,
                nombre_actividad: actividad.nombre_actividad,
                descripcion_actividad: actividad.descripcion_actividad,
                frecuencia,
                ...(scheduleTimes.length > 0 ? { schedule: scheduleTimes } : {}),
                is_revision_equipo: es_revision_equipo,
                is_marcada: Boolean(registro.marcada),
                is_pendiente: pendiente,
                // #240: tipo de formulario (null = actividad normal) y el registro que la cumplió.
                tipo_formulario: actividad.tipo_formulario ?? null,
                ...(registro.registro_id ? { registro_tabla: registro.registro_tabla ?? null, registro_id: Number(registro.registro_id) } : {}),
                inventario,
                imagen_adjunta: registro.file_name || null
            });
        }


        return { status: true, actividades };
    }
    catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Error desconocido";
        console.log(errorMessage);
        return { status: false, message: errorMessage };
    }
}

/**
 * Obtiene los artículos del puesto con la misma lógica que GET /api/entrega-puestos
 * (combo -> plan directo sin duplicados -> asignados/entrega; luego último mantenimiento por artículo).
 */
async function buildArticlesFromPuesto(_req: NextRequest, puestoId: number) {
    const articulos_return: any[] = [];

    const puesto = await prisma.e_estructura_puesto.findUnique({ where: { id: puestoId } });
    if (!puesto || !puesto.id) return articulos_return;
    const corpoId = puesto.sucursal_id;

    // 1) Artículos del combo del puesto (si existe) — igual que entrega-puestos
    if (puesto.comboArticulosCP_id) {
        const combo_articulo_cp = await prisma.e_estructura_combo_articulo_cp.findUnique({
            where: { id: puesto.comboArticulosCP_id },
        });
        if (combo_articulo_cp && combo_articulo_cp.id) {
            const articulos_combo_articulo_cp = await prisma.e_estructura_articulo_corpo_puesto_plan.findMany({
                where: { combo_id: combo_articulo_cp.id },
            });
            const articulosComboArray = Array.isArray(articulos_combo_articulo_cp) ? articulos_combo_articulo_cp : [];
            for (const articulo of articulosComboArray) {
                let art_bd = null;
                if (articulo.articuloCP_id) {
                    art_bd = await prisma.n_articulo_corpo_puesto.findUnique({
                        where: { id: articulo.articuloCP_id },
                    });
                }
                const cantidad = Number(articulo.cantidad) || 0;
                articulos_return.push({
                    id: articulo.id,
                    nombre: art_bd ? art_bd.nombre : "Artículo inidentificable",
                    tipo: "Plan",
                    marca: "",
                    serie: "",
                    modelo: "",
                    cantidad_requerida: cantidad,
                    cantidad_real: cantidad,
                    estado: "Bueno",
                    observaciones: "",
                    marcada: false,
                    file_name: null,
                });
            }
        }
    }

    // 2) Plan directo del puesto (evitar duplicados por id) — igual que entrega-puestos
    const planOr: { puesto_id?: number; corpo_id?: number }[] = [{ puesto_id: puestoId }];
    if (corpoId != null) planOr.push({ corpo_id: corpoId });
    const articulos_puesto_plan = await prisma.e_estructura_articulo_corpo_puesto_plan.findMany({
        where: {
            OR: planOr,
            id: { notIn: articulos_return.map((a: any) => a.id) },
        },
    });
    const articulosPlanArray = Array.isArray(articulos_puesto_plan) ? articulos_puesto_plan : [];
    for (const articulo of articulosPlanArray) {
        let art_bd = null;
        if (articulo.articuloCP_id) {
            art_bd = await prisma.n_articulo_corpo_puesto.findUnique({
                where: { id: articulo.articuloCP_id },
            });
        }
        const cantidad = Number(articulo.cantidad) || 0;
        articulos_return.push({
            id: articulo.id,
            nombre: art_bd ? art_bd.nombre : "Artículo inidentificable",
            tipo: "Plan",
            marca: "",
            serie: "",
            modelo: "",
            cantidad_requerida: cantidad,
            cantidad_real: cantidad,
            estado: "Bueno",
            observaciones: "",
            marcada: false,
            file_name: null,
        });
    }

    // 3) Asignados del puesto (entrega) — mismo where que entrega-puestos: OR puesto_id / corpo_id
    const entregaOr: { puesto_id?: number; corpo_id?: number }[] = [{ puesto_id: puestoId }];
    if (corpoId != null) entregaOr.push({ corpo_id: corpoId });
    const articulos_puesto_entrega = await prisma.e_estructura_articulo_corpo_puesto_entrega.findMany({
        where: { OR: entregaOr },
    });
    const articulosEntregaArray = Array.isArray(articulos_puesto_entrega) ? articulos_puesto_entrega : [];
    for (const articulo of articulosEntregaArray) {
        let art_bd = null;
        if (articulo.nomencladorArticuloCP_id) {
            art_bd = await prisma.n_articulo_corpo_puesto.findUnique({
                where: { id: articulo.nomencladorArticuloCP_id },
            });
        }
        articulos_return.push({
            id: articulo.id,
            nombre: art_bd ? art_bd.nombre : "Artículo inidentificable",
            tipo: "Asignado",
            marca: articulo.marca || "",
            serie: articulo.serie || "",
            modelo: articulo.modelo || "",
            cantidad_requerida: 1,
            cantidad_real: 1,
            estado: "Bueno",
            observaciones: "",
            marcada: false,
            file_name: null,
        });
    }

    // 4) Adjuntar último mantenimiento a cada artículo — mismo criterio que entrega-puestos
    const planIds = articulos_return.filter((a: any) => a.tipo === "Plan").map((a: any) => a.id);
    const asignadoIds = articulos_return.filter((a: any) => a.tipo === "Asignado").map((a: any) => a.id);
    if (planIds.length > 0 || asignadoIds.length > 0) {
        const or: any[] = [];
        if (planIds.length) or.push({ articulo_plan_id: { in: planIds } });
        if (asignadoIds.length) or.push({ articulo_asignado_id: { in: asignadoIds } });
        const mantenimientos = await callDynamicPrisma({
            req: _req,
            data: {
                action: "GET",
                table: "c_articulo_mantenimiento",
                operation: "findMany",
                where: { OR: or },
                orderBy: { id: "desc" },
                select: { articulo_plan_id: true, articulo_asignado_id: true, estado: true, cantidad_real: true },
            },
        });
        const mantenimientosArray = Array.isArray(mantenimientos) ? mantenimientos : [];
        const latestByPlanId = new Map<number, any>();
        const latestByAsignadoId = new Map<number, any>();
        for (const m of mantenimientosArray) {
            if (m.articulo_plan_id && !latestByPlanId.has(m.articulo_plan_id)) latestByPlanId.set(m.articulo_plan_id, m);
            if (m.articulo_asignado_id && !latestByAsignadoId.has(m.articulo_asignado_id)) latestByAsignadoId.set(m.articulo_asignado_id, m);
        }
        for (const a of articulos_return as any[]) {
            const ultimo = a.tipo === "Plan" ? latestByPlanId.get(a.id) ?? null : a.tipo === "Asignado" ? latestByAsignadoId.get(a.id) ?? null : null;
            if (ultimo) {
                if (ultimo.estado === "Bueno" || ultimo.estado === "Malo" || ultimo.estado === "No está") a.estado = ultimo.estado;
                if (typeof ultimo.cantidad_real === "number") a.cantidad_real = Math.max(0, ultimo.cantidad_real);
            }
        }
    }

    return articulos_return;
}

/*
function esSemanal(fechaInicio: Date, fechaFin: Date) {
    // Convertimos ambas fechas a objetos Date (por si no lo son)
    const inicio = new Date(fechaInicio);
    const fin = new Date(fechaFin);

    // Calculamos la diferencia en milisegundos
    const diffMs = Math.abs(fin.getTime() - inicio.getTime()) as number;

    // Convertimos a días (1 día = 1000 ms * 60 s * 60 min * 24 h)
    const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // Verificamos si es múltiplo de 7
    return diffDias % 7 === 0;
}

function esQuincenal(fechaInicio: Date, fechaFin: Date) {
    const inicio = new Date(fechaInicio);
    const fin = new Date(fechaFin);

    // Ignorar horas (opcional, pero recomendado)
    inicio.setHours(0, 0, 0, 0);
    fin.setHours(0, 0, 0, 0);

    // Diferencia en milisegundos
    const diffMs = Math.abs(fin.getTime() - inicio.getTime());
    const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // Verificamos si es múltiplo de 15
    return diffDias % 15 === 0;
}

function esMensual(fechaInicio: Date, fechaFin: Date) {
    const inicio = new Date(fechaInicio);
    const fin = new Date(fechaFin);

    inicio.setHours(0, 0, 0, 0);
    fin.setHours(0, 0, 0, 0);

    const diffMs = Math.abs(fin.getTime() - inicio.getTime());
    const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // Verificamos si es múltiplo de 30 días
    return diffDias % 30 === 0;
}

function esBimensual(fechaInicio: Date, fechaFin: Date) {
    const inicio = new Date(fechaInicio);
    const fin = new Date(fechaFin);

    inicio.setHours(0, 0, 0, 0);
    fin.setHours(0, 0, 0, 0);

    const diffMs = Math.abs(fin.getTime() - inicio.getTime());
    const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // Verificamos si pasaron múltiplos de 60 días (2 meses aprox)
    return diffDias % 60 === 0;
}

function esTrimestral(fechaInicio: Date, fechaFin: Date) {
    const inicio = new Date(fechaInicio);
    const fin = new Date(fechaFin);

    inicio.setHours(0, 0, 0, 0);
    fin.setHours(0, 0, 0, 0);

    const diffMs = Math.abs(fin.getTime() - inicio.getTime());
    const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // Verificamos si pasaron múltiplos de 90 días (~3 meses)
    return diffDias % 90 === 0;
}

function esSemestral(fechaInicio: Date, fechaFin: Date) {
    const inicio = new Date(fechaInicio);
    const fin = new Date(fechaFin);

    // Ignorar horas para evitar errores de redondeo
    inicio.setHours(0, 0, 0, 0);
    fin.setHours(0, 0, 0, 0);

    // Diferencia en días
    const diffMs = Math.abs(fin.getTime() - inicio.getTime());
    const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // Verificamos si pasaron múltiplos de 180 días (≈ 6 meses)
    return diffDias % 180 === 0;
}

function esAnual(fechaInicio: Date, fechaFin: Date) {
    const inicio = new Date(fechaInicio);
    const fin = new Date(fechaFin);

    // Ignorar horas para evitar problemas de redondeo
    inicio.setHours(0, 0, 0, 0);
    fin.setHours(0, 0, 0, 0);

    // Diferencia en días
    const diffMs = Math.abs(fin.getTime() - inicio.getTime());
    const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // Verificamos si es múltiplo de 360 días (~1 año)
    return diffDias % 360 === 0;
}
*/