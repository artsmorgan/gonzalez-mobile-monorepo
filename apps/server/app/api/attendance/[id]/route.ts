import { NextRequest, NextResponse } from "next/server";
import { authorizeMarcaAccess, denialBody } from "../../../../utils/objectAccess";
import { conIdempotencia, readIdempotencyKey } from "../../../../utils/idempotencyHttp";
import { dynamicIdempotencyStore } from "../../../../utils/idempotencyDynamicStore";
import { isAdminFor } from "../../../../utils/isSuperAdminEmpleado";
import { PERM_REGISTROS_DE_OTROS } from "../../../../utils/guardifyPermissions";
import { aPared, fechaHoraPared } from "../../../../utils/zonaHoraria"; import { puestoPorId, sucursalPorId } from "../../../../utils/proveedorDatos/estructura"; import { empleadoPorId } from "../../../../utils/proveedorDatos/personas";
import { callDynamicPrisma } from "../../../../utils/callDynamicPrisma";
import { prisma } from "../../../../utils/prismaClient";
import { sendNotificationByRole } from "../../../../utils/sendNotification";
import { getActivities } from "../../../../utils/createActivities";
import { verifyAccessTokenByApi } from "../../../../utils/verifyAccessTokenByApi";
import { createLoginMarca } from "../../../../utils/createLoginMarca";
import { getMonitoringPostMinutes } from "../../../../utils/getMonitoringPostMinutes";
import axios from "axios";
import { getTiempoGraciaMarcarSalida } from "../../../../utils/getTiempoGraciaMarcarSalida";
import { buildMarcaCandidata, puedeCerrarseAutomaticamente } from "../../../../utils/resolveMarcaConflicto";
import { dynDesdeRequest } from "../../../../utils/documentos/dyn";
import { entregarDocumentosPendientes } from "../../../../utils/documentos/service";
import { guardifyFeatureOn } from "../../../../utils/guardifyFlags";
import { reportError } from "../../../../utils/reportError"; import { pncTardiaSinRelevoDesdeRuta } from "../../../../utils/pnc/pncAutomaticoDeps";
import { conflictBody, extractPlanillasConflict } from "../../../../utils/planillasConflict";

import { auditUpdateFields } from "../../../../utils/auditFields"; import { cabecerasDePeticion, conAuditoriaPlanillas } from "../../../../utils/auditoriaPlanillas";
import { resolvePuestoHierarchy } from "../../../../utils/resolvePuestoHierarchy";
const getUsuarioInsercion = async (req: NextRequest, id: number) => {
    const empleado = await prisma.c_empleado.findUnique({ where: { id } });
    if (!empleado) {
        return "MonitoreApp";
    }
    return empleado.cedula ? (empleado.cedula) : "MonitoreApp";
}

/** Combina fecha + hora_inicio de c_marca_dia en un Date comparable. */
function buildMarcaDateTime(marca: { fecha: Date; hora_inicio: Date | null }): Date | null {
    if (!marca.fecha) return null;
    const horaInicio = marca.hora_inicio ?? new Date("1970-01-01T00:00:00.000Z");
    const fechaIso = new Date(marca.fecha).toISOString().split("T")[0];
    const horaIso = new Date(horaInicio).toISOString().split("T")[1];
    const dt = fechaHoraPared(fechaIso, horaIso);
    return Number.isNaN(dt.getTime()) ? null : dt;
}

/**
 * Busca la marca abierta anterior (entrada sin salida) vía Planillas,
 * partiendo del día actual y retrocediendo hasta 14 días, ordenada por horario.
 */
