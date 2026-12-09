import {
    CONFIG_PNC_DEFECTO,
    PERSONA_SISTEMA_PNC,
    REGLAS_PNC,
    claveUnicaPnc,
    esReglaPnc,
    tipoServicioDeRegla,
    type ConfigPnc,
    type ReglaPnc,
} from "./reglas";

/**
 * Registra un Producto no conforme AUTOMÁTICO (#230). Base común de las reglas: inventario en mal estado o con faltante, tardía y salida anticipada sin
 * relevo, puestos no cubiertos, supervisiones fuera de frecuencia y rondas omitidas.
 *
 *  - Un PNC por registro que lo causa (un inventario con varios artículos = un PNC que los lista en la descripción).
 *  - No se crea otro de la misma regla y el mismo registro mientras haya uno abierto; la clave única (regla + registro + día) lo respalda en la base.
 *  - «Sistema MonitoreApp» es quien lo identificó; nace `abierto`, sin fecha de solución ni firma del responsable.
 *  - Avisa por push a Administrativo y Supervisor de la sucursal (`pnc_auto_notificar`).
 *  - NUNCA lanza: lo llaman flujos críticos (marcado, entrega de puesto…) y un fallo aquí no debe impedirlos. Devuelve qué pasó.
 * Las dependencias (base de datos, avisos, reloj) se inyectan para probar el comportamiento de verdad sin base ni red (ver `pncAutomaticoDeps.ts`).
 */

export type UbicacionPuesto = { cliente: number; corpo: number; empresa: number; division: number; contrato: number };

export type PncAutoDeps = {
    /** Hoy en Costa Rica, `YYYY-MM-DD`. */
    hoy: () => string;
    /** Ubicación del puesto en la estructura; null si no se puede resolver. */
    ubicacionDePuesto: (puestoId: number) => Promise<UbicacionPuesto | null>;
    /** Un PNC de la misma regla y el mismo registro que siga abierto (abierto o en análisis). */
    buscarAbierto: (regla: ReglaPnc, tabla: string, registroId: number) => Promise<{ id: number } | null>;
    buscarPorClave: (clave: string) => Promise<{ id: number } | null>;
    crear: (data: Record<string, unknown>) => Promise<{ id: number }>;
    config: () => Promise<ConfigPnc>;
    notificar: (aviso: { corpoId: number; titulo: string; descripcion: string }) => Promise<void>;
    /** «Puesto NOMBRE (COD) · Empleado NOMBRE (Cédula X)» para el aviso; null si no se puede resolver. Opcional: sin esto el aviso no trae el turno. */
    describirTurno?: (p: { puestoId: number; empleadoId?: number }) => Promise<string | null>;
    /** Id del empleado ejecutivo de cuenta de la sucursal (el mismo criterio de las solicitudes de permiso); null si no tiene. Opcional. */
    ejecutivoDeSucursal?: (corpoId: number) => Promise<number | null>;
    /** Ids de los mantenimientos abiertos (sin fecha de solución) más recientes de esos artículos (`tipo`: Plan o Asignado). Opcional. */
    mantenimientosDeArticulos?: (articulos: { id: number; tipo: string }[]) => Promise<number[]>;
    /** Convierte un instante real a hora de pared de Costa Rica (campos UTC). Sin esto se guarda el instante tal cual. */
    aPared?: (ms: number) => Date;
    /** Dónde dejar constancia de un fallo (por defecto, la consola del servidor). */
    registrarError?: (mensaje: string, error?: unknown) => void;
};

export type CrearPncInput = {
    regla: ReglaPnc;
    /** El registro que causó el PNC (la evidencia): su tabla, su id y un texto legible, por ejemplo «Entrega de puesto #1234 · 25 nov 06:10». */
    registro: { tabla: string; id: number; texto?: string | null };
    puestoId: number;
    /** Empleado cuyo evento originó el PNC («código - nombre»); queda como `persona_origino_pnc`. */
    personaOrigino?: string | null;
    /** Id del empleado que originó el PNC (fijo o quien reemplaza): el aviso lo muestra con su cédula. */
    empleadoId?: number;
    /** Hora real (ms desde 1970, instante UTC) en que ocurrió la acción (`hora_accion` del dispositivo). Si falta se usa el momento de crear el PNC. */
    horaAccionMs?: number;
    /** Ids de los registros de mantenimiento (`c_articulo_mantenimiento`) que originaron el PNC: al completarse su acción o fecha de solución, el PNC se actualiza. */
    mantenimientoIds?: number[];
    /** Qué pasó (se escribe tal cual; en inventarios, la lista de artículos). */
    descripcion: string;
    /** Día (`YYYY-MM-DD`) de la clave única. Por defecto, hoy; una revisión que repite la evaluación pasa el día del registro para no volver a crear un PNC ya cerrado. */
    dia?: string;
};

export type ResultadoPnc =
    | { status: "creado"; id: number }
    | { status: "duplicado"; id: number }
    | { status: "invalido"; motivo: string }
    | { status: "error"; motivo: string };

const MAX_DESCRIPCION = 8000;
const MAX_REGISTRO_TEXTO = 255;
const MAX_TABLA = 60;
const ent = (v: unknown): number => (Number.isInteger(Number(v)) ? Number(v) : NaN);

