import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../../utils/verifyAccessTokenByApi";
import { callDynamicPrisma } from "../../../../../utils/callDynamicPrisma";
import { toZonedTime } from "date-fns-tz";
import { reportError } from "../../../../../utils/reportError";
import { validarActividadDeFormulario } from "../../../../../utils/actividades/tiposFormulario";

import { auditUpdateFields } from "../../../../../utils/auditFields";
import { loadTiposTurnoByActividad, normalizeTiposTurno, replaceTiposTurno, tipoTurnoRespaldo, tiposTurnoDeLaPeticion } from "../../../../../utils/actividadTipoTurno";
export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { valid, expired, payload, message } = await verifyAccessTokenByApi(req);
    if (!valid) {
      return NextResponse.json({ status: false, expired, message }, { status: expired ? 401 : 403 });
    }

    const resolvedParams = await context.params;
    const actividadId = Number(resolvedParams.id);
    if (!Number.isFinite(actividadId) || actividadId <= 0) {
      await reportError(req, "api/activities/created/[id]", "PUT", 500, "Actividad inválida");
      return NextResponse.json({ status: false, message: "Actividad inválida" }, { status: 500 });
    }

    const body = await req.json();
    const {
      nombre_actividad,
      descripcion_actividad,
      fecha_inicio,
      fecha_fin,
      frecuencia,
      es_revision_equipo,
      firma_responsable,
      tipo_turno,
      tipos_turno,
    } = body;

    // Tipos de turno (uno o varios: D, M, N). `tipo_turno` (uno solo) lo mandan las apps anteriores.
    const tiposTurno = tiposTurnoDeLaPeticion({ tipos_turno, tipo_turno });

    if (
      !nombre_actividad ||
      !descripcion_actividad ||
      !fecha_inicio ||
      !frecuencia ||
      es_revision_equipo === undefined ||
      !firma_responsable
    ) {
      await reportError(req, "api/activities/created/[id]", "PUT", 500, "Datos incompletos");
      return NextResponse.json({ status: false, message: "Datos incompletos" }, { status: 500 });
    }

    // #240: el tipo de formulario solo cambia si la app lo manda (una app anterior no lo manda y se conserva); vacío lo quita.
    const cambiaFormulario = Object.prototype.hasOwnProperty.call(body, "tipo_formulario");
    const formulario = validarActividadDeFormulario(cambiaFormulario ? body.tipo_formulario : null, frecuencia);
    if (cambiaFormulario && !formulario.ok) {
      await reportError(req, "api/activities/created/[id]", "PUT", 400, formulario.message);
      return NextResponse.json({ status: false, message: formulario.message }, { status: 400 });
    }

    const existing = await callDynamicPrisma({
      req,
      data: {
        action: "GET",
        table: "e_actividades",
        operation: "findUnique",
        where: { id: actividadId },
      },
    });
    if (!existing) {
      await reportError(req, "api/activities/created/[id]", "PUT", 404, "Actividad no encontrada");
      return NextResponse.json({ status: false, message: "Actividad no encontrada" }, { status: 404 });
    }

    const tiposAntes = (await loadTiposTurnoByActividad(req, [actividadId])).get(actividadId) ?? normalizeTiposTurno(existing.tipo_turno);

    await callDynamicPrisma({
      req,
      data: {
        action: "UPDATE",
        table: "e_actividades",
        operation: "update",
        where: { id: actividadId },
        data: {
            ...auditUpdateFields(payload, ["updated_at", "updated_by"]),
          nombre_actividad,
          descripcion_actividad,
          fecha_inicio: new Date(fecha_inicio).toISOString(),
          fecha_fin: fecha_fin ? new Date(fecha_fin).toISOString() : new Date(fecha_inicio).toISOString(),
          frecuencia,
          es_revision_equipo,
          ...(cambiaFormulario && formulario.ok ? { tipo_formulario: formulario.tipo } : {}),
          firma_responsable,
          // Respaldo de un solo valor (el primero); los tipos de turno viven en `c_actividades_tipo_turno`.
          tipo_turno: tipoTurnoRespaldo(tiposTurno),
        },
      },
    });
    await replaceTiposTurno(req, actividadId, tiposTurno);

    const createdBy = payload?.id ? Number(payload.id) : 0;
    await callDynamicPrisma({
      req,
      data: {
        action: "POST",
        table: "c_cambios_apps_modules",
        data: {
          nombre_tabla: "e_actividades",
          registro_id: actividadId,
          cambios: JSON.stringify([
            {
              prop: "__updated__",
              before: {
                nombre_actividad: existing.nombre_actividad,
                descripcion_actividad: existing.descripcion_actividad,
                fecha_inicio: existing.fecha_inicio,
                fecha_fin: existing.fecha_fin,
                frecuencia: existing.frecuencia,
                es_revision_equipo: existing.es_revision_equipo,
                tipo_turno: existing.tipo_turno,
                tipos_turno: tiposAntes,
              },
              after: {
                nombre_actividad,
                descripcion_actividad,
                fecha_inicio,
                fecha_fin: fecha_fin || fecha_inicio,
                frecuencia,
                es_revision_equipo,
                tipo_turno: tipoTurnoRespaldo(tiposTurno),
                tipos_turno: tiposTurno,
              },
            },
          ]),
          created_at: toZonedTime(new Date(), "America/Costa_Rica").toISOString(),
          created_by: createdBy,
        },
      },
    });

    return NextResponse.json({ status: true, message: "Actividad actualizada correctamente" }, { status: 200 });
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Error desconocido";
    await reportError(req, "api/activities/created/[id]", "PUT", 500, errorMessage);
    return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { valid, expired, payload, message } = await verifyAccessTokenByApi(req);
    if (!valid) {
      return NextResponse.json({ status: false, expired, message }, { status: expired ? 401 : 403 });
    }

    const resolvedParams = await context.params;
    const actividadId = Number(resolvedParams.id);
    if (!Number.isFinite(actividadId) || actividadId <= 0) {
      await reportError(req, "api/activities/created/[id]", "DELETE", 500, "Actividad inválida");
      return NextResponse.json({ status: false, message: "Actividad inválida" }, { status: 500 });
    }

    const existing = await callDynamicPrisma({
      req,
      data: {
        action: "GET",
        table: "e_actividades",
        operation: "findUnique",
        where: { id: actividadId },
      },
    });
    if (!existing) {
      await reportError(req, "api/activities/created/[id]", "DELETE", 404, "Actividad no encontrada");
      return NextResponse.json({ status: false, message: "Actividad no encontrada" }, { status: 404 });
    }

    await callDynamicPrisma({
      req,
      data: {
        action: "DELETE",
        table: "e_actividades",
        operation: "delete",
        where: { id: actividadId },
      },
    });

    const createdBy = payload?.id ? Number(payload.id) : 0;
    await callDynamicPrisma({
      req,
      data: {
        action: "POST",
        table: "c_cambios_apps_modules",
        data: {
          nombre_tabla: "e_actividades",
          registro_id: actividadId,
          cambios: JSON.stringify([{ prop: "__deleted__", before: { id: actividadId }, after: null }]),
          created_at: toZonedTime(new Date(), "America/Costa_Rica").toISOString(),
          created_by: createdBy,
        },
      },
    });

    return NextResponse.json({ status: true, message: "Actividad eliminada correctamente" }, { status: 200 });
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : "Error desconocido";
    await reportError(req, "api/activities/created/[id]", "DELETE", 500, errorMessage);
    return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
  }
}

