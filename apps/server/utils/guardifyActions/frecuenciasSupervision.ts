import { NIVELES_FRECUENCIA, PERIODOS_FRECUENCIA, type NivelFrecuencia, type PeriodoFrecuencia } from "../supervision/frecuencia";
import { fail, type ActionEnv, type ActionHttp } from "./env";
import { INVENTARIO_MAX_FILAS, resumenDe, type ResultadoFila, type ResumenCarga } from "./inventario";

/**
 * Carga masiva de FRECUENCIAS DE SUPERVISIÓN para Guardify (#235 y #237): `POST /api/guardify/actions/imports/frecuencias-supervision`, con el mismo contrato que
 * las demás cargas (`modo: "validar" | "aplicar"`, `Idempotency-Key` en «aplicar», resultado por fila). Escribe en `n_frecuencia_supervision`; no usa Planillas.
 *
 * Una fila es UNA REGLA: cuántas supervisiones (checklist de supervisión) debe recibir cada puesto por periodo, para un contrato, una sucursal o un puesto.
 * Columnas: `nivel` (`contrato`, `sucursal` o `puesto`), `codigo` (el número de contrato, el número de sucursal o el código del puesto), `periodo` (`semanal` o
 * `mensual`), `cantidad` (por puesto y por periodo, entero mayor que 0), `tolerancia` (opcional, cuántas pueden faltar sin acusar; por defecto 0) y `activo`
 * (opcional, `no` apaga la regla; por defecto `sí`).
 *
 * Es CONFIGURACIÓN, no registros: hay una sola regla por nivel y referencia, así que una fila para una regla que ya existe la ACTUALIZA si cambió (sale como
 * «creada» con el motivo «se actualizó») y se omite si es igual. Si alguna fila tiene errores no se escribe nada y cada fila dice qué pasó.
 */
export const FRECUENCIAS_MAX_FILAS = INVENTARIO_MAX_FILAS;

export type FilaFrecuencia = { nivel: NivelFrecuencia; codigo: string; periodo: PeriodoFrecuencia; cantidad: number; tolerancia: number; activo: boolean };

const limpio = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const minuscula = (v: unknown) => limpio(v).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const SI = new Set(["si", "s", "true", "1", "yes", "y"]);
const NO = new Set(["no", "n", "false", "0"]);

export function parseFilaFrecuencia(raw: unknown): { ok: true; fila: FilaFrecuencia } | { ok: false; motivo: string } {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const nivel = minuscula(r.nivel) as NivelFrecuencia;
    if (!(NIVELES_FRECUENCIA as readonly string[]).includes(nivel)) return { ok: false, motivo: `El nivel «${limpio(r.nivel)}» no existe (use ${NIVELES_FRECUENCIA.join(", ")}).` };
    const codigo = limpio(r.codigo);
    if (!codigo) return { ok: false, motivo: "Falta el código (número de contrato, número de sucursal o código del puesto)." };
    if (codigo.length > 60) return { ok: false, motivo: "El código es demasiado largo." };
    const periodo = minuscula(r.periodo) as PeriodoFrecuencia;
    if (!(PERIODOS_FRECUENCIA as readonly string[]).includes(periodo)) return { ok: false, motivo: `El periodo «${limpio(r.periodo)}» no existe (use ${PERIODOS_FRECUENCIA.join(" o ")}).` };
    const cantidad = Number(limpio(r.cantidad));
    if (!Number.isInteger(cantidad) || cantidad <= 0) return { ok: false, motivo: "La cantidad debe ser un número entero mayor que 0." };
    const tolRaw = limpio(r.tolerancia);
    const tolerancia = tolRaw === "" ? 0 : Number(tolRaw);
    if (!Number.isInteger(tolerancia) || tolerancia < 0) return { ok: false, motivo: "La tolerancia debe ser un número entero de 0 o más." };
    if (tolerancia > cantidad) return { ok: false, motivo: "La tolerancia no puede ser mayor que la cantidad." };
    const act = minuscula(r.activo);
    if (act !== "" && !SI.has(act) && !NO.has(act)) return { ok: false, motivo: "«activo» debe ser sí o no." };
    return { ok: true, fila: { nivel, codigo, periodo, cantidad, tolerancia, activo: act === "" || SI.has(act) } };
}

