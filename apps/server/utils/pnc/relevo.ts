import { crearPncAutomatico, type PncAutoDeps, type ResultadoPnc } from "./crearPncAutomatico";
import { textoRegistro } from "./inventario";

/**
 * PNC automático «Tardía sin relevo» (#232): quien llega tarde a su turno y el puesto estuvo sin nadie.
 *
 * La tardía es la misma que ya genera `generar_tard` (entrada después del inicio más `monitoring_post_minutes`). Hay RELEVO si se cumple cualquiera de:
 *   1. la marca tiene reemplazo;
 *   2. la marca anterior de la MISMA plaza tiene la salida digitada igual o posterior a la hora de llegada (con la tolerancia `relevo_tolerancia_minutos`);
 *   3. hay una entrega de puesto registrada, antes de la llegada, que recibe esta marca o entrega la anterior.
 * Sin ninguno, se registra el PNC. Se evalúa al registrar la entrada. Una marca anterior que sigue sin salida digitada NO cuenta como relevo: no hay
 * evidencia de que el puesto estuviera cubierto. Módulo sin base de datos: se prueba en Node.
 */

export type MarcaAnterior = { id: number; salidaMs: number | null } | null;
export type MotivoRelevo = "reemplazo" | "marca_anterior" | "entrega";

export type EntradaRelevo = {
    /** Hora de llegada, como hora de pared de Costa Rica (ms), igual que están guardadas las marcas. */
    llegadaMs: number;
    toleranciaMin: number;
    tieneReemplazo: boolean;
    anterior: MarcaAnterior;
    hayEntrega: boolean;
};

const MIN = 60_000;

/** ¿Hubo relevo? Y por cuál motivo (el primero que se cumple). */
export function decidirRelevo(e: EntradaRelevo): { hayRelevo: boolean; motivo: MotivoRelevo | null } {
    if (e.tieneReemplazo) return { hayRelevo: true, motivo: "reemplazo" };
    const tol = Number.isFinite(e.toleranciaMin) && e.toleranciaMin > 0 ? Math.floor(e.toleranciaMin) : 0;
    if (e.anterior?.salidaMs != null && e.anterior.salidaMs >= e.llegadaMs - tol * MIN) return { hayRelevo: true, motivo: "marca_anterior" };
    if (e.hayEntrega) return { hayRelevo: true, motivo: "entrega" };
    return { hayRelevo: false, motivo: null };
}

const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
const minutosTexto = (n: number) => `${n} ${n === 1 ? "minuto" : "minutos"}`;

/** Qué pasó, en palabras: cuándo llegó, cuánto se tardó y por qué no se encontró relevo. */
export function descripcionTardiaSinRelevo(d: { persona?: string | null; llegadaMs: number; inicioMs: number | null; anterior: MarcaAnterior; toleranciaMin: number }): string {
    const quien = d.persona?.trim() || "El empleado";
    const tarde = d.inicioMs != null && d.llegadaMs > d.inicioMs ? ` (${minutosTexto(Math.round((d.llegadaMs - d.inicioMs) / MIN))} después del inicio de las ${hhmm(d.inicioMs)})` : "";
    const lineas = [`${quien} marcó su entrada a las ${hhmm(d.llegadaMs)} con una tardía${tarde} y no se encontró relevo del turno anterior.`];
    if (!d.anterior) lineas.push("No hay una marca anterior en la misma plaza.");
    else if (d.anterior.salidaMs == null) lineas.push(`La marca anterior de la plaza (#${d.anterior.id}) no tiene la salida registrada.`);
    else lineas.push(`La marca anterior de la plaza (#${d.anterior.id}) salió a las ${hhmm(d.anterior.salidaMs)}, antes de la llegada${d.toleranciaMin > 0 ? ` (tolerancia de ${minutosTexto(d.toleranciaMin)})` : ""}.`);
    lineas.push("Tampoco hay reemplazo en la marca ni una entrega de puesto registrada.");
    return lineas.join("\n");
}

export type RelevoDeps = {
    /** `relevo_tolerancia_minutos` (por defecto 0). */
    toleranciaMin: () => Promise<number>;
    /** La marca anterior de la misma plaza (con su salida digitada, en hora de pared); null si no hay. */
    marcaAnterior: (p: { plazaId: number; fecha: string; horaInicio: Date | null; excluirId: number }) => Promise<MarcaAnterior>;
    /** ¿Hay una entrega de puesto registrada hasta `hastaMs` que recibe esta marca o entrega la anterior? */
    hayEntregaDePuesto: (p: { puestoId: number; marcaId: number; anteriorId: number | null; hastaMs: number }) => Promise<boolean>;
};

