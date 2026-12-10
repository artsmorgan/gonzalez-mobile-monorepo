import { calcularCumplimientoActividades, diagnosticarCumplimientoActividades, type FilaActividades } from "../../actividades/cumplimiento";
import { ubicacionTextos } from "../enrich";
import type { OutRow } from "../listing";
import type { ScopeItem } from "../scope";
import type { GuardifyReportModule } from "../types";
import { hoyEnZona } from "../../zonaHoraria";

/**
 * Cumplimiento de actividades (`cumplimiento_actividades`, #238): una fila por PLAZA y DÍA con las actividades esperadas según su frecuencia (por cada
 * turno en el que el empleado puede marcar Ingreso y Salida) y las realizadas (marcadas en ese turno, a mano o al llenar un formulario). El tablero suma
 * `cumplidas` / `esperadas` con `/aggregate`. Para el % conviene filtrar `estado` distinto de «En curso». «Cuando aplica» no cuenta. Solo hay filas desde la
 * fecha del despliegue (variable `CUMPLIMIENTO_ACTIVIDADES_DESDE` o la primera ejecución con turno): el historial previo no es confiable.
 */
export function mapCumplimientoActividadesRow(f: FilaActividades, ubicacion: Record<string, string | null>): OutRow {
    return {
        // Estable y único por plaza + día: plaza (o el puesto si la marca no trae plaza) seguida de AAAAMMDD.
        id: Number(`${f.plazaId || f.puestoId}${f.dia.replace(/-/g, "")}`),
        fecha: `${f.dia}T00:00:00`,
        plaza_id: f.plazaId || null,
        turnos: f.turnos,
        esperadas: f.esperadas,
        realizadas: f.realizadas,
        cumplidas: f.cumplidas,
        faltantes: Math.max(0, f.esperadas - f.realizadas),
        estado: f.estado,
        empresa: ubicacion.empresa ?? null,
        cliente: ubicacion.cliente ?? null,
        division: ubicacion.division ?? null,
        contrato: ubicacion.contrato ?? null,
        sucursal: ubicacion.sucursal ?? null,
        puesto: ubicacion.puesto ?? null,
    };
}

export async function buildCumplimientoActividadesRows(db: any, desde: string, hasta: string, scope: ScopeItem[] | null, hoy: string): Promise<OutRow[]> {
    const filas = await calcularCumplimientoActividades(db, { desde, hasta, hoy, scope });
    if (!filas.length) return [];
    const ubic = await ubicacionTextos(db, filas.map((f) => f.hier));
    return filas.map((f) => mapCumplimientoActividadesRow(f, ubic(f.hier) as Record<string, string | null>));
}

export const cumplimientoActividades: GuardifyReportModule = {
    id: "cumplimiento_actividades",
    supportsScope: true,
    searchKeys: ["puesto", "sucursal", "contrato"],
    filterKeys: ["division", "estado", "empresa", "cliente", "contrato", "sucursal", "puesto"],
    sortKeys: ["fecha", "division", "contrato", "sucursal", "puesto", "esperadas", "realizadas", "cumplidas", "faltantes", "estado"],
    defaultSort: "fecha",
    async load(db, p) {
        // Hora de pared de Costa Rica (UTC-6, sin horario de verano) para saber qué días ya terminaron.
        const hoy = hoyEnZona();
        return buildCumplimientoActividadesRows(db, p.from, p.to, p.scope, hoy);
    },
    diagnose: (db, p, plazaId) => diagnosticarCumplimientoActividades(db as any, { desde: p.from, hasta: p.to, hoy: hoyEnZona(), plazaId }),
};
