import type { NextRequest } from "next/server";
import { empleadoPorId } from "../proveedorDatos/personas";
import { sucursalPorId, puestoPorId } from "../proveedorDatos/estructura";
import { callDynamicPrisma } from "../callDynamicPrisma";
import { ubicacionTextos } from "../guardifyReports/enrich";
import { loadPuestoHierarchy } from "../guardifyReports/scope";
import { createReportPrismaClient } from "../reportDynamicPrisma";
import { calcularCumplimiento, cargarReglasFrecuencia } from "../supervision/cumplimiento";
import { marcaAnteriorDeLaPlaza, marcasConEntradaEnPuestos, marcasConRefuerzo, marcasConSalidaAnticipada, marcasRegistradasComoNoCubiertas, marcasSinEntrada } from "../proveedorDatos/marcas";
import { prisma } from "../prismaClient";
import { sendNotificationByRole } from "../sendNotification";
import { crearPncAutomatico, type CrearPncInput, type PncAutoDeps, type ResultadoPnc } from "./crearPncAutomatico";
import { pncDeInventario, type PncInventarioInput, type ResultadoPncInventario } from "./inventario";
import { VARIABLE_NO_CUBIERTO_FUENTE, VARIABLE_NO_CUBIERTO_TOLERANCIA, parseConfigNoCubierto, revisarPuestosNoCubiertos, type PuestoNoCubiertoDeps, type ResumenNoCubiertos } from "./puestoNoCubierto";
import { VARIABLE_SUPERVISION_PNC_ACTIVO, VARIABLE_SUPERVISION_PNC_EXCESO, parseConfigSupervisionPnc, revisarSupervisionesFueraDeFrecuencia, type ResumenSupervision, type SupervisionDeps } from "./supervisionFrecuencia";
import { pncTardiaSinRelevo, type RelevoDeps, type ResultadoTardia, type TardiaSinRelevoInput } from "./relevo";
import { ESPERA_RELEVO_DEFECTO_MIN, VARIABLE_RELEVO_ESPERA, revisarSalidasAnticipadas, type ResumenRevision, type SalidaAnticipadaDeps } from "./salidaAnticipada";
import { ESTADOS_PNC_ABIERTOS, parseConfigPnc, variablesPnc } from "./reglas";
import { aPared, hoyEnZona } from "../zonaHoraria";

/** Hoy en Costa Rica (`YYYY-MM-DD`). Costa Rica es UTC-6 todo el año, sin horario de verano. */
const hoyCostaRica = (): string => hoyEnZona();

