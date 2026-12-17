import { auditUpdateFields } from "../auditFields";
import { fail, nombreCompleto, parseDateInput, type ActionEnv, type ActionHttp } from "../guardifyActions/env";
import { esEjecutivoDelPermiso as esEjecutivoDeLaSolicitud } from "../guardifyActions/permisos";
import { empleadoPorId } from "../proveedorDatos/personas";
import { clientePorId, contratoPorId, plazaPorId, puestoPorId, sucursalPorId } from "../proveedorDatos/estructura";
import { comprobarVacaciones, registrarVacacionesEnPlanillas } from "./planillasVacaciones";

/**
 * Aprueba una solicitud de vacaciones (`PUT /api/vacation-request/[id]`): comprueba con el token de Planillas los turnos de la persona en el rango, marca la solicitud
 * como aprobada con las firmas del ejecutivo y el reemplazo, deja la bitácora y notifica al solicitante. Planillas aún no tiene una API de vacaciones, así que NO se
 * registran allí (`registrarVacacionesEnPlanillas` es el punto donde se conectará); la aprobación queda solo en la aplicación.
 */
export async function aprobarVacacionesSolicitud(
    env: ActionEnv,
    input: { id: number; actorId: number; payload: { id?: unknown }; /** El cuerpo se lee DESPUÉS de las validaciones, como en la ruta original (un JSON inválido con un registro inexistente da 404, no 500). */ readBody: () => Promise<any>; planillasToken: string | null; extraCambios?: { prop: string; before: unknown; after: unknown }[] },
): Promise<ActionHttp> {
    const { id: idNum, actorId: currentEmployeeId, payload, planillasToken } = input;
    if (!planillasToken) {
        await env.report(400, "Token de Planillas no encontrado");
        return fail(400, "planillas_session_required", "Token de Planillas no encontrado");
    }

    const existing = await env.call({ action: "GET", table: "c_solicitud_vacaciones", operation: "findUnique", where: { id: idNum } });
    if (!existing) {
        await env.report(404, "Registro no encontrado");
        return fail(404, "not_found", "Registro no encontrado");
    }
    if (!currentEmployeeId) {
        await env.report(400, "Empleado inválido");
        return fail(400, "invalid_request", "Empleado inválido");
    }

    const empleado = await empleadoPorId(currentEmployeeId);
    const myEjecutivoCuentaId = empleado?.supervisor_id ? Number(empleado.supervisor_id) : null;
    if (!esEjecutivoDeLaSolicitud(existing, currentEmployeeId, myEjecutivoCuentaId)) {
        await env.report(400, "No autorizado para aprobar esta solicitud");
        return fail(400, "out_of_scope", "No autorizado para aprobar esta solicitud");
    }

    const estadoActual = String((existing as any)?.estado || "").trim().toLowerCase();
    if (estadoActual !== "pendiente") {
        await env.report(400, "Solo se pueden aprobar solicitudes pendientes");
        return fail(400, estadoActual === "rechazado" || estadoActual === "aprobado" ? "already_resolved" : "invalid_state", "Solo se pueden aprobar solicitudes pendientes");
    }

    if (existing.firma_ejecutivo_cuenta_digital || existing.firma_ejecutivo_cuenta_manual) {
        await env.report(400, "La solicitud ya fue completada por el ejecutivo");
        return fail(400, "already_resolved", "La solicitud ya fue completada por el ejecutivo");
    }

    const body = await input.readBody();
    const reemplazoObligatorio = body?.reemplazo_obligatorio !== undefined && body?.reemplazo_obligatorio !== null ? Number(body.reemplazo_obligatorio) : null;
    const horaAccion = parseDateInput(body?.hora_accion);
    const observaciones = String(body?.observaciones || "").trim();
    const firmaDigital = String(body?.firma_ejecutivo_cuenta_digital || "").trim();
    const firmaManual = String(body?.firma_ejecutivo_cuenta_manual || "").trim();

    if (!firmaDigital || firmaDigital.length < 10 || !firmaManual || firmaManual.length < 10) {
        await env.report(400, "Debes generar firma digital y firma manual del ejecutivo");
        return fail(400, "signature_required", "Debes generar firma digital y firma manual del ejecutivo");
    }

    let turnos: any[] = [];
    try {
        turnos = JSON.parse(String(existing.turnos || "[]"));
        if (!Array.isArray(turnos)) turnos = [];
    } catch {
        turnos = [];
    }

    const turnosPayload = Array.isArray(body?.turnos) ? body.turnos : [];
    const byTurnoId = new Map<number, number | null>();
    for (const row of turnosPayload) {
        const turnoId = parseInt(String(row?.id), 10);
        if (!turnoId) continue;
        const replacement = row?.reemplazo_id !== undefined && row?.reemplazo_id !== null ? Number(row.reemplazo_id) : null;
        byTurnoId.set(turnoId, replacement);
    }

    const turnosUpdated = turnos.map((row: any) => {
        const turnoId = parseInt(String(row?.id), 10);
        const repl = byTurnoId.has(turnoId) ? byTurnoId.get(turnoId) : (row?.reemplazo_id ?? null);
        return { ...row, reemplazo_id: repl ?? null };
    });

    // Entradas que deben ser números enteros: se revisan ANTES de crear nada en Planillas (un valor basura haría fallar la escritura después de que el permiso ya existe allá).
    const entero = (v: unknown) => v === null || (typeof v === "number" && Number.isInteger(v) && v >= 0);
    if (!entero(reemplazoObligatorio) || [...byTurnoId.values()].some((r) => !entero(r))) {
        await env.report(400, "Los reemplazos deben ser empleados válidos");
        return fail(400, "invalid_request", "Los reemplazos deben ser empleados válidos");
    }
    // Sin turnos no hay nada que crear en Planillas.
    if (turnosUpdated.length === 0) {
        await env.report(400, "La solicitud no tiene turnos");
        return fail(400, "invalid_state", "La solicitud no tiene turnos");
    }

    const nowIso = env.nowIso(horaAccion);

    // Comprobación: la persona debe tener turnos en el rango (se consultan con el token de Planillas).
    const empleadoDeLaSolicitud = await empleadoPorId(Number((existing as any)?.empleado_id || 0));
    const comprobacion = await comprobarVacaciones({
        token: planillasToken,
        empleadoCodigo: String(empleadoDeLaSolicitud?.codigo || ""),
        fechaInicio: new Date(existing.fecha_inicio),
        fechaFin: new Date(existing.fecha_fin),
    });
    if (!comprobacion.ok) {
        await env.report(400, comprobacion.mensaje);
        return fail(400, "invalid_state", comprobacion.mensaje);
    }
    // Registro en Planillas: pendiente de su API (hoy no escribe nada y no impide la aprobación).
    const registro = await registrarVacacionesEnPlanillas({
        token: planillasToken,
        empleadoId: Number((existing as any)?.empleado_id || 0),
        tipo: String((existing as any)?.tipo || ""),
        fechaInicio: String(existing.fecha_inicio),
        fechaFin: String(existing.fecha_fin),
    });

    const updatedRecord = await env.call({
        action: "UPDATE",
        table: "c_solicitud_vacaciones",
        operation: "update",
        where: { id: idNum },
        data: {
            ...auditUpdateFields(payload, ["updated_at", "updated_by"]),
            reemplazo_obligatorio: reemplazoObligatorio,
            turnos: JSON.stringify(turnosUpdated),
            observaciones: observaciones || null,
            firma_ejecutivo_cuenta_digital: firmaDigital,
            firma_ejecutivo_cuenta_manual: firmaManual,
            estado: "aprobado",
        },
    });

    await env.call({
        action: "POST",
        table: "c_cambios_apps_modules",
        operation: "create",
        data: {
            nombre_tabla: "c_solicitud_vacaciones",
            registro_id: idNum,
            cambios: JSON.stringify([
                { prop: "reemplazo_obligatorio", before: existing.reemplazo_obligatorio, after: reemplazoObligatorio },
                { prop: "turnos", before: existing.turnos, after: JSON.stringify(turnosUpdated) },
                { prop: "firma_ejecutivo_cuenta_digital", before: existing.firma_ejecutivo_cuenta_digital || null, after: firmaDigital },
                { prop: "firma_ejecutivo_cuenta_manual", before: existing.firma_ejecutivo_cuenta_manual || null, after: firmaManual },
                { prop: "observaciones", before: (existing as any)?.observaciones || null, after: observaciones || null },
                { prop: "estado", before: (existing as any)?.estado || null, after: "aprobado" },
                ...(registro.registrada ? [] : [{ prop: "planillas", before: null, after: "no registrada: " + registro.mensaje }]),
                ...(input.extraCambios ?? []),
            ]),
            created_at: nowIso,
            created_by: currentEmployeeId,
        },
    });

    const empleadoIdSolicitud = Number((existing as any)?.empleado_id || 0);
    if (empleadoIdSolicitud) {
        const empleadoSolicitante = await empleadoPorId(empleadoIdSolicitud);
        const ejecutivo = await empleadoPorId(currentEmployeeId);

        const ejecutivoNombre = nombreCompleto(ejecutivo, `ID ${currentEmployeeId}`);
        const tipoLowercase = String((existing as any)?.tipo || "vacaciones").toLowerCase();
        const fecha = nowIso.split("T")[0];
        const hora = nowIso.split("T")[1]?.replace("Z", "") || "";
        const solicitanteDisplay = `${nombreCompleto(empleadoSolicitante, `ID ${empleadoIdSolicitud}`)} (cédula ${empleadoSolicitante?.cedula ?? "-"})`;

        const fecha_desde = new Date(existing.fecha_inicio).toISOString().split("T")[0];
        const fecha_hasta = new Date(existing.fecha_fin).toISOString().split("T")[0];

        const plaza = await plazaPorId(existing.plaza_id);

        let puestoNombre = "Desconocido";
        let sucursalNombre = "Desconocida";
        let clienteNombre = "Desconocido";

        if (plaza) {
            const puesto = await puestoPorId(Number(plaza.puesto_id));
            if (puesto) {
                puestoNombre = puesto.nombre;
                const sucursal = await sucursalPorId(Number(puesto.sucursal_id));
                if (sucursal) {
                    sucursalNombre = sucursal.nombre;
                    const contrato = await contratoPorId(Number(sucursal.contrato_id));
                    if (contrato) {
                        const cliente = await clientePorId(Number(contrato.cliente_id));
                        if (cliente) clienteNombre = cliente.nombre;
                    }
                }
            }
        }

        await env
            .notify(
                `Solicitud de vacaciones aprobada`,
                `Tu solicitud de vacaciones ${tipoLowercase} para el puesto ${puestoNombre} (Sucursal ${sucursalNombre} del cliente ${clienteNombre}) en las fechas desde ${fecha_desde} hasta ${fecha_hasta} fue aprobada por ${ejecutivoNombre} el día ${fecha} a las ${hora}. Solicitante: ${solicitanteDisplay}.`,
                [empleadoIdSolicitud],
                [currentEmployeeId],
            )
            .catch((error: unknown) => {
                const msg = error instanceof Error ? error.message : "Error desconocido";
                console.error("Error sending vacation-request approval notification:", msg);
            });
    }

    return { ok: true, status: 200, body: { status: true, message: "Solicitud de vacaciones completada correctamente", data: updatedRecord } };
}