async function findPreviousOpenMarcaViaPlanillas(params: {
    planillasToken: string;
    empleadoCodigo: string;
    empleadoId: number;
    currentMarca: { id: number; fecha: Date; hora_inicio: Date | null; hora_fin?: Date | null };
    referenceDate: Date;
}): Promise<{ id: number } | null> {
    const planillasUrl = String(process.env.PLANILLAS_URL || "").trim().replace(/\/+$/, "");
    if (!planillasUrl || !params.empleadoCodigo) return null;

    const currentStart = buildMarcaDateTime(params.currentMarca);
    if (!currentStart) return null;
    const candidata = (m: { id: number; fecha: Date; hora_inicio: Date | null; hora_fin?: Date | null }) =>
        buildMarcaCandidata({ id: m.id, fecha: m.fecha, horaInicio: m.hora_inicio, horaFin: m.hora_fin, empleadoReemplazaId: null });
    const candidataActual = candidata(params.currentMarca);

    const refCr = aPared(params.referenceDate);
    let dateCursor = new Date(`${refCr.toISOString().split("T")[0]}T12:00:00.000Z`);

    for (let day = 0; day < 5; day++) {
        const fechaStr = dateCursor.toISOString().split("T")[0];
        let marcaIds: number[] = [];

        try {
            const planillasResponse = await axios.get(`${planillasUrl}/marcas`, {
                headers: {
                    Authorization: `Bearer ${params.planillasToken}`,
                },
                params: {
                    empleado_codigo: params.empleadoCodigo,
                    fecha: fechaStr,
                },
            });

            const marcasPlanillas = Array.isArray(planillasResponse?.data?.data?.marcas)
                ? planillasResponse.data.data.marcas
                : [];
            marcaIds = marcasPlanillas
                .map((m: { id?: number }) => Number(m?.id))
                .filter((id: number) => Number.isFinite(id) && id > 0);
        } catch (error) {
            console.warn(
                "[attendance/entrada] Error consultando marcas Planillas para fecha",
                fechaStr,
                error instanceof Error ? error.message : error,
            );
        }

        if (marcaIds.length > 0) {
            let rows = await prisma.c_marca_dia.findMany({
                where: { id: { in: marcaIds } },
                orderBy: [{ fecha: "desc" }, { hora_inicio: "desc" }],
            });

            // Misma regla que attendance/user/[id]: excluir marcas del fijo cubiertas por un reemplazo.
            rows = rows.filter(
                (marca) =>
                    !(
                        Number(marca.empleadoFijo_id) === params.empleadoId &&
                        marca.empleadoReemplaza_id != null
                    ),
            );

            for (const marca of rows) {
                if (Number(marca.id) === Number(params.currentMarca.id)) continue;

                const marcaStart = buildMarcaDateTime(marca);
                if (!marcaStart || marcaStart >= currentStart) continue;
                // Una marca que se traslapa con la nueva es el mismo turno físico (cambio de guardia), no un turno anterior olvidado.
                if (!puedeCerrarseAutomaticamente(candidata(marca), candidataActual)) continue;

                if (marca.hora_entrada_digitada != null && marca.hora_salida_digitada == null) {
                    return { id: marca.id };
                }
            }
        }

        dateCursor = new Date(dateCursor.getTime() - 24 * 60 * 60 * 1000);
    }

    return null;
}

