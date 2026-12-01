import { calcularCumplimientoActividades, type FilaActividades } from "../../actividades/cumplimiento";
import { ubicacionTextos } from "../enrich";
import type { OutRow } from "../listing";
import type { ScopeItem } from "../scope";
import type { GuardifyReportModule } from "../types";

/**
 * Cumplimiento de actividades (`cumplimiento_actividades`, #238): una fila por PUESTO y DÍA con las actividades esperadas según su frecuencia (por cada
 * turno del puesto ese día) y las realizadas (marcadas en ese turno). El tablero suma `cumplidas` / `esperadas` con `/aggregate`. Para el % conviene filtrar
 * `estado` distinto de «En curso». «Cuando aplica» no cuenta. Las ejecuciones anteriores al cambio no traen turno y no se cuentan: el historial previo no es confiable.
 */
export function mapCumplimientoActividadesRow(f: FilaActividades, ubicacion: Record<string, string | null>): OutRow {
    return {
        // Estable y único por puesto + día: puesto seguido de AAAAMMDD.
        id: Number(`${f.puestoId}${f.dia.replace(/-/g, "")}`),
        fecha: `${f.dia}T00:00:00`,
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
        const hoy = new Date(Date.now() - 6 * 60 * 60_000).toISOString().slice(0, 10);
        return buildCumplimientoActividadesRows(db, p.from, p.to, p.scope, hoy);
    },
};