type ReglaExistente = { id: number; nivel: string; referencia_id: number; periodo: string; cantidad: number; tolerancia: number; activo: boolean };
export type AccionFrecuencia = { fila: number; nivel: NivelFrecuencia; referenciaId: number; datos: FilaFrecuencia; existente: ReglaExistente | null };

export type PlanFrecuencias =
    | { kind: "invalid"; message: string; errors: string[]; filas: ResultadoFila[] }
    | { kind: "ok"; acciones: AccionFrecuencia[]; filas: ResultadoFila[] };

const igual = (e: ReglaExistente, f: FilaFrecuencia) => e.periodo === f.periodo && Number(e.cantidad) === f.cantidad && Number(e.tolerancia) === f.tolerancia && Boolean(e.activo) === f.activo;

/** Valida y planifica la carga: qué reglas se crearían, cuáles se actualizarían y cuáles se omiten, fila por fila. No escribe nada. */
export async function planificarCargaFrecuencias(env: ActionEnv, filasRaw: unknown): Promise<PlanFrecuencias> {
    if (!Array.isArray(filasRaw) || filasRaw.length === 0) return { kind: "invalid", message: "Debe indicar al menos una fila.", errors: [], filas: [] };
    const total = filasRaw.length;
    const motivos = new Map<number, string>();
    const errores: string[] = [];
    const marcar = (fila: number, motivo: string) => {
        errores.push(`Fila ${fila}: ${motivo}`);
        if (!motivos.has(fila)) motivos.set(fila, motivo);
    };

    const parsed: { fila: number; f: FilaFrecuencia }[] = [];
    for (let i = 0; i < total; i++) {
        const r = parseFilaFrecuencia(filasRaw[i]);
        if (!r.ok) marcar(i + 1, r.motivo);
        else parsed.push({ fila: i + 1, f: r.fila });
    }

    // El código → id de cada nivel. Un código puede repetirse (p. ej. varios contratos comparten el número del convenio marco): ese código es
    // AMBIGUO y no se adivina cuál es; antes la búsqueda se quedaba con el último y la regla caía en un contrato al azar. Las estructuras
    // eliminadas (`deleted`) no cuentan.
    type Busqueda = { ids: Map<string, number>; ambiguos: Map<string, number> };
    const buscar = async (nivel: NivelFrecuencia, codigos: string[]): Promise<Busqueda> => {
        const out: Busqueda = { ids: new Map(), ambiguos: new Map() };
        if (codigos.length === 0) return out;
        const tabla = nivel === "puesto" ? "e_estructura_puesto" : nivel === "sucursal" ? "e_estructura_sucursal" : "e_estructura_contrato";
        const campo = nivel === "puesto" ? "codigo" : nivel === "sucursal" ? "nro_sucursal" : "nro_contrato";
        const rows: any[] = await (env.prisma as any)[tabla].findMany({ where: { [campo]: { in: codigos }, deleted: null }, select: { id: true, [campo]: true } });
        const cuantas = new Map<string, Set<number>>();
        for (const x of rows) {
            const c = limpio(x[campo]);
            if (!c) continue;
            if (!cuantas.has(c)) cuantas.set(c, new Set());
            cuantas.get(c)!.add(Number(x.id));
        }
        for (const [c, ids] of cuantas) {
            if (ids.size > 1) out.ambiguos.set(c, ids.size);
            else out.ids.set(c, [...ids][0]!);
        }
        return out;
    };
    const busquedas: Record<NivelFrecuencia, Busqueda> = {
        puesto: { ids: new Map(), ambiguos: new Map() },
        sucursal: { ids: new Map(), ambiguos: new Map() },
        contrato: { ids: new Map(), ambiguos: new Map() },
    };
    for (const nivel of NIVELES_FRECUENCIA) busquedas[nivel] = await buscar(nivel, [...new Set(parsed.filter((p) => p.f.nivel === nivel).map((p) => p.f.codigo))]);
    const porNivel: Record<NivelFrecuencia, Map<string, number>> = { puesto: busquedas.puesto.ids, sucursal: busquedas.sucursal.ids, contrato: busquedas.contrato.ids };
    for (const { fila, f } of parsed) {
        const repetidos = busquedas[f.nivel].ambiguos.get(f.codigo);
        if (repetidos) {
            const alternativa = f.nivel === "contrato" ? "usa el número de la sucursal o el código del puesto" : f.nivel === "sucursal" ? "usa el código del puesto" : "revisa el código";
            marcar(fila, `El código «${f.codigo}» corresponde a ${repetidos} ${f.nivel === "puesto" ? "puestos" : f.nivel === "sucursal" ? "sucursales" : "contratos"}: es ambiguo y no se sabe a cuál aplicar la regla; ${alternativa}.`);
        } else if (!porNivel[f.nivel].has(f.codigo)) marcar(fila, `No existe ${f.nivel === "puesto" ? "el puesto" : f.nivel === "sucursal" ? "la sucursal" : "el contrato"} con código «${f.codigo}».`);
    }

    // Una sola regla por nivel y referencia: las repetidas deben traer lo mismo.
    const vistas = new Map<string, { fila: number; f: FilaFrecuencia }>();
    for (const { fila, f } of parsed) {
        if (motivos.has(fila)) continue;
        const k = `${f.nivel}|${porNivel[f.nivel].get(f.codigo)}`;
        const antes = vistas.get(k);
        if (!antes) vistas.set(k, { fila, f });
        else if (JSON.stringify(antes.f) !== JSON.stringify(f)) marcar(fila, `La regla de ${f.nivel} «${f.codigo}» ya viene en la fila ${antes.fila} con datos distintos: debe haber una sola regla por ${f.nivel}.`);
    }

    if (motivos.size > 0) {
        const filas: ResultadoFila[] = Array.from({ length: total }, (_, i) =>
            motivos.has(i + 1) ? { fila: i + 1, estado: "error" as const, motivo: motivos.get(i + 1)! } : { fila: i + 1, estado: "omitida" as const, motivo: "No se procesó: la carga tiene filas con errores y no se escribió nada." },
        );
        return { kind: "invalid", message: "La carga tiene filas con errores: no se guardó nada.", errors: errores, filas };
    }

    // Lo que ya existe.
    const existentes = new Map<string, ReglaExistente>();
    const rows = (await env.call({ action: "GET", table: "n_frecuencia_supervision", operation: "findMany", where: {} })) as any;
    for (const r of Array.isArray(rows) ? rows : []) existentes.set(`${limpio(r.nivel)}|${Number(r.referencia_id)}`, { id: Number(r.id), nivel: limpio(r.nivel), referencia_id: Number(r.referencia_id), periodo: limpio(r.periodo), cantidad: Number(r.cantidad), tolerancia: Number(r.tolerancia ?? 0), activo: r.activo !== false && r.activo !== 0 });

    const filas: ResultadoFila[] = Array.from({ length: total }, (_, i) => ({ fila: i + 1, estado: "omitida" as const, motivo: null }));
    const acciones: AccionFrecuencia[] = [];
    const hechas = new Set<string>();
    for (const { fila, f } of parsed) {
        const referenciaId = porNivel[f.nivel].get(f.codigo)!;
        const k = `${f.nivel}|${referenciaId}`;
        if (hechas.has(k)) {
            filas[fila - 1] = { fila, estado: "omitida", motivo: `Repetida en el archivo: la regla de ${f.nivel} «${f.codigo}» ya se incluyó.` };
            continue;
        }
        hechas.add(k);
        const existente = existentes.get(k) ?? null;
        if (existente && igual(existente, f)) {
            filas[fila - 1] = { fila, estado: "omitida", motivo: `Ya existe la regla de ${f.nivel} «${f.codigo}» con esos mismos datos.` };
            continue;
        }
        acciones.push({ fila, nivel: f.nivel, referenciaId, datos: f, existente });
        filas[fila - 1] = {
            fila,
            estado: "creada",
            motivo: existente ? `Se actualizó la regla existente (antes: ${existente.cantidad} ${existente.periodo}${existente.cantidad === 1 ? "" : "es"}, tolerancia ${existente.tolerancia}${existente.activo ? "" : ", apagada"}).` : null,
        };
    }
    return { kind: "ok", acciones, filas };
}