/** Las dependencias reales de `crearPncAutomatico`: la base de la app vía `dynamic-api` (la tabla vive allí), la estructura por Prisma y el aviso push. */
export function pncAutomaticoDeps(req: NextRequest): PncAutoDeps {
    const dynamic = (data: Record<string, unknown>) => callDynamicPrisma({ req, data: data as any }) as Promise<any>;
    return {
        hoy: hoyCostaRica,
        aPared: (ms) => aPared(new Date(ms)),
        async ubicacionDePuesto(puestoId) {
            const h = (await loadPuestoHierarchy(prisma as any, [puestoId])).get(puestoId);
            if (!h) return null;
            return { cliente: Number(h.cliente), corpo: Number(h.corpo), empresa: Number(h.empresa), division: Number(h.division), contrato: Number(h.contrato) };
        },
        async buscarAbierto(regla, tabla, registroId) {
            const r = await dynamic({ action: "GET", table: "c_producto_no_conforme", operation: "findFirst", where: { regla, registro_tabla: tabla, registro_id: registroId, estado: { in: [...ESTADOS_PNC_ABIERTOS] } }, select: { id: true } });
            return r?.id ? { id: Number(r.id) } : null;
        },
        async buscarPorClave(clave) {
            const r = await dynamic({ action: "GET", table: "c_producto_no_conforme", operation: "findFirst", where: { clave_unica: clave }, select: { id: true } });
            return r?.id ? { id: Number(r.id) } : null;
        },
        async crear(data) {
            const r = await dynamic({ action: "POST", table: "c_producto_no_conforme", operation: "create", data });
            if (!r?.id) throw new Error("no se pudo crear el producto no conforme");
            return { id: Number(r.id) };
        },
        async config() {
            const rows = await dynamic({ action: "GET", table: "n_mobile_variables", operation: "findMany", where: { variable_name: { in: variablesPnc() } } });
            return parseConfigPnc(Array.isArray(rows) ? rows : []);
        },
        async ejecutivoDeSucursal(corpoId) {
            const s = await sucursalPorId(corpoId);
            const id = Number(s?.ejecutivoCuenta_id);
            return Number.isInteger(id) && id > 0 ? id : null;
        },
        async mantenimientosDeArticulos(articulos) {
            const esPlan = (t: string) => { const k = t.trim().toLowerCase(); return k === "plan" || k.includes("plan de"); };
            const plan = articulos.filter((a) => esPlan(a.tipo)).map((a) => a.id);
            const asignado = articulos.filter((a) => !esPlan(a.tipo)).map((a) => a.id);
            const or = [...(plan.length ? [{ articulo_plan_id: { in: plan } }] : []), ...(asignado.length ? [{ articulo_asignado_id: { in: asignado } }] : [])];
            if (!or.length) return [];
            const rows = await dynamic({ action: "GET", table: "c_articulo_mantenimiento", operation: "findMany", where: { OR: or, fecha_solucion: null }, select: { id: true, articulo_plan_id: true, articulo_asignado_id: true }, orderBy: { id: "desc" } });
            const visto = new Set<string>();
            const out: number[] = [];
            for (const r of Array.isArray(rows) ? rows : []) {
                const k = r.articulo_plan_id ? `p${r.articulo_plan_id}` : `a${r.articulo_asignado_id}`;
                if (visto.has(k)) continue; // solo el más reciente de cada artículo
                visto.add(k);
                out.push(Number(r.id));
            }
            return out;
        },
        async describirTurno({ puestoId, empleadoId }) {
            const [p, e] = await Promise.all([
                puestoPorId(puestoId),
                empleadoId ? empleadoPorId(empleadoId) : Promise.resolve(null),
            ]);
            const partes: string[] = [];
            if (p) partes.push(`Puesto: ${p.nombre}${p.codigo ? ` (${p.codigo})` : ""}`);
            if (e) partes.push(`Empleado: ${[e.nombre, e.primer_apellido, e.segundo_apellido].filter(Boolean).join(" ")}${e.cedula ? ` (cédula ${e.cedula})` : ""}`);
            return partes.length ? partes.join(" · ") : null;
        },
        async notificar({ corpoId, titulo, descripcion }) {
            await sendNotificationByRole(req, corpoId, [], titulo, descripcion, ["ADMINISTRATIVO", "SUPERVISOR"]);
        },
    };
}

/** Atajo para las reglas: `await crearPncAutomaticoDesdeRuta(req, { regla: "INV_ESTADO", … })`. Nunca lanza. */
export function crearPncAutomaticoDesdeRuta(req: NextRequest, input: CrearPncInput): Promise<ResultadoPnc> {
    return crearPncAutomatico(pncAutomaticoDeps(req), input);
}

/** PNC por inventario en mal estado o con faltante (#231), para las rutas que revisan inventario. Nunca lanza. */
export function pncDeInventarioDesdeRuta(req: NextRequest, input: PncInventarioInput): Promise<ResultadoPncInventario> {
    return pncDeInventario(pncAutomaticoDeps(req), input);
}

/** `relevo_tolerancia_minutos` en `n_mobile_variables` (por defecto 0): cuántos minutos antes de la llegada puede haber salido el turno anterior y aún contar como relevo. */
export const VARIABLE_RELEVO_TOLERANCIA = "relevo_tolerancia_minutos";

