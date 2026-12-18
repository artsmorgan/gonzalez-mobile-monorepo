import { crearPncAutomatico, type PncAutoDeps } from "./crearPncAutomatico";

/**
 * PNC automático «Ronda omitida o incompleta» (#241). Las rondas NO viven en MonitoreApp: son de Vigicontrol, la app de Guardify. Vigicontrol (o Guardify en su
 * nombre) manda aquí las rondas que NO se cumplieron y este servidor registra el PNC con la base de #230 (un PNC por ronda; repetir el envío no lo duplica).
 * MonitoreApp no calcula si una ronda se omitió: eso lo decide Vigicontrol con su programación (puntos, recorridos, frecuencia).
 *
 * Contrato propuesto (`POST /api/pnc-automatico/rondas`, llave `x-pnc-key`, hasta 500 rondas por envío):
 *   { "rondas": [ { "ronda_id": 1234, "puesto_id": 40, "estado": "omitida" | "incompleta" | "fuera_de_frecuencia",
 *                   "programada_para": "2026-12-01T22:00:00", "nombre": "Ronda perimetral", "detalle": "Faltaron 2 de 6 puntos" } ] }
 */
export const ESTADOS_RONDA = {
    omitida: "omitida",
    incompleta: "incompleta",
    fuera_de_frecuencia: "realizada fuera de la frecuencia establecida",
} as const;
export type EstadoRonda = keyof typeof ESTADOS_RONDA;

export const TABLA_RONDA_VIGICONTROL = "vigicontrol_ronda";
export const MAX_RONDAS_POR_ENVIO = 500;

export type RondaIncumplida = { ronda_id?: unknown; puesto_id?: unknown; estado?: unknown; programada_para?: unknown; nombre?: unknown; detalle?: unknown };

export type ResumenRondas = {
    recibidas: number;
    creados: number;
    duplicados: number;
    invalidos: { indice: number; motivo: string }[];
    errores: number;
};

const entero = (v: unknown): number => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : NaN);
const texto = (v: unknown, max: number): string => String(v ?? "").trim().slice(0, max);

/** `2026-12-01T22:00:00` → «1 dic 22:00» (sin convertir zona: la hora que manda Vigicontrol es la de pared de Costa Rica). */
function fechaLegible(iso: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(iso);
    if (!m) return iso;
    const meses = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
    return `${Number(m[3])} ${meses[Number(m[2]) - 1]}${m[4] ? ` ${m[4]}:${m[5]}` : ""}`;
}

/** Registra el PNC de cada ronda incumplida. No lanza: devuelve qué pasó con cada una. */
export async function pncDeRondas(deps: PncAutoDeps, rondas: unknown): Promise<ResumenRondas> {
    const resumen: ResumenRondas = { recibidas: 0, creados: 0, duplicados: 0, invalidos: [], errores: 0 };
    const lista = Array.isArray(rondas) ? (rondas as RondaIncumplida[]) : [];
    resumen.recibidas = lista.length;
    for (let i = 0; i < lista.length; i++) {
        const r = lista[i] ?? {};
        const rondaId = entero(r.ronda_id);
        const puestoId = entero(r.puesto_id);
        const estado = String(r.estado ?? "") as EstadoRonda;
        if (!(rondaId > 0)) { resumen.invalidos.push({ indice: i, motivo: "ronda_id inválido" }); continue; }
        if (!(puestoId > 0)) { resumen.invalidos.push({ indice: i, motivo: "puesto_id inválido" }); continue; }
        if (!Object.prototype.hasOwnProperty.call(ESTADOS_RONDA, estado)) { resumen.invalidos.push({ indice: i, motivo: "estado inválido (omitida, incompleta o fuera_de_frecuencia)" }); continue; }
        const programada = texto(r.programada_para, 40);
        const nombre = texto(r.nombre, 120);
        const detalle = texto(r.detalle, 500);
        const descripcion = `La ronda${nombre ? ` «${nombre}»` : ""}${programada ? ` programada para el ${fechaLegible(programada)}` : ""} quedó ${ESTADOS_RONDA[estado]}.${detalle ? ` ${detalle}` : ""}`;
        const dia = /^\d{4}-\d{2}-\d{2}/.test(programada) ? programada.slice(0, 10) : undefined;
        const res = await crearPncAutomatico(deps, {
            regla: "RONDA_OMITIDA",
            registro: { tabla: TABLA_RONDA_VIGICONTROL, id: rondaId, texto: `Ronda ${rondaId}${nombre ? ` · ${nombre}` : ""}${programada ? ` · ${fechaLegible(programada)}` : ""}` },
            puestoId,
            descripcion,
            dia,
        });
        if (res.status === "creado") resumen.creados++;
        else if (res.status === "duplicado") resumen.duplicados++;
        else if (res.status === "invalido") resumen.invalidos.push({ indice: i, motivo: res.motivo });
        else resumen.errores++;
    }
    return resumen;
}
