import type { NextRequest } from "next/server";
import { ocurreEnDia } from "../actividadFrecuencia";
import { actividadAplicaAlTurno, loadTiposTurnoByActividad } from "../actividadTipoTurno";
import { callDynamicPrisma } from "../callDynamicPrisma";
import { esCuandoAplica, finVigenciaCuandoAplica, vigenteCuandoAplica } from "../frecuenciaCuandoAplica";
import { ensureEjecucion } from "./ejecucion";
import { prisma } from "../prismaClient";
import { horaDePared } from "../horaAccion";
import { tipoFormulario, tiposEquivalentes } from "./tiposFormulario";

/**
 * Al guardar un formulario, cumple las actividades de ese tipo que le tocan al puesto y turno de la marca (#240). Solo se marca LA ocurrencia de ese turno
 * (no el cierre masivo de pendientes del marcado a mano) y se guarda el enlace al registro. Nunca lanza: el formulario ya se guardó y no debe fallar por esto.
 */
type Marca = { id: number; plaza_id: number | null; puesto_id: number | null; fecha: Date | string; tipo_turno: string | null; hora_entrada_digitada: Date | string | null };

const dia = (v: Date | string): string => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

/** ¿Le toca esta actividad al día de la marca? («Cuando aplica» siempre que esté vigente.) */
export function leTocaAlDia(a: { frecuencia: string; fecha_inicio: Date | string; fecha_fin?: Date | string | null }, fecha: Date | string): boolean {
    const d = dia(fecha);
    if (esCuandoAplica(a.frecuencia)) {
        const f = (v: Date | string) => new Date(`${dia(v)}T00:00:00.000Z`);
        return vigenteCuandoAplica(f(a.fecha_inicio), f(fecha), finVigenciaCuandoAplica(a.frecuencia, a.fecha_fin ? f(a.fecha_fin) : null));
    }
    return ocurreEnDia({ fechaInicio: a.fecha_inicio, fechaFin: a.fecha_fin ?? null, frecuencia: a.frecuencia, dia: d });
}

/**
 * El turno (marca) de la persona en un instante: la marca donde es titular o reemplazo, con ingreso digitado antes y sin salida (o con salida posterior).
 * `instante` va en hora de pared de Costa Rica (como se guardan las marcas). Sirve cuando el formulario no trae `marca_id`.
 */
export async function marcaDelActor(empleadoId: number, instante: Date): Promise<number | null> {
    if (!Number.isFinite(empleadoId) || empleadoId <= 0) return null;
    const marca = await prisma.c_marca_dia.findFirst({
        where: {
            AND: [
                { OR: [{ empleadoFijo_id: empleadoId }, { empleadoReemplaza_id: empleadoId }] },
                { hora_entrada_digitada: { lte: instante } },
                { OR: [{ hora_salida_digitada: null }, { hora_salida_digitada: { gte: instante } }] },
            ],
        },
        orderBy: { hora_entrada_digitada: "desc" },
        select: { id: true },
    });
    if (marca) return marca.id;
    // Respaldo: el formulario se guardó justo después de marcar la salida (o la salida quedó antes por el desfase del reloj): la última marca del mismo día.
    const dia = new Date(Date.UTC(instante.getUTCFullYear(), instante.getUTCMonth(), instante.getUTCDate()));
    const delDia = await prisma.c_marca_dia.findFirst({
        where: { AND: [{ OR: [{ empleadoFijo_id: empleadoId }, { empleadoReemplaza_id: empleadoId }] }, { fecha: dia }, { hora_entrada_digitada: { lte: instante } }] },
        orderBy: { hora_entrada_digitada: "desc" },
        select: { id: true },
    });
    return delDia?.id ?? null;
}

/**
 * Atajo para las rutas de los formularios: cumple las actividades de ese tipo con el turno de `marca_id` (si el formulario lo trae) o, si no, el de la persona
 * que guarda a la hora de la acción (`hora_accion`, la que manda la app cuando sincroniza después). Nunca lanza.
 */
export async function cumplirDesdeRuta(
    req: NextRequest,
    payload: { id?: unknown } | null | undefined,
    p: { tipo: string; tabla: string; registroId: number | string | null | undefined; marcaId?: unknown; horaAccion?: unknown },
): Promise<number> {
    try {
        const actorId = Number(payload?.id);
        const registroId = Number(p.registroId);
        let marcaId = Number.parseInt(String(p.marcaId ?? ""), 10);
        if (!Number.isFinite(marcaId) || marcaId <= 0) {
            const accion = p.horaAccion != null && String(p.horaAccion).trim() ? new Date(p.horaAccion as string) : null;
            const instante = horaDePared(accion && !isNaN(accion.getTime()) ? accion : null, new Date());
            marcaId = (await marcaDelActor(actorId, instante)) ?? 0;
        }
        if (!marcaId) {
            console.warn(`[actividades] ${p.tipo}: no se encontró el turno de la persona ${actorId} (el formulario no trajo marca_id y no tiene una marca con ingreso en ese momento)`);
            return 0;
        }
        return await cumplirActividadesPorFormulario(req, {
            tipo: p.tipo, marcaId, tabla: p.tabla, registroId: Number.isFinite(registroId) ? registroId : null, actorId: Number.isFinite(actorId) ? actorId : null,
        });
    } catch (e) {
        console.warn("[actividades] no se pudo cumplir por formulario:", e instanceof Error ? e.message : e);
        return 0;
    }
}