/** Las dependencias reales de «Tardía sin relevo» (#232): la marca anterior por la capa de datos de marcas, la entrega de puesto y la tolerancia por `dynamic-api`. */
export function relevoDeps(req: NextRequest): RelevoDeps {
    const dynamic = (data: Record<string, unknown>) => callDynamicPrisma({ req, data: data as any }) as Promise<any>;
    return {
        async toleranciaMin() {
            const r = await dynamic({ action: "GET", table: "n_mobile_variables", operation: "findFirst", where: { variable_name: VARIABLE_RELEVO_TOLERANCIA } });
            const n = Number(String(r?.variable_value ?? "").trim());
            return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
        },
        async marcaAnterior({ plazaId, fecha, horaInicio, excluirId }) {
            const m = await marcaAnteriorDeLaPlaza(prisma as any, { plazaId, fecha, horaInicio, excluirId });
            if (!m) return null;
            const salida = m.hora_salida_digitada == null ? null : new Date(m.hora_salida_digitada as any).getTime();
            return { id: Number(m.id), salidaMs: salida != null && Number.isFinite(salida) ? salida : null };
        },
        async hayEntregaDePuesto({ puestoId, marcaId, anteriorId, hastaMs }) {
            const r = await dynamic({
                action: "GET",
                table: "e_registro_entrega_puesto",
                operation: "findFirst",
                where: { puesto_id: puestoId, OR: [{ marca_recibe_id: marcaId }, ...(anteriorId ? [{ marca_entrega_id: anteriorId }] : [])], created_at: { lte: new Date(hastaMs).toISOString() } },
                select: { id: true },
            });
            return !!r?.id;
        },
    };
}

/** Tardía sin relevo (#232), para el marcado de entrada. Nunca lanza. */
export function pncTardiaSinRelevoDesdeRuta(req: NextRequest, input: TardiaSinRelevoInput): Promise<ResultadoTardia> {
    return pncTardiaSinRelevo(pncAutomaticoDeps(req), relevoDeps(req), input);
}

const sumarDias = (ymd: string, n: number): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 24 * 60 * 60_000).toISOString().slice(0, 10);

/** Las dependencias reales de «Salida anticipada sin relevo» (#233): marcas por la capa de datos, entrega de puesto y espera por `dynamic-api`. */
export function salidaAnticipadaDeps(req: NextRequest): SalidaAnticipadaDeps {
    const dynamic = (data: Record<string, unknown>) => callDynamicPrisma({ req, data: data as any }) as Promise<any>;
    return {
        async esperaMin() {
            const r = await dynamic({ action: "GET", table: "n_mobile_variables", operation: "findFirst", where: { variable_name: VARIABLE_RELEVO_ESPERA } });
            const n = Number(String(r?.variable_value ?? "").trim());
            return Number.isFinite(n) && n >= 0 && String(r?.variable_value ?? "").trim() !== "" ? Math.floor(n) : ESPERA_RELEVO_DEFECTO_MIN;
        },
        ahoraMs: () => aPared(new Date()).getTime(),
        // Hoy y los dos días anteriores: una salida de ayer por la noche todavía puede estar esperando relevo.
        candidatas: () => marcasConSalidaAnticipada(prisma as any, { desde: sumarDias(hoyCostaRica(), -2), hasta: sumarDias(hoyCostaRica(), 1) }),
        conEntradaEnPuestos: (p) => marcasConEntradaEnPuestos(prisma as any, p),
        async marcasConEntregaConRecibe(marcaIds) {
            const out = new Set<number>();
            for (let i = 0; i < marcaIds.length; i += 1000) {
                const rows = await dynamic({ action: "GET", table: "e_registro_entrega_puesto", operation: "findMany", where: { marca_entrega_id: { in: marcaIds.slice(i, i + 1000) } }, select: { marca_entrega_id: true, oficial_recibe: true } });
                for (const r of Array.isArray(rows) ? rows : []) if (String(r?.oficial_recibe ?? "").trim() !== "") out.add(Number(r.marca_entrega_id));
            }
            return out;
        },
        async personas(ids) {
            const out = new Map<number, string>();
            if (!ids.length) return out;
            const emps = await prisma.c_empleado.findMany({ where: { id: { in: ids } }, select: { id: true, codigo: true, nombre: true, primer_apellido: true, segundo_apellido: true } });
            for (const e of emps) out.set(Number(e.id), `${e.codigo ? `${e.codigo} - ` : ""}${[e.nombre, e.primer_apellido, e.segundo_apellido].filter(Boolean).join(" ")}`.trim());
            return out;
        },
    };
}

