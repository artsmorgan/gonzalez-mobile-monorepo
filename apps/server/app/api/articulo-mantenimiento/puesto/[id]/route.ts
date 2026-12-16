/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import { verifyAccessTokenByApi } from "../../../../../utils/verifyAccessTokenByApi";
import { callDynamicPrisma } from "../../../../../utils/callDynamicPrisma";
import { prisma } from "../../../../../utils/prismaClient";
import { reportError } from "../../../../../utils/reportError";
import { puestoPorId } from "../../../../../utils/proveedorDatos/estructura";

type TipoMantenimientoArticuloDTO = { id: number; nombre: string };

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    try {
        const { valid, expired, message } = await verifyAccessTokenByApi(req);
        if (!valid) {
            return NextResponse.json({ status: false, expired: expired, message: message }, { status: expired ? 401 : 403 });
        }

        const resolvedParams = await context.params;
        const puestoId = parseInt(resolvedParams.id);
        if (!Number.isFinite(puestoId)) {
            await reportError(req, "api/articulo-mantenimiento/puesto/[id]", "GET", 400, "Puesto inválido / no especificado");
            return NextResponse.json({ status: false, message: "Puesto inválido / no especificado" }, { status: 400 });
        }

        // Obtener artículos del puesto replicando la lógica usada por mantenimiento-equipo/main-structure:
        // - Incluir comboArticulosCP (si existe)
        // - Incluir plan directo del puesto evitando duplicados
        // - Incluir asignados (entrega) del puesto
        const puesto = await puestoPorId(puestoId);
        if (!puesto) return NextResponse.json({ status: true, data: [] }, { status: 200 });
        const corpoId = puesto.sucursal_id;

        const planRows: any[] = [];

        // 1) Artículos del combo del puesto (si existe)
        if (puesto.comboArticulosCP_id) {
            const combo = await prisma.e_estructura_combo_articulo_cp.findUnique({
                where: { id: puesto.comboArticulosCP_id },
            });
            if (combo) {
                const comboPlan = await prisma.e_estructura_articulo_corpo_puesto_plan.findMany({
                    where: { combo_id: combo.id },
                    include: { n_articulo_corpo_puesto: { select: { id: true, nombre: true } } },
                    orderBy: { id: "asc" },
                });
                planRows.push(...comboPlan);
            }
        }

        // 2) Plan directo del puesto (evitar duplicados por id)
        const planOr: { puesto_id?: number; corpo_id?: number }[] = [{ puesto_id: puestoId }];
        if (corpoId != null) planOr.push({ corpo_id: corpoId });
        const directPlan = await prisma.e_estructura_articulo_corpo_puesto_plan.findMany({
            where: {
                OR: planOr,
                id: { notIn: planRows.map((p: any) => p.id) },
            },
            include: { n_articulo_corpo_puesto: { select: { id: true, nombre: true } } },
            orderBy: { id: "asc" },
        });
        planRows.push(...directPlan);

        // 3) Asignados del puesto (entrega)
        const entregaOr: { puesto_id?: number; corpo_id?: number }[] = [{ puesto_id: puestoId }];
        if (corpoId != null) entregaOr.push({ corpo_id: corpoId });
        const asignadosRows = await prisma.e_estructura_articulo_corpo_puesto_entrega.findMany({
            where: { OR: entregaOr },
            include: { n_articulo_corpo_puesto: { select: { id: true, nombre: true } } },
            orderBy: { id: "asc" },
        });

        // Cargar tipos de mantenimiento por nomenclador (en bulk)
        const articuloIds = Array.from(
            new Set(
                [...planRows.map((p: any) => p.articuloCP_id), ...asignadosRows.map((a: any) => a.nomencladorArticuloCP_id)]
                    .filter((id): id is number => typeof id === "number" && Number.isFinite(id))
            )
        );

        const tiposRows = articuloIds.length
            ? await callDynamicPrisma({
                req,
                data: {
                    action: "GET",
                    table: "n_tipo_mantenimiento_articulo",
                    operation: "findMany",
                    where: { articulo_id: { in: articuloIds } },
                    select: { id: true, articulo_id: true, nombre: true },
                    orderBy: { id: "asc" }
                }
            })
            : [];
        const tiposByArticuloId = new Map<number, TipoMantenimientoArticuloDTO[]>();
        for (const t of tiposRows) {
            const list = tiposByArticuloId.get(t.articulo_id) ?? [];
            list.push({ id: t.id, nombre: t.nombre });
            tiposByArticuloId.set(t.articulo_id, list);
        }

        // Mantenimientos (últimos 8 por artículo) + movimientos: UNA consulta por tabla para todo el puesto (antes eran dos consultas por artículo),
        // y el reparto por artículo se hace en memoria. Los mantenimientos se limitan a los más recientes del puesto (MAX_FILAS_MANTENIMIENTO).
        const planIds = planRows.map((p: any) => p.id);
        const asignadoIds = asignadosRows.map((a: any) => a.id);
        const condicionesArticulo: any[] = [];
        if (planIds.length > 0) condicionesArticulo.push({ articulo_plan_id: { in: planIds } });
        if (asignadoIds.length > 0) condicionesArticulo.push({ articulo_asignado_id: { in: asignadoIds } });

        const MAX_FILAS_MANTENIMIENTO = 2000;
        const MANTENIMIENTOS_POR_ARTICULO = 8;
        const [mantenimientosPuesto, movimientosPuesto] = condicionesArticulo.length === 0
            ? [[], []]
            : await Promise.all([
                callDynamicPrisma({
                    req,
                    data: {
                        action: "GET",
                        table: "c_articulo_mantenimiento",
                        operation: "findMany",
                        where: { OR: condicionesArticulo },
                        include: {
                            c_archivos_adjuntos_articulo_mantenimiento: {
                                select: { id: true, name: true, original_name: true, type: true, extension: true },
                            },
                        },
                        orderBy: { id: "desc" },
                        take: MAX_FILAS_MANTENIMIENTO,
                    },
                }),
                callDynamicPrisma({
                    req,
                    data: {
                        action: "GET",
                        table: "c_movimientos_articulo_mantenimiento",
                        operation: "findMany",
                        where: { OR: condicionesArticulo },
                        orderBy: { id: "desc" },
                    },
                }),
            ]);

        const porArticulo = (filas: any, campo: "articulo_plan_id" | "articulo_asignado_id", limite?: number) => {
            const mapa = new Map<number, any[]>();
            for (const fila of Array.isArray(filas) ? filas : []) {
                const clave = Number(fila?.[campo]);
                if (!Number.isFinite(clave) || clave <= 0) continue;
                const lista = mapa.get(clave) ?? [];
                if (limite == null || lista.length < limite) lista.push(fila);
                mapa.set(clave, lista);
            }
            return mapa;
        };
        const mantenimientosPlan = porArticulo(mantenimientosPuesto, "articulo_plan_id", MANTENIMIENTOS_POR_ARTICULO);
        const mantenimientosAsignado = porArticulo(mantenimientosPuesto, "articulo_asignado_id", MANTENIMIENTOS_POR_ARTICULO);
        const movimientosPlan = porArticulo(movimientosPuesto, "articulo_plan_id");
        const movimientosAsignado = porArticulo(movimientosPuesto, "articulo_asignado_id");

        const planItems = planRows.map((p: any) => {
            const articuloNomencladorId = p.articuloCP_id ?? null;
            const articuloNombre = p.n_articulo_corpo_puesto?.nombre ?? "Desconocido";
            const mantenimientos = mantenimientosPlan.get(Number(p.id)) ?? [];
            const movimientos = movimientosPlan.get(Number(p.id)) ?? [];
            const ultimo = mantenimientos[0] ?? null;
            return {
                key: `plan-${p.id}`,
                source: "plan" as const,
                estructura_id: p.id,
                puesto_id: p.puesto_id ?? null,
                articulo_nomenclador_id: articuloNomencladorId,
                articulo_nombre: articuloNombre,
                tipo: "Plan de puesto",
                // e_estructura_articulo_corpo_puesto_plan no tiene marca/serie. Se exponen desde el último mantenimiento si existe.
                marca: ultimo?.marca ?? null,
                modelo: ultimo?.modelo ?? null,
                serie: ultimo?.serie_placa ?? null,
                cantidad_plan: p.cantidad ?? null,
                tipos_mantenimiento: articuloNomencladorId ? tiposByArticuloId.get(articuloNomencladorId) ?? [] : [],
                mantenimientos,
                movimientos,
                // Igual que dynamic-prisma/main-structure: estos campos apuntan al registro más reciente completo
                ultimo_mantenimiento: ultimo ?? null,
                ultimo_registro_mantenimiento: ultimo ?? null,
            };
        });

        const asignadoItems = asignadosRows.map((a: any) => {
            const articuloNomencladorId = a.nomencladorArticuloCP_id ?? null;
            const articuloNombre = a.n_articulo_corpo_puesto?.nombre ?? "Desconocido";
            const mantenimientos = mantenimientosAsignado.get(Number(a.id)) ?? [];
            const movimientos = movimientosAsignado.get(Number(a.id)) ?? [];
            const ultimo = mantenimientos[0] ?? null;
            return {
                key: `asignado-${a.id}`,
                source: "asignado" as const,
                estructura_id: a.id,
                puesto_id: a.puesto_id ?? null,
                articulo_nomenclador_id: articuloNomencladorId,
                articulo_nombre: articuloNombre,
                tipo: "Asignado al puesto",
                // Mantener la misma lógica que main-structure: para asignados se toman de la tabla base
                // (marca/serie/modelo provienen de `e_estructura_articulo_corpo_puesto_entrega`).
                marca: a.marca ?? null,
                modelo: a.modelo ?? null,
                serie: a.serie ?? null,
                cantidad_plan: null,
                tipos_mantenimiento: articuloNomencladorId ? tiposByArticuloId.get(articuloNomencladorId) ?? [] : [],
                mantenimientos,
                movimientos,
                // Igual que dynamic-prisma/main-structure: estos campos apuntan al registro más reciente completo
                ultimo_mantenimiento: ultimo ?? null,
                ultimo_registro_mantenimiento: ultimo ?? null,
            };
        });

        const baseUrl = req.nextUrl.origin;
        const mapFilesWithUrl = (mantenimientos: any[], base: string) =>
            (mantenimientos || []).map((m: any) => ({
                ...m,
                c_archivos_adjuntos_articulo_mantenimiento: (m.c_archivos_adjuntos_articulo_mantenimiento || []).map((f: any) => {
                    const endpoint = f.type === "image" ? "get-image" : f.type === "audio" ? "get-audio" : f.type === "video" ? "get-video" : "get-file";
                    return { ...f, url: base ? `${base}/api/articulo-mantenimiento/${m.id}/${endpoint}/${encodeURIComponent(f.name)}` : "" };
                }),
            }));
        const allItems = [...planItems, ...asignadoItems].map((item) => ({
            ...item,
            mantenimientos: mapFilesWithUrl(item.mantenimientos || [], baseUrl),
        }));
        return NextResponse.json({ status: true, data: allItems }, { status: 200 });
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Error desconocido";
        console.error("Error in GET /api/articulo-mantenimiento/puesto/[id]:", errorMessage);
        await reportError(req, "api/articulo-mantenimiento/puesto/[id]", "GET", 500, errorMessage);
        return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
    }
}