export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    try {
        const { valid, expired, payload, message } = await verifyAccessTokenByApi(req);

        if (!valid) { return NextResponse.json({ status: false, expired: expired, message: message }, { status: expired ? 401 : 403 }); }

        const resolvedParams = await context.params;
        const id = parseInt(resolvedParams.id);

        const { type, reason, horaAccion, cords } = await req.json();

        // Planillas token deben ser obtenido del header de la request
        const planillasToken = decodeURIComponent(req.headers.get('Planillas-Token') ?? '') || null;
        if (!planillasToken) {
            await reportError(req, "api/attendance/[id]", "PUT", 400, "Token de Planillas no encontrado");
            return NextResponse.json({ status: false, message: "Token de Planillas no encontrado" }, { status: 400 });
        }

        // Obtener siempre la última marca agregada
        const marcaDia = await prisma.c_marca_dia.findUnique({ where: { id } });
        if (!marcaDia) {
            await reportError(req, "api/attendance/[id]", "PUT", 404, "No se encontró la marca");
            return NextResponse.json({ status: false, message: "No se encontró la marca" }, { status: 404 });
        }
        // Issue #181: la marca es de su titular o de quien lo reemplaza (o de un administrador).
        const access = await authorizeMarcaAccess({ callerId: payload.id, marca: marcaDia, isAdmin: () => isAdminFor(req, Number(payload.id), PERM_REGISTROS_DE_OTROS) });
        if (!access.allowed) { return NextResponse.json(denialBody(access), { status: access.status }); }

        // Issues #172 y #181: con `Idempotency-Key` (la clave de la acción en la cola del teléfono) un reintento —p. ej. tras agotarse el plazo con la respuesta perdida—
        // devuelve el resultado ya guardado en lugar de marcar otra vez. Va DESPUÉS del control de alcance: la repetición nunca salta la autorización. Sin la
        // cabecera todo funciona como antes, y si el almacén de claves no está disponible la ruta sigue sin idempotencia (disponibilidad primero).
        return await conIdempotencia(readIdempotencyKey(req), { store: dynamicIdempotencyStore((d) => callDynamicPrisma({ req, data: d })), ambito: "attendance:PUT", recurso: `${id}:${String(type)}`, actorId: Number(payload.id), onStoreError: "run" }, async () => {
        let empresa 
        let puesto: any;
        let empleado: any;

        switch (type) {
            case "entrada":
                if (marcaDia.hora_entrada_digitada != null) {
                    await reportError(req, "api/attendance/[id]", "PUT", 400, "Ya has marcado la entrada");
                    return NextResponse.json({ status: false, message: "Ya has marcado la entrada" }, { status: 400 });
                }

                empleado = await empleadoPorId(payload.id);
                if (!empleado) {
                    await reportError(req, "api/attendance/[id]", "PUT", 404, "Empleado no encontrado");
                    return NextResponse.json({ status: false, message: "Empleado no encontrado" }, { status: 404 });
                }

                // Cerrar turno anterior abierto (Planillas, hasta 14 días atrás por horario).
                // Si falla el cierre, no abortar la entrada: continuar el flujo.
                try {
                    const referenceDate = horaAccion ? new Date(horaAccion) : new Date();
                    const previousOpen = await findPreviousOpenMarcaViaPlanillas({
                        planillasToken,
                        empleadoCodigo: String(empleado.codigo || "").trim(),
                        empleadoId: Number(empleado.id),
                        currentMarca: {
                            id: marcaDia.id,
                            fecha: marcaDia.fecha,
                            hora_inicio: marcaDia.hora_inicio,
                            hora_fin: marcaDia.hora_fin,
                        },
                        referenceDate: Number.isNaN(referenceDate.getTime()) ? new Date() : referenceDate,
                    });

                    if (previousOpen) {
                        console.log(
                            "[attendance/entrada] Intentando cerrar turno anterior abierto marca_id=",
                            previousOpen.id,
                        );
                        const closePrevious = await marcar_salida(
                            req,
                            previousOpen.id,
                            horaAccion,
                            reason,
                            payload,
                            planillasToken,
                            cords
                        );
                        if (!closePrevious.status) {
                            console.warn(
                                "[attendance/entrada] No se pudo cerrar turno anterior; se continúa con la entrada:",
                                closePrevious.message,
                            );
                        }
                    }
                } catch (prevErr) {
                    console.warn(
                        "[attendance/entrada] Error buscando/cerrando turno anterior; se continúa con la entrada:",
                        prevErr instanceof Error ? prevErr.message : prevErr,
                    );
                }
                
                const horaAccionDate = new Date(horaAccion);
                const time = horaAccionDate.toISOString().split('T')[1].split('.')[0];
                const time_split = time.split(':');

                const monitoringPostMinutes = await getMonitoringPostMinutes(req);
                let is_late = false;
                if (marcaDia.hora_inicio) {
                    const fechaIso = new Date(marcaDia.fecha).toISOString().split("T")[0];
                    const horaIso = new Date(marcaDia.hora_inicio).toISOString().split("T")[1];
                    const momentoEntrada = fechaHoraPared(fechaIso, horaIso).getTime();
                    const lateThreshold = momentoEntrada + monitoringPostMinutes * 60 * 1000;
                    if (new Date(horaAccion).getTime() > lateThreshold) {
                        is_late = true;
                    }
                }

                console.log("is_late", is_late);

                console.log("Procedemos a marcar entrada");
                let planillasResponse;
                try {
                    const auditoria = cabecerasDePeticion(req, payload, "c_marca_dia", "UPDATE", (m) => console.warn("[attendance/entrada] sin cabeceras X-Audit:", m));
                    planillasResponse = await conAuditoriaPlanillas(auditoria, (extra) => axios.post(`${process.env.PLANILLAS_URL}/marcas/entrada`, {
                        marca_id: marcaDia.id,
                        hora_entrada: `${time_split[0]}:${time_split[1]}`,
                        empleado_codigo: empleado.cedula,
                        generar_tard: is_late
                    }, {
                        headers: {
                            "Authorization": `Bearer ${planillasToken}`,
                            "Content-Type": "application/json",
                            ...extra
                        }
                    }), (e) => reportError(req, "api/attendance/[id]", "PUT", 400, `Planillas rechazó las cabeceras X-Audit (entrada): ${e instanceof Error ? e.message : e}`));
                } catch (planillasError) {
                    // Planillas responde 409 cuando la marca no se puede marcar (p. ej. día libre o sin turno asignado): se devuelve su `message` tal cual.
                    const conflict = extractPlanillasConflict(planillasError);
                    if (!conflict) throw planillasError;
                    console.warn("[attendance/entrada] Planillas respondió 409:", conflict.code, conflict.message);
                    return NextResponse.json(conflictBody(conflict), { status: 409 });
                }

                if (!planillasResponse.data.success) {
                    await reportError(req, "api/attendance/[id]", "PUT", 500, "Error al marcar la entrada en Planillas");
                    return NextResponse.json({ status: false, message: "Error al marcar la entrada en Planillas" }, { status: 500 });
                }

                console.log("Marcamos entrada en Planillas");

                const updated = await prisma.c_marca_dia.findUnique({ where: { id: marcaDia.id } });

                if (!updated) {
                    await reportError(req, "api/attendance/[id]", "PUT", 500, "No se pudo actualizar la marca del dia");
                    return NextResponse.json({ status: false, message: "No se pudo actualizar la marca del dia" }, { status: 500 });
                }

                const marca_hora_entrada = updated.hora_inicio ? new Date(updated.hora_inicio).toISOString().split('T')[1] : "00:00:00";
                const marca_fecha = updated.fecha ? new Date(updated.fecha).toISOString().split('T')[0] : "1970-01-01";

                const marca_hora_entrada_date = fechaHoraPared(marca_fecha, marca_hora_entrada);
                const hora_entrada_digitada = updated.hora_entrada_digitada ? new Date(updated.hora_entrada_digitada) : null;

                await updateOrCreateLoginMarca(req, marcaDia.id, marcaDia.puesto_id ?? 0, payload.sessionId, payload.id, marca_hora_entrada_date, hora_entrada_digitada, cords, null, null, true);
                
                if (!marcaDia.corpo_id) {
                    await reportError(req, "api/attendance/[id]", "PUT", 404, "No se encontró la sucursal");
                    return NextResponse.json({ status: false, message: "No se encontró la sucursal" }, { status: 404 });
                }

                const current_corpo = await sucursalPorId(marcaDia.corpo_id);
                const current_puesto = await puestoPorId(marcaDia.puesto_id ?? 0);
                let puesto_name = "Indefinido";
                if (current_puesto) {
                    puesto_name = current_puesto.nombre;
                }
                if (empleado && current_corpo) {
                    if (marcaDia.fecha && marcaDia.hora_entrada_digitada) {
                        let desc_tardia = "";
                        if (is_late) {
                            const lateTime = await getLateTime(req, marcaDia.id, new Date(horaAccion).getTime());
                            if (lateTime) {
                                desc_tardia = " con una tardía de " + lateTime;
                            }
                        }
                        const title = "Ingreso de trabajo confirmado";
                        const description = `El empleado ${empleado.nombre} ${empleado.primer_apellido} ha ingresado a su puesto de ${puesto_name}${desc_tardia}`;
                        await sendNotificationByRole(req, marcaDia.corpo_id, [marcaDia.plaza_id ?? 0], title, description, ["ADMINISTRATIVO", "SUPERVISOR"]);
                    }
                }

                // #232: una entrada TARDÍA sin relevo (ni reemplazo, ni salida del turno anterior de la plaza, ni entrega de puesto) registra un PNC automático.
                // No se espera su resultado: el marcado de entrada no se retrasa ni puede fallar por esto (la función nunca lanza).
                if (is_late) {
                    void pncTardiaSinRelevoDesdeRuta(req, {
                        marca: { id: marcaDia.id, plaza_id: marcaDia.plaza_id, puesto_id: marcaDia.puesto_id, fecha: marcaDia.fecha, hora_inicio: marcaDia.hora_inicio, empleadoReemplaza_id: marcaDia.empleadoReemplaza_id },
                        llegadaMs: new Date(horaAccion).getTime(),
                        horaAccionMs: new Date(horaAccion).getTime(),
                        empleadoId: Number(empleado.id) || undefined,
                        persona: `${empleado.codigo ? `${empleado.codigo} - ` : ""}${[empleado.nombre, empleado.primer_apellido, empleado.segundo_apellido].filter(Boolean).join(" ")}`.trim(),
                    });
                }

                // Entrega de documentos (issue #154): al marcar el ingreso se crean los vínculos pendientes entre el empleado y los documentos de su puesto
                // (y los de las asignaciones vigentes de Guardify que lo alcanzan), con la fecha de entrega. Nunca bloquea el ingreso.
                // Interruptor: GUARDIFY_DOCS_DELIVERY=off la apaga (por defecto sigue encendida, como hoy).
                if (guardifyFeatureOn("GUARDIFY_DOCS_DELIVERY")) try {
                    const ahoraEntrega = Number.isNaN(horaAccionDate.getTime()) ? aPared(new Date()) : horaAccionDate;
                    // La marca no guarda la división: sale del contrato.
                    const contratoMarca = marcaDia.contrato_id ? await prisma.e_estructura_contrato.findUnique({ where: { id: marcaDia.contrato_id }, select: { division_id: true } }) : null;
                    await entregarDocumentosPendientes(dynDesdeRequest(req), {
                        empleadoId: Number(empleado.id),
                        hier: { puesto: marcaDia.puesto_id, corpo: marcaDia.corpo_id, contrato: marcaDia.contrato_id, cliente: marcaDia.cliente_id, empresa: marcaDia.empresa_id, division: contratoMarca?.division_id ?? null },
                        ahoraIso: ahoraEntrega.toISOString(),
                    });
                } catch (docErr) {
                    console.warn("[attendance/entrada] No se pudieron entregar los documentos pendientes (no bloquea el ingreso):", docErr instanceof Error ? docErr.message : docErr);
                }
                break;
            case "salida":
                if (marcaDia.hora_salida_digitada != null) {
                    await reportError(req, "api/attendance/[id]", "PUT", 400, "Ya has marcado la salida");
                    return NextResponse.json({ status: false, message: "Ya has marcado la salida", marca_id: marcaDia.id, already_synced: true }, { status: 400 });
                }

                const response = await marcar_salida(req, marcaDia.id, horaAccion, reason, payload, planillasToken, cords);
                if (!response.status) {
                    // 409 de Planillas (marca no marcable): se devuelve su `message` sin tratarlo como una falla del servidor.
                    if ("conflict" in response && response.conflict) return NextResponse.json(conflictBody(response.conflict), { status: 409 });
                    await reportError(req, "api/attendance/[id]", "PUT", 500, response.message);
                    return NextResponse.json({ status: false, message: response.message }, { status: 500 });
                }
                break;
        }
        
    return NextResponse.json({ status: true, message: type == "entrada" ? "Ingreso de trabajo confirmado" : "Salida de trabajo confirmada", marca: null }, { status: 200 });
        });
} catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Error desconocido";
    console.log(errorMessage);
    await reportError(req, "api/attendance/[id]", "PUT", 500, errorMessage);
    return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
}
}

