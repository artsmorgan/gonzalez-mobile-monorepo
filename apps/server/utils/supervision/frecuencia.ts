/**
 * Frecuencia de supervisión (#235 y #237): cuántas supervisiones (checklist de supervisión) debe recibir cada PUESTO por periodo. Módulo puro (sin base de datos).
 *
 * La configuración vive en `n_frecuencia_supervision` (`dynamic-api`): una regla por contrato, sucursal o puesto. Para un puesto manda la más específica
 * (puesto, luego sucursal, luego contrato). `cantidad` es POR PUESTO y por periodo (`semanal`: lunes a domingo; `mensual`: mes calendario). `tolerancia` es
 * cuántas supervisiones pueden faltar sin considerarlo incumplimiento. Sin reglas no hay frecuencia: nada se espera y nada se acusa.
 */

export const NIVELES_FRECUENCIA = ["puesto", "sucursal", "contrato"] as const;
export type NivelFrecuencia = (typeof NIVELES_FRECUENCIA)[number];
export const PERIODOS_FRECUENCIA = ["semanal", "mensual"] as const;
export type PeriodoFrecuencia = (typeof PERIODOS_FRECUENCIA)[number];

export type ReglaFrecuencia = { id: number; nivel: NivelFrecuencia; referencia_id: number; periodo: PeriodoFrecuencia; cantidad: number; tolerancia: number };

const texto = (v: unknown) => String(v ?? "").trim().toLowerCase();
const entero = (v: unknown): number => (v === null || v === undefined || String(v).trim() === "" ? NaN : Number(v));

/** Una fila de `n_frecuencia_supervision` → regla válida, o null si está inactiva o mal cargada (nivel, periodo o cantidad inválidos). */
export function normalizarRegla(row: { id?: unknown; nivel?: unknown; referencia_id?: unknown; periodo?: unknown; cantidad?: unknown; tolerancia?: unknown; activo?: unknown } | null | undefined): ReglaFrecuencia | null {
    if (!row || row.activo === false || row.activo === 0) return null;
    const nivel = texto(row.nivel) as NivelFrecuencia;
    const periodo = texto(row.periodo) as PeriodoFrecuencia;
    const referencia = entero(row.referencia_id);
    const cantidad = entero(row.cantidad);
    const tolerancia = row.tolerancia == null || String(row.tolerancia).trim() === "" ? 0 : entero(row.tolerancia);
    if (!(NIVELES_FRECUENCIA as readonly string[]).includes(nivel) || !(PERIODOS_FRECUENCIA as readonly string[]).includes(periodo)) return null;
    if (!Number.isInteger(referencia) || referencia <= 0 || !Number.isInteger(cantidad) || cantidad <= 0) return null;
    return { id: Number(row.id), nivel, referencia_id: referencia, periodo, cantidad, tolerancia: Number.isInteger(tolerancia) && tolerancia > 0 ? tolerancia : 0 };
}

export const normalizarReglas = (rows: readonly unknown[]): ReglaFrecuencia[] => rows.map((r) => normalizarRegla(r as any)).filter((r): r is ReglaFrecuencia => r !== null);

export type UbicacionPuesto = { puesto: number; corpo?: number | null; contrato?: number | null };
export const ORIGEN_TEXTO: Record<NivelFrecuencia, string> = { puesto: "Puesto", sucursal: "Sucursal", contrato: "Contrato" };

/** La regla que le corresponde a un puesto: la más específica (puesto, sucursal, contrato). null si ninguna aplica. */
export function reglaDePuesto(u: UbicacionPuesto, reglas: readonly ReglaFrecuencia[]): ReglaFrecuencia | null {
    const por = (nivel: NivelFrecuencia, id: number | null | undefined) => (id ? reglas.find((r) => r.nivel === nivel && r.referencia_id === Number(id)) : undefined);
    return por("puesto", u.puesto) ?? por("sucursal", u.corpo) ?? por("contrato", u.contrato) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Periodos

export type PeriodoCalendario = {
    periodo: PeriodoFrecuencia;
    /** Primer día (`YYYY-MM-DD`). */
    desde: string;
    /** Último día, incluido. */
    fin: string;
    /** Día siguiente al último (`YYYY-MM-DD`): el límite exclusivo de las consultas. */
    hasta: string;
};

const DIA = 86_400_000;
const aFecha = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const aYmd = (d: Date) => d.toISOString().slice(0, 10);
const sumar = (ymd: string, n: number) => aYmd(new Date(aFecha(ymd).getTime() + n * DIA));
const esYmd = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(aFecha(v).getTime());

/** El periodo (semana de lunes a domingo, o mes calendario) que contiene el día. */
export function periodoDe(ymd: string, periodo: PeriodoFrecuencia): PeriodoCalendario {
    if (!esYmd(ymd)) throw new RangeError(`fecha inválida: ${ymd}`);
    const d = aFecha(ymd);
    if (periodo === "mensual") {
        const desde = aYmd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
        const hasta = aYmd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
        return { periodo, desde, fin: sumar(hasta, -1), hasta };
    }
    const desde = sumar(ymd, -((d.getUTCDay() + 6) % 7)); // el lunes
    return { periodo, desde, fin: sumar(desde, 6), hasta: sumar(desde, 7) };
}

/** Los periodos que tocan el rango `[desde, hasta)` (`hasta` exclusivo), en orden. */
export function periodosEnRango(desde: string, hasta: string, periodo: PeriodoFrecuencia, max = 120): PeriodoCalendario[] {
    if (!esYmd(desde) || !esYmd(hasta) || hasta <= desde) return [];
    const out: PeriodoCalendario[] = [];
    let p = periodoDe(desde, periodo);
    while (p.desde < hasta && out.length < max) {
        out.push(p);
        p = periodoDe(p.hasta, periodo);
    }
    return out;
}

/** El último periodo ya terminado a la fecha `hoy` (la semana pasada o el mes pasado). */
export function ultimoPeriodoCerrado(hoy: string, periodo: PeriodoFrecuencia): PeriodoCalendario {
    return periodoDe(sumar(periodoDe(hoy, periodo).desde, -1), periodo);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Cumplimiento

export const ESTADOS_CUMPLIMIENTO = ["Cumplido", "Incompleto", "En curso"] as const;
export type EstadoCumplimiento = (typeof ESTADOS_CUMPLIMIENTO)[number];

export type Cumplimiento = {
    esperadas: number;
    realizadas: number;
    /** Las realizadas que cuentan para el %: sin pasarse de las esperadas. */
    cumplidas: number;
    faltantes: number;
    excedentes: number;
    estado: EstadoCumplimiento;
};

/**
 * Cumplimiento de un puesto en un periodo. Mientras el periodo no termina (`hoy` dentro de él) el estado es «En curso». Ya terminado: «Cumplido» si las
 * realizadas más la tolerancia alcanzan las esperadas, «Incompleto» si no.
 */
export function cumplimientoDe(regla: Pick<ReglaFrecuencia, "cantidad" | "tolerancia">, realizadas: number, periodo: PeriodoCalendario, hoy: string): Cumplimiento {
    const real = Math.max(0, Math.floor(realizadas));
    const esperadas = regla.cantidad;
    const cerrado = hoy >= periodo.hasta;
    return {
        esperadas,
        realizadas: real,
        cumplidas: Math.min(real, esperadas),
        faltantes: Math.max(0, esperadas - real),
        excedentes: Math.max(0, real - esperadas),
        estado: !cerrado ? "En curso" : real + regla.tolerancia >= esperadas ? "Cumplido" : "Incompleto",
    };
}