export type ResultadoCargaFrecuencias = {
    modo: "validar" | "aplicar";
    reglas: { creadas: number; actualizadas: number };
    filas: ResultadoFila[];
    resumen: ResumenCarga;
    mensaje: string;
};
export type CargaFrecuenciasResult = { ok: true; status: 200; body: ResultadoCargaFrecuencias } | Extract<ActionHttp, { ok: false }>;

/** `validar` dice qué se crearía y actualizaría sin escribir; `aplicar` lo guarda regla por regla (una que falle queda como error y las demás siguen). */
export async function cargarFrecuenciasSupervision(env: ActionEnv, input: { filas: unknown; modo: "validar" | "aplicar"; actorId: number }): Promise<CargaFrecuenciasResult> {
    const plan = await planificarCargaFrecuencias(env, input.filas);
    if (plan.kind === "invalid") {
        await env.report(400, plan.message);
        return fail(400, "invalid_request", plan.message, plan.errors, { filas: plan.filas, resumen: resumenDe(plan.filas) });
    }
    const filas = plan.filas.slice();
    let creadas = plan.acciones.filter((a) => !a.existente).length;
    let actualizadas = plan.acciones.length - creadas;
    if (input.modo === "aplicar") {
        creadas = 0;
        actualizadas = 0;
        const ahora = env.nowIso(null);
        for (const a of plan.acciones) {
            const datos = { periodo: a.datos.periodo, cantidad: a.datos.cantidad, tolerancia: a.datos.tolerancia, activo: a.datos.activo, updated_at: ahora };
            try {
                if (a.existente) {
                    await env.call({ action: "UPDATE", table: "n_frecuencia_supervision", operation: "update", where: { id: a.existente.id }, data: datos });
                    actualizadas++;
                } else {
                    await env.call({ action: "POST", table: "n_frecuencia_supervision", data: { ...datos, nivel: a.nivel, referencia_id: a.referenciaId, created_at: ahora, created_by: String(input.actorId) } });
                    creadas++;
                }
            } catch (e) {
                const motivo = `No se pudo guardar la regla: ${e instanceof Error ? e.message : String(e)}`;
                filas[a.fila - 1] = { fila: a.fila, estado: "error", motivo };
                await env.report(500, `Carga de frecuencias de Guardify: fila ${a.fila}: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
    }
    const resumen = resumenDe(filas);
    const verbo = input.modo === "aplicar" ? "Se guardaron" : "Se guardarían";
    return {
        ok: true,
        status: 200,
        body: {
            modo: input.modo,
            reglas: { creadas, actualizadas },
            filas,
            resumen,
            mensaje: `${verbo} ${creadas} regla(s) nueva(s) y ${actualizadas} actualizada(s); ${resumen.omitidas} fila(s) ${input.modo === "aplicar" ? "omitida(s)" : "se omitirían"} (ya existen igual o están repetidas)${resumen.errores > 0 ? ` y ${resumen.errores} con error` : ""}.`,
        },
    };
}