async function marcar_salida(req: NextRequest, id: number, horaAccion: string, reason: string, payload: any, planillasToken: any, cords: { lat: string | null, lng: string | null}) {
try {
    const now = new Date(horaAccion);

    const marcaDia = await prisma.c_marca_dia.findUnique({ where: { id } });
    if (!marcaDia) {
        return { status: false, message: "Marca no encontrada" };
    }

    if (!marcaDia.corpo_id) {
        return { status: false, message: "No se encontró la sucursal" };
    }

    const time = now.toISOString().split('T')[1];
    const time_split = time.split(':');
    let is_early = false;
    if (marcaDia.hora_inicio && marcaDia.hora_fin) {
        const fechaMarca = new Date(marcaDia.fecha);
        const horaFinMarca = new Date(marcaDia.hora_fin);
        let endDate = new Date(fechaMarca.toISOString().split('T')[0]+'T'+horaFinMarca.toISOString().split('T')[1]);
        if (new Date(marcaDia.hora_inicio) > new Date(marcaDia.hora_fin)) {
            endDate = new Date(endDate.getTime() + 24 * 60 * 60 * 1000);
        }

        console.log("endDate", endDate);
        const tiempoGraciaMarcarSalida = await getTiempoGraciaMarcarSalida(req);

        if (now.getTime() < (endDate.getTime() - tiempoGraciaMarcarSalida * 60 * 1000)) {
            is_early = true;
        }
    }

    const empleado = await empleadoPorId(payload.id);

    if (empleado && is_early) {
        if (empleado) {
            const title = "Salida anticipada";
            const fecha_salida_string = now.toISOString().split('T')[0];
            const hora_salida_string = now.toISOString().split('T')[1].split('.')[0];
            const description = `El empleado ${empleado.nombre} ${empleado.primer_apellido} ha salido anticipadamente el día ${fecha_salida_string} a las ${hora_salida_string}. Motivo: ${reason}`;
            await sendNotificationByRole(req, marcaDia.corpo_id, [marcaDia.plaza_id ?? 0], title, description, ["ADMINISTRATIVO", "SUPERVISOR"]);
        }
    }

    if (!empleado) {
        return { status: false, message: "Empleado no encontrado" };
    }

    let bodyPlanillas: any = {
        marca_id: marcaDia.id,
        hora_salida: `${time_split[0]}:${time_split[1]}`,
        empleado_codigo: empleado.cedula
    };

    if (is_early) {
        bodyPlanillas.salida_anticipada = true;
        bodyPlanillas.motivo = reason;
        bodyPlanillas.is_puesto_no_cubierto = false;
    }

    console.log("bodyPlanillas", bodyPlanillas);

    let planillasResponse;
    try {
        const auditoria = cabecerasDePeticion(req, payload, "c_marca_dia", "UPDATE", (m) => console.warn("[attendance/salida] sin cabeceras X-Audit:", m));
        planillasResponse = await conAuditoriaPlanillas(auditoria, (extra) => axios.post(`${process.env.PLANILLAS_URL}/marcas/salida`, bodyPlanillas, {
            headers: {
                "Authorization": `Bearer ${planillasToken}`,
                "Content-Type": "application/json",
                ...extra
            }
        }), (e) => reportError(req, "api/attendance/[id]", "PUT", 400, `Planillas rechazó las cabeceras X-Audit (salida): ${e instanceof Error ? e.message : e}`));
    } catch (planillasError) {
        // 409 de Planillas: la marca no se puede marcar. Se devuelve su `message` (la ruta lo responde con HTTP 409).
        const conflict = extractPlanillasConflict(planillasError);
        if (!conflict) throw planillasError;
        console.warn("[attendance/salida] Planillas respondió 409:", conflict.code, conflict.message);
        return { status: false as const, message: conflict.message, conflict };
    }

    if (!planillasResponse.data.success) {
        console.log("Error al marcar la salida en Planillas", planillasResponse);
        return { status: false, message: "Error al marcar la salida en Planillas" };
    }

    const updated = await prisma.c_marca_dia.findUnique({ where: { id: marcaDia.id } });

    if (!updated) {
        return { status: false, message: "No se pudo actualizar la marca del dia" };
    }

    // Función para definir el momento de salida (Fecha + hora) teniendo en cuenta de que puede terminar al día día siguiente

    const marca_hora_entrada = updated.hora_inicio ? new Date(updated.hora_inicio).toISOString().split('T')[1] : "00:00:00";
    const marca_fecha = updated.fecha ? new Date(updated.fecha).toISOString().split('T')[0] : "1970-01-01";

    const marca_hora_entrada_date = fechaHoraPared(marca_fecha, marca_hora_entrada);

    // Hora de salida teórica del turno. Una marca sin hora de inicio o de fin ya no se rechaza: la salida se registra igual, sin hora teórica.
    let hora_salida_real = null;

    if (!marcaDia.hora_inicio || !marcaDia.hora_fin) {
        hora_salida_real = null;
    } else if (new Date(marcaDia.hora_inicio) < new Date(marcaDia.hora_fin)) {
        const marca_hora_salida = marcaDia.hora_fin ? new Date(marcaDia.hora_fin).toISOString().split('T')[1] : "00:00:00";
        const marca_fecha_salida = marcaDia.fecha ? new Date(marcaDia.fecha).toISOString().split('T')[0] : "1970-01-01";

        hora_salida_real = fechaHoraPared(marca_fecha_salida, marca_hora_salida);
    }
    else {
        let fecha_mas_uno = new Date(marcaDia.fecha);
        fecha_mas_uno.setUTCDate(fecha_mas_uno.getUTCDate() + 1);

        const marca_hora_salida = marcaDia.hora_fin ? new Date(marcaDia.hora_fin).toISOString().split('T')[1] : "00:00:00";
        const marca_fecha_salida = fecha_mas_uno ? new Date(fecha_mas_uno).toISOString().split('T')[0] : "1970-01-01";
        hora_salida_real = fechaHoraPared(marca_fecha_salida, marca_hora_salida);
    }
    
    await updateOrCreateLoginMarca(req, marcaDia.id, marcaDia.puesto_id ?? 0, payload.sessionId, payload.id, marca_hora_entrada_date, null, cords, hora_salida_real, now, false);

    const activitiesCheck = await check_unmarked_activities(req, marcaDia.id);
    if (!activitiesCheck.status) {
        console.warn("Salida registrada en Planillas; check_unmarked_activities falló:", activitiesCheck.message);
    }

    return { status: true, message: "Salida marcada correctamente" };
}
catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Error desconocido";
    console.log(errorMessage);
    return { status: false, message: errorMessage };
}
}