export async function cumplirActividadesPorFormulario(
    req: NextRequest,
    p: { tipo: string; marcaId: number | null | undefined; tabla: string; registroId: number | null | undefined; actorId?: number | null; ahora?: Date },
): Promise<number> {
    try {
        const log = (m: string) => console.warn(`[actividades] ${p.tipo} (marca ${p.marcaId}): ${m}`);
        if (!tipoFormulario(p.tipo) || !p.marcaId) return 0;
        const marca = (await prisma.c_marca_dia.findUnique({ where: { id: p.marcaId } })) as Marca | null;
        if (!marca?.plaza_id || !marca.puesto_id) { log("la marca no tiene plaza o puesto"); return 0; }

        const aps = await callDynamicPrisma({ req, data: { action: "GET", table: "e_actividades_puesto", operation: "findMany", where: { puesto_id: marca.puesto_id } } });
        const apList: any[] = Array.isArray(aps) ? aps : [];
        const actividadIds = [...new Set(apList.map((x) => Number(x.actividad_id)).filter(Boolean))];
        if (!actividadIds.length) { log(`el puesto ${marca.puesto_id} no tiene actividades asignadas`); return 0; }
        const acts = await callDynamicPrisma({ req, data: { action: "GET", table: "e_actividades", operation: "findMany", where: { id: { in: actividadIds }, tipo_formulario: { in: tiposEquivalentes(p.tipo) } } } });
        const actById = new Map<number, any>((Array.isArray(acts) ? acts : []).map((a: any) => [Number(a.id), a]));
        if (!actById.size) { log(`ninguna actividad del puesto ${marca.puesto_id} es de este formulario`); return 0; }
        const tipos = await loadTiposTurnoByActividad(req, [...actById.keys()]);

        // Hora de pared de Costa Rica, como el resto de las ejecuciones (si no, la fila quedaría fuera de la ventana del turno de `getActivities`).
        const ahora = horaDePared(null, p.ahora ?? new Date()).toISOString();
        const inicioTurno = marca.hora_entrada_digitada ? new Date(marca.hora_entrada_digitada).toISOString() : null;
        let cumplidas = 0;
        for (const ap of apList) {
            const a = actById.get(Number(ap.actividad_id));
            if (!a) continue;
            if (!actividadAplicaAlTurno(tipos.get(Number(a.id)) ?? [], a.tipo_turno, marca.tipo_turno)) { log(`la actividad ${a.id} no aplica al tipo de turno «${marca.tipo_turno}» (tiene ${(tipos.get(Number(a.id)) ?? [a.tipo_turno]).join(",")})`); continue; }
            if (!leTocaAlDia(a, marca.fecha)) { log(`la actividad ${a.id} no está vigente el ${dia(marca.fecha)} (inicio ${dia(a.fecha_inicio)}, fin ${a.fecha_fin ? dia(a.fecha_fin) : "sin fin"})`); continue; }
            const cuandoAplica = esCuandoAplica(a.frecuencia);

            // Ejecución de ESTE turno: la abierta de «cuando aplica», o la creada desde el ingreso. Si ya está marcada en este turno, no se vuelve a marcar.
            const fila = await ensureEjecucion(req, { actividadPuestoId: ap.id, plazaId: marca.plaza_id, cuandoAplica, desde: inicioTurno, ahora });
            if (fila?.marcada) continue;
            if (!fila?.id) continue;
            await callDynamicPrisma({
                req,
                data: {
                    action: "UPDATE", table: "e_actividades_puesto_plaza", where: { id: fila.id }, returning: false,
                    data: { marcada: true, bitacora: "Cumplida al guardar el formulario", updated_at: ahora, marca_id: marca.id, marcada_por: p.actorId ?? null, marcada_at: ahora, registro_tabla: p.tabla, registro_id: p.registroId ?? null },
                },
            });
            cumplidas++;
        }
        return cumplidas;
    } catch (e) {
        console.warn("[actividades] no se pudo cumplir por formulario:", e instanceof Error ? e.message : e);
        return 0;
    }
}