/**
 * Rechaza una solicitud de vacaciones (misma lógica que `PUT /api/vacation-request/[id]/reject`; esa ruta ahora llama a esta función).
 * Mensajes y estados HTTP idénticos a los de la ruta original.
 */
export async function rechazarVacacionesSolicitud(env: ActionEnv, input: { id: number; actorId: number; payload: { id?: unknown }; body: any, extraCambios?: { prop: string; before: unknown; after: unknown }[] }): Promise<ActionHttp> {
    const { id: idNum, actorId: currentEmployeeId, payload } = input;
    const existing = await env.call({ action: "GET", table: "c_solicitud_vacaciones", operation: "findUnique", where: { id: idNum } });
    if (!existing) {
        await env.report(404, "Registro no encontrado");
        return fail(404, "not_found", "Registro no encontrado");
    }
    if (!currentEmployeeId) {
        await env.report(400, "Empleado inválido");
        return fail(400, "invalid_request", "Empleado inválido");
    }

    const empleado = await empleadoPorId(currentEmployeeId);
    const myEjecutivoCuentaId = empleado?.supervisor_id ? Number(empleado.supervisor_id) : null;
    if (!esEjecutivoDeLaSolicitud(existing, currentEmployeeId, myEjecutivoCuentaId)) {
        await env.report(400, "No autorizado para rechazar esta solicitud");
        return fail(400, "out_of_scope", "No autorizado para rechazar esta solicitud");
    }

    const estadoActual = String((existing as any)?.estado || "").trim().toLowerCase();
    if (estadoActual !== "pendiente") {
        await env.report(400, "Solo se pueden rechazar solicitudes pendientes");
        return fail(400, estadoActual === "rechazado" || estadoActual === "aprobado" ? "already_resolved" : "invalid_state", "Solo se pueden rechazar solicitudes pendientes");
    }

    const nowIso = env.nowIso(input.body?.hora_accion ? parseHora(input.body.hora_accion) : null);
    const updatedRecord = await env.call({
        action: "UPDATE",
        table: "c_solicitud_vacaciones",
        operation: "update",
        where: { id: idNum },
        data: { ...auditUpdateFields(payload, ["updated_at", "updated_by"]), estado: "rechazado" },
    });

    await env.call({
        action: "POST",
        table: "c_cambios_apps_modules",
        operation: "create",
        data: {
            nombre_tabla: "c_solicitud_vacaciones",
            registro_id: idNum,
            cambios: JSON.stringify([{ prop: "estado", before: (existing as any)?.estado || null, after: "rechazado" }, ...(input.extraCambios ?? [])]),
            created_at: nowIso,
            created_by: currentEmployeeId,
        },
    });

    const empleadoIdSolicitud = Number((existing as any)?.empleado_id || 0);
    if (empleadoIdSolicitud) {
        const empleadoSolicitante = await empleadoPorId(empleadoIdSolicitud);
        const ejecutivo = await empleadoPorId(currentEmployeeId);

        // Intentar resolver puesto desde la plaza de la solicitud (fallback a existing.puesto_id).
        const plazaId = Number((existing as any)?.plaza_id || 0);
        let puestoId = Number((existing as any)?.puesto_id || 0);
        if (!puestoId && plazaId) {
            const plaza = await plazaPorId(plazaId);
            puestoId = Number(plaza?.puesto_id || 0);
        }

        const puesto = puestoId ? await puestoPorId(puestoId) : null;

        let sucursalNombre = "Desconocida";
        let clienteNombre = "Desconocido";
        if (puesto && puesto.sucursal_id) {
            const sucursal = await sucursalPorId(puesto.sucursal_id);
            if (sucursal && sucursal.contrato_id) {
                sucursalNombre = sucursal.nombre;
                const contrato = await contratoPorId(sucursal.contrato_id);
                if (contrato && contrato.cliente_id) {
                    const cliente = await clientePorId(contrato.cliente_id);
                    if (cliente) clienteNombre = cliente.nombre;
                }
            }
        }

        const ejecutivoNombre = nombreCompleto(ejecutivo, `ID ${currentEmployeeId}`);
        const tipoLowercase = String((existing as any)?.tipo || "vacaciones").toLowerCase();
        const fecha = nowIso.split("T")[0];
        const hora = nowIso.split("T")[1]?.replace("Z", "") || "";
        const solicitanteDisplay = `${nombreCompleto(empleadoSolicitante, `ID ${empleadoIdSolicitud}`)} (cédula ${empleadoSolicitante?.cedula ?? "-"})`;
        const fechaDesde = (existing as any)?.fecha_inicio ? new Date((existing as any).fecha_inicio).toISOString().split("T")[0] : "-";
        const fechaHasta = (existing as any)?.fecha_fin ? new Date((existing as any).fecha_fin).toISOString().split("T")[0] : "-";
        const puestoNombre = puesto ? (puesto as any).nombre : "Desconocido";

        await env
            .notify(
                `Solicitud de vacaciones rechazada`,
                `Tu solicitud de vacaciones ${tipoLowercase} para el puesto ${puestoNombre} (Sucursal ${sucursalNombre} del cliente ${clienteNombre}) en las fechas desde ${fechaDesde} hasta ${fechaHasta} fue rechazada por ${ejecutivoNombre} el día ${fecha} a las ${hora}. Solicitante: ${solicitanteDisplay}.`,
                [empleadoIdSolicitud],
                [currentEmployeeId],
            )
            .catch((error: unknown) => {
                const msg = error instanceof Error ? error.message : "Error desconocido";
                console.error("Error sending vacation-request reject notification:", msg);
            });
    }

    return { ok: true, status: 200, body: { status: true, message: "Solicitud de vacaciones rechazada correctamente", data: updatedRecord } };
}

const parseHora = (v: unknown): Date | null => {
    const s = String(v ?? "").trim();
    if (!s) return null;
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
};