async function updateOrCreateLoginMarca(req: NextRequest, marca_id: number, puesto_id: number, sessionId: string, empleado_id: number, hora_entrada_teorica: Date | null, hora_entrada_real: Date | null, cords: { lat: string | null, lng: string | null }, hora_salida_teorica: Date | null, hora_salida_real: Date | null, isEntrada: boolean) {
try {
    const session = await callDynamicPrisma({
        req,
        data: { action: "GET", table: "refresh_token", operation: "findFirst", where: { sessionId: sessionId } }
    });
    if (!session) {
        return { status: false, message: "Session no encontrada" };
    }
    const marcaDia = await prisma.c_marca_dia.findUnique({ where: { id: marca_id } });
    if (!marcaDia) {
        return { status: false, message: "Marca no encontrada" };
    }
    let loginMarca = await callDynamicPrisma({
        req,
        data: { action: "GET", table: "c_login_marca_almuerzo", operation: "findFirst", where: { session_id: sessionId } }
    });
    if (!loginMarca) {
        const loginMarcaResponse = await createLoginMarca(req, empleado_id, session.createdAt, session.device, sessionId, cords);
        if (loginMarcaResponse) {
            loginMarca = loginMarcaResponse;
        }
        else {
            return { status: false, message: "No se pudo crear la login marca" };
        }
    }
    
    const body = isEntrada ? {
        marca_id: marca_id,
        puesto_id: puesto_id,
        fecha_hora: session.createdAt,
        marca_entrada_teorica: hora_entrada_teorica,
        marca_entrada_real: hora_entrada_real,
        lat: cords.lat,
        lng: cords.lng
    } : {
        marca_id: marca_id,
        puesto_id: puesto_id,
        fecha_hora: session.createdAt,
        marca_entrada_teorica: hora_entrada_teorica,
        marca_entrada_real: marcaDia.hora_entrada_digitada,
        marca_salida_teorica: hora_salida_teorica ?? null,
        marca_salida_real: hora_salida_real ?? null
    };

    // Jerarquía propia del login (empresa, cliente, división, contrato y sucursal) a partir del puesto de la marca.
    const jerarquiaPuesto = await resolvePuestoHierarchy(puesto_id);
    const updated = await callDynamicPrisma({
        req,
        data: { action: "UPDATE", table: "c_login_marca_almuerzo", where: { id: loginMarca.id }, data: { ...body, ...(jerarquiaPuesto.corpo_id ? jerarquiaPuesto : {}), ...auditUpdateFields({ id: empleado_id }, ["updated_at", "updated_by"]) } }
    });
    if (!updated) {
        return { status: false, message: "No se pudo actualizar la login marca" };
    }
    return { status: true, message: "Login marca actualizado correctamente" };
}
catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Error desconocido";
    console.log(error);
    return { status: false, message: errorMessage };
}
}