export type TardiaSinRelevoInput = {
    marca: { id: number; plaza_id: number | null; puesto_id: number | null; fecha: Date | string; hora_inicio: Date | string | null; empleadoReemplaza_id: number | null };
    llegadaMs: number;
    /** «código - nombre» de quien llegó. */
    persona?: string | null;
    horaAccionMs?: number;
    /** Empleado que llegó (para el aviso con su cédula). Por defecto, el reemplazo de la marca. */
    empleadoId?: number;
};

const utc = (v: unknown): Date | null => {
    if (v == null || v === "") return null;
    const d = v instanceof Date ? v : new Date(typeof v === "string" && /^\d{2}:\d{2}/.test(v) ? `1970-01-01T${v}Z` : String(v));
    return Number.isNaN(d.getTime()) ? null : d;
};
const ymd = (v: unknown): string => utc(v)?.toISOString().slice(0, 10) ?? "";
function inicioMs(fecha: unknown, hora: unknown): number | null {
    const f = utc(fecha), h = utc(hora);
    return f && h ? Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate(), h.getUTCHours(), h.getUTCMinutes(), h.getUTCSeconds()) : null;
}

export type ResultadoTardia = ResultadoPnc | { status: "con_relevo"; motivo: MotivoRelevo };

/**
 * Evalúa el relevo de una entrada TARDÍA y, si no lo hubo, registra el PNC `TARDIA_SIN_RELEVO`. Quien llama debe invocarla solo cuando la entrada fue tardía.
 * Nunca lanza: lo llama el marcado de entrada.
 */
export async function pncTardiaSinRelevo(pnc: PncAutoDeps, relevo: RelevoDeps, input: TardiaSinRelevoInput): Promise<ResultadoTardia> {
    try {
        const m = input.marca;
        const puestoId = Number(m.puesto_id);
        if (!(Number(m.id) > 0) || !(puestoId > 0)) return { status: "invalido", motivo: "la marca no tiene puesto" };
        const toleranciaMin = await relevo.toleranciaMin().catch(() => 0);
        const plazaId = Number(m.plaza_id);
        const anterior = plazaId > 0 ? await relevo.marcaAnterior({ plazaId, fecha: ymd(m.fecha), horaInicio: utc(m.hora_inicio), excluirId: Number(m.id) }) : null;
        const tieneReemplazo = Number(m.empleadoReemplaza_id) > 0;
        // La entrega de puesto solo se consulta si hasta ahora no hay relevo (ahorra una consulta en el caso normal).
        const sinEntrega: EntradaRelevo = { llegadaMs: input.llegadaMs, toleranciaMin, tieneReemplazo, anterior, hayEntrega: false };
        let decision = decidirRelevo(sinEntrega);
        if (!decision.hayRelevo) {
            const hayEntrega = await relevo.hayEntregaDePuesto({ puestoId, marcaId: Number(m.id), anteriorId: anterior?.id ?? null, hastaMs: input.llegadaMs + toleranciaMin * MIN });
            decision = decidirRelevo({ ...sinEntrega, hayEntrega });
        }
        if (decision.hayRelevo) return { status: "con_relevo", motivo: decision.motivo! };

        return await crearPncAutomatico(pnc, {
            regla: "TARDIA_SIN_RELEVO",
            registro: { tabla: "c_marca_dia", id: Number(m.id), texto: textoRegistro("Marca de entrada", Number(m.id), new Date(input.llegadaMs)) },
            puestoId,
            personaOrigino: input.persona,
            empleadoId: Number(input.empleadoId) > 0 ? Number(input.empleadoId) : Number(m.empleadoReemplaza_id) > 0 ? Number(m.empleadoReemplaza_id) : undefined,
            horaAccionMs: input.horaAccionMs,
            descripcion: descripcionTardiaSinRelevo({ persona: input.persona, llegadaMs: input.llegadaMs, inicioMs: inicioMs(m.fecha, m.hora_inicio), anterior, toleranciaMin }),
        });
    } catch (e) {
        console.error("[pnc-auto] tardía sin relevo:", e instanceof Error ? e.message : e);
        return { status: "error", motivo: e instanceof Error ? e.message : "error desconocido" };
    }
}
