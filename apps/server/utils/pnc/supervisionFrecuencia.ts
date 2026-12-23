import type { Hierarchy } from "../guardifyReports/scope";
import { ORIGEN_TEXTO, PERIODOS_FRECUENCIA, ultimoPeriodoCerrado, type PeriodoCalendario, type ReglaFrecuencia } from "../supervision/frecuencia";
import type { FilaCumplimiento } from "../supervision/cumplimiento";
import { crearPncAutomatico, type PncAutoDeps, type ResultadoPnc } from "./crearPncAutomatico";

/**
 * PNC automático «Supervisión fuera de frecuencia» (#237): un puesto que, en el último periodo terminado, recibió menos supervisiones de las que pide su frecuencia
 * (`n_frecuencia_supervision`). Va en la revisión programada (ver `app/api/pnc-automatico/revision`): evalúa el ÚLTIMO periodo cerrado de cada tipo (la semana
 * pasada, el mes pasado); repetir la revisión no duplica (clave única por puesto y fin del periodo; y no se crea otro mientras haya uno abierto del puesto).
 *
 * Está APAGADA por defecto: `supervision_pnc_activo` debe ser «sí» en `n_mobile_variables`, para no acusar a nadie hasta que el cliente confirme las frecuencias.
 * Por defecto solo cuenta lo que FALTA (más allá de la tolerancia); `supervision_pnc_exceso = sí` también cuenta pasarse de las esperadas.
 * Módulo sin base de datos: se prueba en Node.
 */

export const VARIABLE_SUPERVISION_PNC_ACTIVO = "supervision_pnc_activo";
export const VARIABLE_SUPERVISION_PNC_EXCESO = "supervision_pnc_exceso";

export type ConfigSupervisionPnc = { activo: boolean; exceso: boolean };
export const CONFIG_SUPERVISION_PNC_DEFECTO: ConfigSupervisionPnc = { activo: false, exceso: false };

const SI = new Set(["1", "true", "si", "sí", "yes", "on", "s"]);
const afirmativo = (v: unknown) => SI.has(String(v ?? "").trim().toLowerCase());

export function parseConfigSupervisionPnc(rows: ReadonlyArray<{ variable_name?: unknown; variable_value?: unknown }>): ConfigSupervisionPnc {
    const v = new Map(rows.map((r) => [String(r.variable_name ?? "").trim(), r.variable_value] as const));
    return { activo: afirmativo(v.get(VARIABLE_SUPERVISION_PNC_ACTIVO)), exceso: afirmativo(v.get(VARIABLE_SUPERVISION_PNC_EXCESO)) };
}

export type MotivoFuera = "faltan" | "exceso";