/** La revisión programada de salidas anticipadas (#233): registra el PNC de las que no tuvieron relevo. Nunca lanza. */
export function revisarSalidasAnticipadasDesdeRuta(req: NextRequest): Promise<ResumenRevision> {
    return revisarSalidasAnticipadas(pncAutomaticoDeps(req), salidaAnticipadaDeps(req));
}

/** Las dependencias reales de «Puesto no cubierto» (#234): marcas por la capa de datos de marcas (con `m_puesto_no_cubierto` y `m_refuerzo` de Planillas) y la configuración por `dynamic-api`. */
export function puestoNoCubiertoDeps(req: NextRequest): PuestoNoCubiertoDeps {
    const dynamic = (data: Record<string, unknown>) => callDynamicPrisma({ req, data: data as any }) as Promise<any>;
    return {
        async config() {
            const rows = await dynamic({ action: "GET", table: "n_mobile_variables", operation: "findMany", where: { variable_name: { in: [VARIABLE_NO_CUBIERTO_FUENTE, VARIABLE_NO_CUBIERTO_TOLERANCIA] } } });
            return parseConfigNoCubierto(Array.isArray(rows) ? rows : []);
        },
        ahoraMs: () => aPared(new Date()).getTime(),
        // Hoy y ayer: un turno de noche de ayer todavía puede estar sin cubrir.
        candidatas: () => marcasSinEntrada(prisma as any, { desde: sumarDias(hoyCostaRica(), -1), hasta: sumarDias(hoyCostaRica(), 1) }),
        registradasEnPlanillas: (ids) => marcasRegistradasComoNoCubiertas(prisma as any, ids),
        conRefuerzo: (ids) => marcasConRefuerzo(prisma as any, ids),
        personas: salidaAnticipadaDeps(req).personas,
    };
}

/** Las dependencias reales de «Supervisión fuera de frecuencia» (#237): la frecuencia y los checklists por `dynamic-api`, la estructura por Prisma y la configuración. */
export function supervisionDeps(req: NextRequest): SupervisionDeps {
    const dynamic = (data: Record<string, unknown>) => callDynamicPrisma({ req, data: data as any }) as Promise<any>;
    const db = createReportPrismaClient(req);
    return {
        async config() {
            const rows = await dynamic({ action: "GET", table: "n_mobile_variables", operation: "findMany", where: { variable_name: { in: [VARIABLE_SUPERVISION_PNC_ACTIVO, VARIABLE_SUPERVISION_PNC_EXCESO] } } });
            return parseConfigSupervisionPnc(Array.isArray(rows) ? rows : []);
        },
        hoy: hoyCostaRica,
        reglas: () => cargarReglasFrecuencia(db as any),
        cumplimiento: (reglas, p) => calcularCumplimiento(db as any, reglas, { ...p, scope: null }),
        textos: (hiers) => ubicacionTextos(db as any, hiers as any) as any,
    };
}

/** Todo lo que revisa el proceso programado del PNC automático: salidas anticipadas (#233), puestos no cubiertos (#234) y supervisiones fuera de frecuencia (#237). Nunca lanza. */
export async function revisarPncProgramadosDesdeRuta(req: NextRequest): Promise<{ salidaAnticipada: ResumenRevision; puestosNoCubiertos: ResumenNoCubiertos; supervisionFueraFrecuencia: ResumenSupervision }> {
    const salidaAnticipada = await revisarSalidasAnticipadasDesdeRuta(req);
    const puestosNoCubiertos = await revisarPuestosNoCubiertos(pncAutomaticoDeps(req), puestoNoCubiertoDeps(req));
    const supervisionFueraFrecuencia = await revisarSupervisionesFueraDeFrecuencia(pncAutomaticoDeps(req), supervisionDeps(req));
    return { salidaAnticipada, puestosNoCubiertos, supervisionFueraFrecuencia };
}