async function check_unmarked_activities(req: NextRequest, id: number) {
const activities = await getActivities(req, id);
if (activities.status) {
    if (activities.actividades && activities.actividades.length > 0) {
        const marcaDia = await prisma.c_marca_dia.findUnique({ where: { id } });
        if (!marcaDia) {
            return { status: false, message: "Marca no encontrada" };
        }
        let unmarked = false;
        let unmarked_activities = "";
        for (const activity of activities.actividades) {
            if (!activity.is_marcada) {
                unmarked = true;
                unmarked_activities += activity.nombre_actividad;
                if (activity.is_revision_equipo) {
                    let unmarked_items = " (";
                    for (const item of activity.inventario) {
                        if (item.revision_equipo && !item.revision_equipo.marcada) {
                            unmarked = true;
                            unmarked_items += item.nombre;
                            unmarked_items += ", ";
                        }
                    }
                    // Remover la última coma
                    unmarked_items = unmarked_items.slice(0, -2);
                    unmarked_items += ")";
                    unmarked_activities += unmarked_items;
                }
                unmarked_activities += ", ";
            }
        }
        const empleado = await prisma.c_empleado.findUnique({
            where: { id: marcaDia.empleadoFijo_id ? marcaDia.empleadoFijo_id : marcaDia.empleadoReemplaza_id ?? 0 },
        });
        if (empleado && unmarked && marcaDia.corpo_id) {
            // Remover la última coma
            unmarked_activities = unmarked_activities.slice(0, -2);
            const title = "Actividades sin marcar";
            const description = `El empleado ${empleado.nombre} ${empleado.primer_apellido} marcó salida sin haber marcado las siguientes actividades: ${unmarked_activities}`;
            await sendNotificationByRole(req, marcaDia.corpo_id, [marcaDia.plaza_id ?? 0], title, description, ["ADMINISTRATIVO", "SUPERVISOR"]);
        }
    }
}
else {
    return { status: false, message: activities.message };
}
return { status: true, message: "Actividades marcadas correctamente" };
}