/** ¿Este cumplimiento (de un periodo ya cerrado) está fuera de frecuencia? `faltan` = quedó por debajo (más allá de la tolerancia); `exceso` = se pasó. */
export function fueraDeFrecuencia(f: Pick<FilaCumplimiento, "regla" | "cumplimiento">, cfg: ConfigSupervisionPnc): MotivoFuera | null {
    const c = f.cumplimiento;
    if (c.estado === "En curso") return null;
    if (c.estado === "Incompleto") return "faltan";
    if (cfg.exceso && c.excedentes > f.regla.tolerancia) return "exceso";
    return null;
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const dia = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MESES[Number(ymd.slice(5, 7)) - 1]}`;
/** «17 al 23 nov» (o «27 nov al 3 dic» si cambia de mes). */
export function textoPeriodo(p: Pick<PeriodoCalendario, "desde" | "fin">): string {
    return p.desde.slice(0, 7) === p.fin.slice(0, 7) ? `${Number(p.desde.slice(8, 10))} al ${dia(p.fin)}` : `${dia(p.desde)} al ${dia(p.fin)}`;
}

export function descripcionFueraDeFrecuencia(d: { puesto?: string | null; contrato?: string | null; motivo: MotivoFuera; realizadas: number; esperadas: number; periodo: PeriodoCalendario; regla: Pick<ReglaFrecuencia, "nivel" | "periodo" | "tolerancia"> }): string {
    const donde = `${d.puesto?.trim() || "El puesto"}${d.contrato ? ` (${d.contrato})` : ""}`;
    const cantidad = (n: number) => `${n} ${n === 1 ? "supervisión" : "supervisiones"}`;
    const requeridas = d.esperadas === 1 ? "requerida" : "requeridas";
    const hecho = d.motivo === "faltan" ? `tuvo ${d.realizadas} de ${cantidad(d.esperadas)} ${requeridas}` : `tuvo ${cantidad(d.realizadas)}, más de ${d.esperadas === 1 ? "la" : "las"} ${d.esperadas} ${requeridas}`;
    const tol = d.regla.tolerancia > 0 ? `, con una tolerancia de ${d.regla.tolerancia}` : "";
    return `${donde} ${hecho} en el periodo del ${textoPeriodo(d.periodo)} (${d.regla.periodo}; frecuencia definida a nivel ${ORIGEN_TEXTO[d.regla.nivel].toLowerCase()}${tol}).`;
}

export type SupervisionDeps = {
    config: () => Promise<ConfigSupervisionPnc>;
    /** Hoy en Costa Rica, `YYYY-MM-DD`. */
    hoy: () => string;
    reglas: () => Promise<ReglaFrecuencia[]>;
    /** Cumplimiento de los puestos con regla en los periodos que tocan `[desde, hasta)`. */
    cumplimiento: (reglas: readonly ReglaFrecuencia[], p: { desde: string; hasta: string; hoy: string }) => Promise<FilaCumplimiento[]>;
    /** Textos de la ubicación (puesto, contrato…) por jerarquía. */
    textos: (hiers: Hierarchy[]) => Promise<(h: Hierarchy) => Record<string, string | null>>;
};

export type ResumenSupervision = {
    /** `false`: la regla está apagada (`supervision_pnc_activo`) y no se revisó nada. */
    activo: boolean;
    revisados: number;
    creados: number;
    duplicados: number;
    cumplidos: number;
    errores: number;
    detalle: { puestoId: number; motivo: MotivoFuera; resultado: ResultadoPnc }[];
};

/** Revisa el último periodo cerrado y registra el PNC de los puestos fuera de frecuencia. Nunca lanza: ante un fallo cuenta un error. */
export async function revisarSupervisionesFueraDeFrecuencia(pnc: PncAutoDeps, deps: SupervisionDeps): Promise<ResumenSupervision> {
    const r: ResumenSupervision = { activo: false, revisados: 0, creados: 0, duplicados: 0, cumplidos: 0, errores: 0, detalle: [] };
    try {
        const cfg = await deps.config().catch(() => CONFIG_SUPERVISION_PNC_DEFECTO);
        if (!cfg.activo) return r;
        r.activo = true;
        const reglas = await deps.reglas();
        if (!reglas.length) return r;
        const hoy = deps.hoy();

        for (const tipo of PERIODOS_FRECUENCIA) {
            if (!reglas.some((x) => x.periodo === tipo)) continue;
            const periodo = ultimoPeriodoCerrado(hoy, tipo);
            const filas = (await deps.cumplimiento(reglas, { desde: periodo.desde, hasta: periodo.hasta, hoy })).filter((f) => f.regla.periodo === tipo && f.periodo.desde === periodo.desde);
            const textos = filas.length ? await deps.textos(filas.map((f) => f.hier)).catch(() => (() => ({}) as Record<string, string | null>)) : () => ({}) as Record<string, string | null>;
            for (const f of filas) {
                r.revisados++;
                const motivo = fueraDeFrecuencia(f, cfg);
                if (!motivo) { r.cumplidos++; continue; }
                const u = textos(f.hier);
                const resultado = await crearPncAutomatico(pnc, {
                    regla: "SUPERVISION_FUERA_FRECUENCIA",
                    registro: { tabla: "e_estructura_puesto", id: f.puestoId, texto: `Supervisiones del ${textoPeriodo(f.periodo)} (${f.cumplimiento.realizadas} de ${f.cumplimiento.esperadas})` },
                    puestoId: f.puestoId,
                    personaOrigino: null,
                    descripcion: descripcionFueraDeFrecuencia({ puesto: u.puesto, contrato: u.contrato, motivo, realizadas: f.cumplimiento.realizadas, esperadas: f.cumplimiento.esperadas, periodo: f.periodo, regla: f.regla }),
                    dia: f.periodo.fin,
                });
                r.detalle.push({ puestoId: f.puestoId, motivo, resultado });
                if (resultado.status === "creado") r.creados++;
                else if (resultado.status === "duplicado") r.duplicados++;
                else r.errores++;
            }
        }
    } catch (e) {
        console.error("[pnc-auto] revisión de supervisiones fuera de frecuencia:", e instanceof Error ? e.message : e);
        r.errores++;
    }
    return r;
}

/**
 * SIMULACIÓN de «Supervisión fuera de frecuencia» (#237): hace la misma revisión del último periodo cerrado, pero como si la regla estuviera ENCENDIDA y SIN crear nada ni avisar.
 * Sirve para ver cuántos PNC se registrarían (y para cuáles puestos) antes de poner `supervision_pnc_activo` en «sí». Un PNC que ya está abierto sale como «duplicado», no como nuevo.
 * `exceso` (por defecto, lo que diga la configuración) también cuenta pasarse de las supervisiones esperadas.
 */
export async function simularSupervisionFueraDeFrecuencia(pnc: PncAutoDeps, deps: SupervisionDeps, opciones: { exceso?: boolean; hoy?: string } = {}): Promise<ResumenSupervision & { simulacion: true; activoEnConfiguracion: boolean; exceso: boolean }> {
    const real = await deps.config().catch(() => CONFIG_SUPERVISION_PNC_DEFECTO);
    const exceso = opciones.exceso ?? real.exceso;
    const resumen = await revisarSupervisionesFueraDeFrecuencia(
        { ...pnc, crear: async () => ({ id: 0 }), notificar: async () => undefined },
        { ...deps, config: async () => ({ activo: true, exceso }), ...(opciones.hoy ? { hoy: () => opciones.hoy as string } : {}) },
    );
    return { ...resumen, simulacion: true, activoEnConfiguracion: real.activo, exceso };
}