export async function crearPncAutomatico(deps: PncAutoDeps, input: CrearPncInput): Promise<ResultadoPnc> {
    const reportar = deps.registrarError ?? ((m: string, e?: unknown) => console.error(`[pnc-auto] ${m}`, e instanceof Error ? e.message : (e ?? "")));
    try {
        if (!esReglaPnc(input?.regla)) return { status: "invalido", motivo: "regla desconocida" };
        const tabla = String(input.registro?.tabla ?? "").trim();
        const registroId = ent(input.registro?.id);
        const puestoId = ent(input.puestoId);
        const descripcion = String(input.descripcion ?? "").trim();
        if (!tabla || tabla.length > MAX_TABLA) return { status: "invalido", motivo: "tabla del registro inválida" };
        if (!(registroId > 0)) return { status: "invalido", motivo: "id del registro inválido" };
        if (!(puestoId > 0)) return { status: "invalido", motivo: "puesto inválido" };
        if (!descripcion) return { status: "invalido", motivo: "la descripción es obligatoria" };
        const regla = input.regla;

        const clave = claveUnicaPnc(regla, tabla, registroId, /^\d{4}-\d{2}-\d{2}$/.test(String(input.dia ?? "")) ? String(input.dia) : deps.hoy());
        const existente = (await deps.buscarAbierto(regla, tabla, registroId)) ?? (await deps.buscarPorClave(clave));
        if (existente) return { status: "duplicado", id: Number(existente.id) };

        const u = await deps.ubicacionDePuesto(puestoId);
        if (!u || ![u.cliente, u.corpo, u.empresa, u.division, u.contrato].every((n) => Number(n) > 0)) return { status: "invalido", motivo: "no se pudo ubicar el puesto en la estructura" };

        const cfg = await deps.config().catch(() => CONFIG_PNC_DEFECTO);
        const texto = String(input.registro?.texto ?? "").trim().slice(0, MAX_REGISTRO_TEXTO) || null;
        // La hora real: la de la acción si el dispositivo la mandó; si no, ahora. Se guarda como hora de pared de Costa Rica, igual que el PNC manual.
        const horaReal = Number.isFinite(Number(input.horaAccionMs)) && Number(input.horaAccionMs) > 0 ? Number(input.horaAccionMs) : Date.now();
        const ejecutivo = deps.ejecutivoDeSucursal ? await deps.ejecutivoDeSucursal(u.corpo).catch(() => null) : null;
        const mantIds = [...new Set((input.mantenimientoIds ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
        const mantenimientoIds = mantIds.length ? `,${mantIds.join(",")},`.slice(0, 500) : null;
        let creado: { id: number };
        try {
            creado = await deps.crear({
                cliente_id: u.cliente,
                corpo_id: u.corpo,
                empresa_id: u.empresa,
                division_id: u.division,
                contrato_id: u.contrato,
                puesto_id: puestoId,
                fecha_identificacion: `${deps.hoy()}T00:00:00.000Z`,
                responsable_cuenta: null,
                tipo_servicio_no_conforme: tipoServicioDeRegla(regla, cfg),
                persona_identifico_pnc: PERSONA_SISTEMA_PNC,
                persona_origino_pnc: String(input.personaOrigino ?? "").trim().slice(0, 255) || null,
                descripcion: descripcion.slice(0, MAX_DESCRIPCION),
                accion_implementada: null,
                responsable_aprobar: null,
                fecha_solucion: null,
                firma_responsable: null,
                created_by: "0",
                created_at: deps.aPared ? deps.aPared(horaReal).toISOString() : new Date(horaReal).toISOString(),
                origen: "automatico",
                regla,
                registro_tabla: tabla,
                registro_id: registroId,
                registro_origen: texto,
                estado: "abierto",
                clave_unica: clave,
                ejecutivo_cuenta: ejecutivo && ejecutivo > 0 ? ejecutivo : null,
                mantenimiento_ids: mantenimientoIds,
            });
        } catch (e) {
            // Una carrera: otra ejecución lo creó entre la búsqueda y la escritura (la clave única lo impide). No es un error.
            const ya = await deps.buscarPorClave(clave).catch(() => null);
            if (ya) return { status: "duplicado", id: Number(ya.id) };
            throw e;
        }

        if (cfg.notificar) {
            try {
                const turno = deps.describirTurno ? await deps.describirTurno({ puestoId, empleadoId: Number(input.empleadoId) > 0 ? Number(input.empleadoId) : undefined }).catch(() => null) : null;
                await deps.notificar({ corpoId: u.corpo, titulo: "Producto no conforme automático", descripcion: `${REGLAS_PNC[regla]}${texto ? `: ${texto}` : ""}${turno ? `\n${turno}` : ""}` });
            } catch (e) {
                reportar("el PNC se creó pero no se pudo avisar", e);
            }
        }
        return { status: "creado", id: Number(creado.id) };
    } catch (e) {
        reportar(`no se pudo crear el PNC (${input?.regla})`, e);
        return { status: "error", motivo: e instanceof Error ? e.message : "error desconocido" };
    }
}
