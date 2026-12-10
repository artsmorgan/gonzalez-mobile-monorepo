import { crearPncAutomatico, type PncAutoDeps, type ResultadoPnc } from "./crearPncAutomatico";
import { REGLAS_PNC } from "./reglas";

/**
 * PNC automático por INVENTARIO del puesto (#231): `INV_ESTADO` (algún artículo en estado distinto de «Bueno») e `INV_FALTANTE` (cantidad real menor que la
 * requerida por el contrato). Se evalúa donde se revisa el inventario: la entrega de puesto, el checklist de supervisión y la actividad de inventario.
 * Un PNC por registro y por regla, que lista los artículos (no uno por artículo). Módulo sin base de datos: se prueba en Node.
 */

export type Hallazgo = { id?: number; nombre: string; tipo: string; estado: string; requerida: number; real: number | null; observaciones: string };
export type ResultadoInventario = { estado: Hallazgo[]; faltante: Hallazgo[] };

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const esBueno = (estado: unknown): boolean => {
    const k = sinTildes(String(estado ?? "")).trim().toLowerCase();
    return k === "" || k === "bueno"; // sin estado = Bueno (como lo trata el resto del servidor)
};

/** Acepta la lista o su JSON (así llegan en la entrega y el checklist); cualquier otra cosa es una lista vacía. */
export function parseArticulos(v: unknown): any[] {
    if (Array.isArray(v)) return v;
    if (typeof v === "string" && v.trim()) {
        try {
            const p = JSON.parse(v);
            return Array.isArray(p) ? p : [];
        } catch {
            return [];
        }
    }
    return [];
}

const num = (v: unknown): number | null => {
    if (v == null || (typeof v === "string" && v.trim() === "")) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

/**
 * Qué artículos están en mal estado y cuáles con faltante.
 *  - Mal estado: `estado` distinto de «Bueno» (sin estado cuenta como Bueno).
 *  - Faltante: hay cantidad requerida (mayor que 0) y una cantidad real informada MENOR. Sin cantidad real (no se contó) o sin cantidad requerida
 *    no se acusa nada: un artículo sin revisar no es un faltante.
 * Un mismo artículo puede salir en las dos listas (por ejemplo «No está», con 0 de 2).
 */
export function evaluarInventario(articulos: unknown): ResultadoInventario {
    const out: ResultadoInventario = { estado: [], faltante: [] };
    for (const a of parseArticulos(articulos)) {
        if (!a || typeof a !== "object") continue;
        const requerida = num(a.cantidad_necesaria ?? a.cantidad_requerida) ?? 0;
        const real = num(a.cantidad_real);
        const h: Hallazgo = { id: num(a.id) ?? undefined, nombre: String(a.nombre ?? "").trim() || "Artículo", tipo: String(a.tipo ?? "").trim(), estado: String(a.estado ?? "").trim() || "Bueno", requerida, real, observaciones: String(a.observaciones ?? "").trim() };
        if (!esBueno(a.estado)) out.estado.push(h);
        if (requerida > 0 && real != null && real < requerida) out.faltante.push(h);
    }
    return out;
}

const MAX_LISTADOS = 30;

/** Texto del PNC: qué se detectó y la lista de artículos (hasta 30, con «y N más»). */
export function descripcionInventario(regla: "INV_ESTADO" | "INV_FALTANTE", hallazgos: readonly Hallazgo[]): string {
    const lineas = hallazgos.slice(0, MAX_LISTADOS).map((h) => {
        if (regla === "INV_ESTADO") return `- ${h.nombre}: estado ${h.estado}${h.observaciones ? ` (${h.observaciones.slice(0, 200)})` : ""}`;
        return `- ${h.nombre}: ${h.real ?? 0} de ${h.requerida} unidades`;
    });
    const resto = hallazgos.length - lineas.length;
    const titulo = regla === "INV_ESTADO" ? "Se detectaron artículos del inventario del puesto en mal estado:" : "Se detectaron artículos del inventario del puesto con faltante (cantidad menor que la del contrato):";
    return [titulo, ...lineas, ...(resto > 0 ? [`… y ${resto} más.`] : [])].join("\n");
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** «Entrega de puesto #1234 · 25 nov 06:10». `fechaPared` es la hora de pared de Costa Rica guardada en un campo UTC (se leen los getters UTC). */
export function textoRegistro(etiqueta: string, id: number, fechaPared?: Date | null): string {
    const base = `${etiqueta} #${id}`;
    if (!fechaPared || Number.isNaN(fechaPared.getTime())) return base;
    const p = (n: number) => String(n).padStart(2, "0");
    return `${base} · ${fechaPared.getUTCDate()} ${MESES[fechaPared.getUTCMonth()]} ${p(fechaPared.getUTCHours())}:${p(fechaPared.getUTCMinutes())}`;
}

export type PncInventarioInput = {
    /** El registro donde se revisó el inventario (la evidencia). */
    registro: { tabla: string; id: number; texto?: string | null };
    puestoId: number;
    personaOrigino?: string | null;
    empleadoId?: number;
    horaAccionMs?: number;
    /** La lista de artículos revisada (o su JSON). */
    articulos: unknown;
};
export type ResultadoPncInventario = { estado?: ResultadoPnc; faltante?: ResultadoPnc };

/** Evalúa el inventario y registra un PNC por regla que aplique. Nunca lanza. Sin hallazgos no hace nada. */
export async function pncDeInventario(deps: PncAutoDeps, input: PncInventarioInput): Promise<ResultadoPncInventario> {
    const out: ResultadoPncInventario = {};
    try {
        const h = evaluarInventario(input.articulos);
        const base = { registro: input.registro, puestoId: input.puestoId, personaOrigino: input.personaOrigino, empleadoId: input.empleadoId, horaAccionMs: input.horaAccionMs };
        // Los mantenimientos de los artículos señalados: el PNC los lleva para actualizarse cuando se les registre la acción o la fecha de solución.
        const mantenimientosDe = async (hs: readonly Hallazgo[]): Promise<number[]> => {
            const arts = hs.filter((x) => x.id && x.tipo).map((x) => ({ id: Number(x.id), tipo: x.tipo }));
            return deps.mantenimientosDeArticulos && arts.length ? await deps.mantenimientosDeArticulos(arts).catch(() => []) : [];
        };
        if (h.estado.length) out.estado = await crearPncAutomatico(deps, { ...base, regla: "INV_ESTADO", descripcion: descripcionInventario("INV_ESTADO", h.estado), mantenimientoIds: await mantenimientosDe(h.estado) });
        if (h.faltante.length) out.faltante = await crearPncAutomatico(deps, { ...base, regla: "INV_FALTANTE", descripcion: descripcionInventario("INV_FALTANTE", h.faltante), mantenimientoIds: await mantenimientosDe(h.faltante) });
    } catch (e) {
        console.error(`[pnc-auto] inventario: ${REGLAS_PNC.INV_ESTADO} / ${REGLAS_PNC.INV_FALTANTE}`, e instanceof Error ? e.message : e);
    }
    return out;
}
