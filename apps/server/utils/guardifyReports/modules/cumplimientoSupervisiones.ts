import { calcularCumplimiento, cargarReglasFrecuencia, type FilaCumplimiento } from "../../supervision/cumplimiento";
import { ORIGEN_TEXTO } from "../../supervision/frecuencia";
import { ubicacionTextos } from "../enrich";
import type { OutRow } from "../listing";
import type { ScopeItem } from "../scope";
import type { GuardifyReportModule } from "../types";

/**
 * Cumplimiento de supervisiones (`cumplimiento_supervisiones`, #235): una fila por PUESTO y PERIODO (semana o mes, según la frecuencia que le toca) con las
 * supervisiones esperadas (la `cantidad` de su regla en `n_frecuencia_supervision`) y las realizadas (checklists de supervisión de ese puesto en el periodo).
 *
 * El tablero de Guardify suma las columnas numéricas con `/aggregate` (`sum` de `cumplidas` / `sum` de `esperadas`, por división o contrato). `cumplidas` son
 * las realizadas sin pasarse de las esperadas. Los periodos que todavía no terminan salen como «En curso»: para el % conviene filtrar `estado` distinto de
 * «En curso». Un puesto sin frecuencia no aparece, y sin reglas cargadas el reporte sale vacío (no se inventa ninguna meta).
 */

const ymd = (d: string) => d.slice(0, 10);
const TEXTO_PERIODO = { semanal: "Semanal", mensual: "Mensual" } as const;
const aNumero = (yyyymmdd: string) => Number(yyyymmdd.replace(/-/g, ""));

export function mapCumplimientoRow(f: FilaCumplimiento, ubicacion: Record<string, string | null>): OutRow {
    const c = f.cumplimiento;
    return {
        // Estable y único por puesto + periodo: puesto (hasta 8 dígitos) seguido del día de inicio (AAAAMMDD).
        id: Number(`${f.puestoId}${aNumero(f.periodo.desde)}`),
        periodo: TEXTO_PERIODO[f.periodo.periodo],
        periodo_inicio: `${ymd(f.periodo.desde)}T00:00:00`,
        periodo_fin: `${ymd(f.periodo.fin)}T00:00:00`,
        frecuencia_origen: ORIGEN_TEXTO[f.regla.nivel],
        tolerancia: f.regla.tolerancia,
        esperadas: c.esperadas,
        realizadas: c.realizadas,
        cumplidas: c.cumplidas,
        faltantes: c.faltantes,
        excedentes: c.excedentes,
        estado: c.estado,
        empresa: ubicacion.empresa ?? null,
        cliente: ubicacion.cliente ?? null,
        division: ubicacion.division ?? null,
        contrato: ubicacion.contrato ?? null,
        sucursal: ubicacion.sucursal ?? null,
        puesto: ubicacion.puesto ?? null,
    };
}

/** Calcula el cumplimiento y arma las filas. Separada de `load` para probarla sin la consulta original. */
export async function buildCumplimientoRows(db: any, desde: string, hasta: string, scope: ScopeItem[] | null, hoy: string): Promise<OutRow[]> {
    const reglas = await cargarReglasFrecuencia(db);
    const filas = await calcularCumplimiento(db, reglas, { desde, hasta, hoy, scope });
    if (!filas.length) return [];
    const ubic = await ubicacionTextos(db, filas.map((f) => f.hier));
    return filas.map((f) => mapCumplimientoRow(f, ubic(f.hier) as Record<string, string | null>));
}

export const cumplimientoSupervisiones: GuardifyReportModule = {
    id: "cumplimiento_supervisiones",
    supportsScope: true,
    searchKeys: ["puesto", "sucursal", "contrato"],
    filterKeys: ["division", "estado", "periodo", "frecuencia_origen", "empresa", "cliente", "contrato", "sucursal", "puesto"],
    sortKeys: ["periodo_inicio", "periodo", "division", "contrato", "sucursal", "puesto", "esperadas", "realizadas", "cumplidas", "faltantes", "estado"],
    defaultSort: "periodo_inicio",
    async load(db, p) {
        // Hora de pared de Costa Rica (UTC-6 todo el año, sin horario de verano) para saber qué periodos ya terminaron.
        const hoy = new Date(Date.now() - 6 * 60 * 60_000).toISOString().slice(0, 10);
        return buildCumplimientoRows(db, p.from, p.to, p.scope, hoy);
    },
};