const getLateTime = async (req: NextRequest, id: number, horaAccion: number | null) => {
const marcaDia = await prisma.c_marca_dia.findUnique({ where: { id } });
if (!marcaDia) {
    return null;
}
const fecha = new Date(marcaDia.fecha).toISOString().split('T')[0];
const horaInicio = marcaDia.hora_inicio ? new Date(marcaDia.hora_inicio).toISOString().split('T')[1].split('.')[0] : '00:00:00';
const inicio = fecha + 'T' + horaInicio;
if (!horaAccion) {
    return null;
}
const ahora = new Date(horaAccion).toISOString();

// Convertir a Date objects para comparar
const inicioDate = new Date(inicio);
const ahoraDate = new Date(ahora);

// Validar si ahora es mayor que inicio
if (ahoraDate > inicioDate) {
    // Calcular la diferencia en milisegundos
    const diferenciaMs = ahoraDate.getTime() - inicioDate.getTime();

    // Convertir a segundos, minutos y horas
    const segundos = Math.floor(diferenciaMs / 1000);
    const minutos = Math.floor(segundos / 60);
    const horas = Math.floor(minutos / 60);

    // Obtener los valores restantes
    const segundosRestantes = segundos % 60;
    const minutosRestantes = minutos % 60;

    // Construir el texto legible
    const partes: string[] = [];

    if (horas > 0) {
        partes.push(`${horas} ${horas === 1 ? 'hora' : 'horas'}`);
    }
    if (minutosRestantes > 0) {
        partes.push(`${minutosRestantes} ${minutosRestantes === 1 ? 'min' : 'mins'}`);
    }
    if (segundosRestantes > 0) {
        partes.push(`${segundosRestantes} ${segundosRestantes === 1 ? 'seg' : 'segs'}`);
    }

    // Si no hay diferencia significativa, mostrar solo segundos
    if (partes.length === 0) {
        return '0 segundos';
    }

    // Unir las partes con comas y "y" antes de la última
    if (partes.length === 1) {
        return partes[0];
    } else if (partes.length === 2) {
        return `${partes[0]} y ${partes[1]}`;
    } else {
        return `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;
    }
}

return null;
};