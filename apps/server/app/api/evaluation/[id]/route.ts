import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../utils/verifyAccessTokenByApi";
import { callDynamicPrisma } from "../../../../utils/callDynamicPrisma";
import { reportError } from "../../../../utils/reportError";
import fs from "fs";
import path from "path";

import { auditUpdateFields } from "../../../../utils/auditFields";
export const runtime = "nodejs";

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { valid, expired, payload, message } = await verifyAccessTokenByApi(req);
    if (!valid) {
      return NextResponse.json(
        { status: false, expired: expired, message: message },
        { status: expired ? 401 : 403 }
      );
    }

    const resolvedParams = await context.params;
    const id = parseInt(resolvedParams.id, 10);

    if (!id) {
      await reportError(req, "api/evaluation/[id]", "DELETE", 400, "Evaluación no especificada");
      return NextResponse.json(
        { status: false, message: "Evaluación no especificada" },
        { status: 400 }
      );
    }

    const evaluation = await callDynamicPrisma({
      req,
      data: { action: "GET", table: "c_evaluacion_empleado", operation: "findUnique", where: { id } }
    });

    if (!evaluation) {
      await reportError(req, "api/evaluation/[id]", "DELETE", 404, "Evaluación no encontrada");
      return NextResponse.json(
        { status: false, message: "Evaluación no encontrada" },
        { status: 404 }
      );
    }

    await callDynamicPrisma({
      req,
      data: { action: "DELETE", table: "c_evaluacion_empleado", where: { id } }
    });

    const dir = path.join(
      process.cwd(),
      "public",
      "uploads",
      "evaluations",
      `${id}`
    );

    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }

    return NextResponse.json(
      { status: true, message: "Evaluación eliminada con éxito" },
      { status: 200 }
    );
  } catch (error: unknown) {
    const errorMessage =
      error instanceof Error ? error.message : "Error desconocido";
    console.error("Error in DELETE /api/evaluation/[id]:", errorMessage);
    await reportError(req, "api/evaluation/[id]", "DELETE", 500, errorMessage);
    return NextResponse.json(
      { status: false, message: errorMessage },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { valid, expired, payload, message } = await verifyAccessTokenByApi(req);
    if (!valid) {
      return NextResponse.json(
        { status: false, expired: expired, message: message },
        { status: expired ? 401 : 403 }
      );
    }

    const resolvedParams = await context.params;
    const id = parseInt(resolvedParams.id, 10);

    if (!id) {
      await reportError(req, "api/evaluation/[id]", "PATCH", 400, "Evaluación no especificada");
      return NextResponse.json(
        { status: false, message: "Evaluación no especificada" },
        { status: 400 }
      );
    }

    const body = await req.json();
    const { field, value } = body as { field?: string; value?: string };

    if (!field || (field !== "firma_empleado" && field !== "firma_empleado_manual")) {
      await reportError(req, "api/evaluation/[id]", "PATCH", 400, "Campo inválido. Debe ser firma_empleado o firma_empleado_manual.");
      return NextResponse.json(
        { status: false, message: "Campo inválido. Debe ser firma_empleado o firma_empleado_manual." },
        { status: 400 }
      );
    }

    const evaluation = await callDynamicPrisma({
      req,
      data: { action: "GET", table: "c_evaluacion_empleado", operation: "findUnique", where: { id } }
    });

    if (!evaluation) {
      await reportError(req, "api/evaluation/[id]", "PATCH", 404, "Evaluación no encontrada");
      return NextResponse.json(
        { status: false, message: "Evaluación no encontrada" },
        { status: 404 }
      );
    }

    const trimmed = typeof value === "string" ? value.trim() : "";
    const valueToStore = trimmed.length > 0 ? trimmed : null;

    await callDynamicPrisma({
      req,
      data: {
        action: "UPDATE",
        table: "c_evaluacion_empleado",
        operation: "update",
        where: { id },
        data: { ...auditUpdateFields(payload, ["updated_at", "updated_by"]), [field]: valueToStore }
      }
    });

    return NextResponse.json(
      { status: true, message: "Firma actualizada correctamente" },
      { status: 200 }
    );
  } catch (error: unknown) {
    const errorMessage =
      error instanceof Error ? error.message : "Error desconocido";
    console.error("Error in PATCH /api/evaluation/[id]:", errorMessage);
    await reportError(req, "api/evaluation/[id]", "PATCH", 500, errorMessage);
    return NextResponse.json(
      { status: false, message: errorMessage },
      { status: 500 }
    );
  }
}
