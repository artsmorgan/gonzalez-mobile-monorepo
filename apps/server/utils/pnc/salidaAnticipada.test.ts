import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { analyzeRoute, verifiesCaller } from "../routeAudit";
import { marcasConEntradaEnPuestos, marcasConSalidaAnticipada, type MarcaDia } from "../proveedorDatos/marcas";
import { crearPncAutomatico, type PncAutoDeps } from "./crearPncAutomatico";
import { CONFIG_PNC_DEFECTO } from "./reglas";
import { verifyPncRevisionKey } from "./revisionAuth";
import { descripcionSalidaSinRelevo, evaluarSalidaAnticipada, finProgramadoMs, revisarSalidasAnticipadas, type SalidaAnticipadaDeps } from "./salidaAnticipada";

const server = path.resolve(__dirname, "..", "..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8").replace(/\r\n/g, "\n");
const T = (hhmm: string, dia = 25) => Date.UTC(2026, 10, dia, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));
const hora = (h: string) => new Date(`1970-01-01T${h}:00Z`);
const dt = (hhmm: string, dia = 25) => new Date(T(hhmm, dia));
let n = 100;
const marca = (o: Partial<MarcaDia> = {}): MarcaDia => ({
    id: ++n, plaza_id: 7, puesto_id: 40, fecha: new Date("2026-11-25T00:00:00Z"), hora_inicio: hora("06:00"), hora_fin: hora("14:00"), tipo_turno: "D",
    hora_entrada_digitada: dt("06:00"), hora_salida_digitada: dt("12:00"), hora_salida_anticipada: hora("12:00"), motivo_ausente: null,
    empleadoFijo_id: 100, empleadoReemplaza_id: null, accionPersonal_id: null, is_dia_excepcion: false, is_puesto_no_cubierto: false, ...o,
});

describe("#233 · evaluar el relevo de una salida anticipada", () => {
    const m = marca({ id: 1 });
    const base = { marca: m, otras: [] as MarcaDia[], hayEntrega: false, esperaMin: 30 };

    it("sin relevo y con la ventana vencida (30 minutos): sin relevo", () => {
        assert.deepEqual(evaluarSalidaAnticipada({ ...base, ahoraMs: T("12:31") }), { estado: "sin_relevo" });
        assert.deepEqual(evaluarSalidaAnticipada({ ...base, ahoraMs: T("12:30") }), { estado: "sin_relevo" }, "justo al cumplirse la ventana");
    });

    it("mientras la ventana no termina, queda pendiente (el relevo todavía puede llegar)", () => {
        assert.deepEqual(evaluarSalidaAnticipada({ ...base, ahoraMs: T("12:29") }), { estado: "pendiente" });
        assert.deepEqual(evaluarSalidaAnticipada({ ...base, ahoraMs: T("12:00") }), { estado: "pendiente" });
    });

    it("otra marca del mismo puesto con entrada dentro de la ventana: hay relevo, aunque la ventana no haya terminado", () => {
        const relevo = marca({ id: 2, plaza_id: 8, hora_entrada_digitada: dt("12:20"), hora_salida_digitada: null });
        assert.deepEqual(evaluarSalidaAnticipada({ ...base, otras: [relevo], ahoraMs: T("12:25") }), { estado: "con_relevo", motivo: "marca_en_puesto" });
        // en el límite de la ventana todavía cuenta; un minuto después, no
        assert.equal(evaluarSalidaAnticipada({ ...base, otras: [marca({ id: 3, hora_entrada_digitada: dt("12:30"), hora_salida_digitada: null })], ahoraMs: T("13:00") }).estado, "con_relevo");
        assert.equal(evaluarSalidaAnticipada({ ...base, otras: [marca({ id: 3, hora_entrada_digitada: dt("12:31"), hora_salida_digitada: null })], ahoraMs: T("13:00") }).estado, "sin_relevo");
    });

    it("alguien que ya estaba en el puesto cuando se fue (entró antes y sigue o salió después): hay relevo; si ya se había ido, no", () => {
        assert.equal(evaluarSalidaAnticipada({ ...base, otras: [marca({ id: 4, hora_entrada_digitada: dt("06:00"), hora_salida_digitada: null })], ahoraMs: T("13:00") }).estado, "con_relevo");
        assert.equal(evaluarSalidaAnticipada({ ...base, otras: [marca({ id: 4, hora_entrada_digitada: dt("06:00"), hora_salida_digitada: dt("12:30") })], ahoraMs: T("13:00") }).estado, "con_relevo");
        assert.equal(evaluarSalidaAnticipada({ ...base, otras: [marca({ id: 4, hora_entrada_digitada: dt("06:00"), hora_salida_digitada: dt("11:00") })], ahoraMs: T("13:00") }).estado, "sin_relevo");
    });

    it("una marca sin entrada, o la propia marca, no es relevo", () => {
        assert.equal(evaluarSalidaAnticipada({ ...base, otras: [marca({ id: 5, hora_entrada_digitada: null })], ahoraMs: T("13:00") }).estado, "sin_relevo");
        assert.equal(evaluarSalidaAnticipada({ ...base, otras: [m], ahoraMs: T("13:00") }).estado, "sin_relevo");
    });

    it("una entrega de puesto registrada con quien recibe: hay relevo", () => {
        assert.deepEqual(evaluarSalidaAnticipada({ ...base, hayEntrega: true, ahoraMs: T("12:05") }), { estado: "con_relevo", motivo: "entrega" });
    });

    it("`relevo_espera_minutos` cambia la ventana; un valor inválido vuelve a 30; sin salida digitada no hay nada que evaluar", () => {
        assert.equal(evaluarSalidaAnticipada({ ...base, esperaMin: 10, ahoraMs: T("12:10") }).estado, "sin_relevo");
        assert.equal(evaluarSalidaAnticipada({ ...base, esperaMin: 10, ahoraMs: T("12:09") }).estado, "pendiente");
        assert.equal(evaluarSalidaAnticipada({ ...base, esperaMin: 0, ahoraMs: T("12:00") }).estado, "sin_relevo");
        for (const e of [-5, NaN, undefined as any]) assert.equal(evaluarSalidaAnticipada({ ...base, esperaMin: e, ahoraMs: T("12:29") }).estado, "pendiente", String(e));
        assert.equal(evaluarSalidaAnticipada({ ...base, marca: marca({ hora_salida_digitada: null }), ahoraMs: T("20:00") }).estado, "pendiente");
    });

    it("el fin programado del turno cruza la medianoche en un turno de noche", () => {
        assert.equal(finProgramadoMs(marca()), T("14:00"));
        assert.equal(finProgramadoMs(marca({ tipo_turno: "N", hora_inicio: hora("22:00"), hora_fin: hora("06:00") })), T("06:00", 26));
        assert.equal(finProgramadoMs(marca({ hora_fin: null })), null);
    });

    it("el texto dice cuándo se fue, cuándo terminaba su turno y cuánto se esperó", () => {
        assert.equal(descripcionSalidaSinRelevo({ persona: "E100 - Ana Soto", salidaMs: T("12:00"), finMs: T("14:00"), esperaMin: 30 }), "E100 - Ana Soto marcó su salida anticipada a las 12:00 (su turno terminaba a las 14:00).\nDurante los 30 minutos siguientes nadie marcó entrada en la plaza ni en el puesto, y no se registró una entrega de puesto con quien recibe.");
        assert.match(descripcionSalidaSinRelevo({ salidaMs: T("12:00"), finMs: null, esperaMin: 1 }), /^El empleado marcó su salida anticipada a las 12:00\.\nDurante los 1 minuto siguiente /);
    });
});

function fakes(o: { candidatas?: MarcaDia[]; otras?: MarcaDia[]; conEntrega?: number[]; ahora?: string; espera?: number | (() => Promise<number>); abierto?: Set<number> } = {}) {
    const creados: Record<string, any>[] = [];
    const consultas: any[] = [];
    const pnc: PncAutoDeps = {
        hoy: () => "2026-11-25",
        ubicacionDePuesto: async () => ({ cliente: 5, corpo: 30, empresa: 1, division: 9, contrato: 20 }),
        buscarAbierto: async (_r, _t, id) => (o.abierto?.has(id) ? { id: 55 } : null),
        buscarPorClave: async () => null,
        crear: async (d) => (creados.push(d), { id: 900 + creados.length }),
        config: async () => CONFIG_PNC_DEFECTO,
        notificar: async () => undefined,
        registrarError: () => undefined,
    };
    const deps: SalidaAnticipadaDeps = {
        esperaMin: typeof o.espera === "function" ? o.espera : async () => (typeof o.espera === "number" ? o.espera : 30),
        ahoraMs: () => T(o.ahora ?? "13:00"),
        candidatas: async () => o.candidatas ?? [],
        conEntradaEnPuestos: async (p) => (consultas.push(p), o.otras ?? []),
        marcasConEntregaConRecibe: async () => new Set(o.conEntrega ?? []),
        personas: async () => new Map([[100, "E100 - Ana Soto"], [200, "E200 - Beto Mora"]]),
    };
    return { pnc, deps, creados, consultas };
}

describe("#233 · la revisión programada", () => {
    it("registra el PNC SALIDA_ANTICIPADA_SIN_RELEVO de la marca, con quien se fue, su descripción y la clave del día de la marca", async () => {
        const m = marca({ id: 501 });
        const { pnc, deps, creados } = fakes({ candidatas: [m] });
        const r = await revisarSalidasAnticipadas(pnc, deps);
        assert.deepEqual([r.revisadas, r.creados, r.duplicados, r.conRelevo, r.pendientes, r.errores], [1, 1, 0, 0, 0, 0]);
        const d = creados[0]!;
        assert.deepEqual([d.regla, d.registro_tabla, d.registro_id, d.puesto_id, d.persona_origino_pnc, d.origen, d.estado], ["SALIDA_ANTICIPADA_SIN_RELEVO", "c_marca_dia", 501, 40, "E100 - Ana Soto", "automatico", "abierto"]);
        assert.equal(d.registro_origen, "Marca de salida #501 · 25 nov 12:00");
        assert.equal(d.tipo_servicio_no_conforme, "Salida anticipada sin relevo");
        assert.match(d.descripcion, /salida anticipada a las 12:00 \(su turno terminaba a las 14:00\)/);
        assert.equal(d.clave_unica, "SALIDA_ANTICIPADA_SIN_RELEVO|c_marca_dia|501|2026-11-25");
    });

    it("la clave es la de la marca, no la del día de la revisión: revisar otro día no recrea un PNC ya cerrado", async () => {
        const ayer = marca({ id: 502, fecha: new Date("2026-11-23T00:00:00Z"), hora_salida_digitada: dt("12:00", 23) });
        const { pnc, deps, creados } = fakes({ candidatas: [ayer], ahora: "09:00" });
        const r = await revisarSalidasAnticipadas(pnc, { ...deps, ahoraMs: () => T("09:00", 25) });
        assert.equal(r.creados, 1);
        assert.equal(creados[0]!.clave_unica, "SALIDA_ANTICIPADA_SIN_RELEVO|c_marca_dia|502|2026-11-23");
        assert.equal(creados[0]!.fecha_identificacion, "2026-11-25T00:00:00.000Z");
    });

    it("clasifica cada marca: con relevo (en el puesto o con entrega), pendiente y sin relevo", async () => {
        const conPuesto = marca({ id: 601, puesto_id: 40 });
        const conEntrega = marca({ id: 602, puesto_id: 41 });
        const pendiente = marca({ id: 603, puesto_id: 42, hora_salida_digitada: dt("12:50") });
        const sin = marca({ id: 604, puesto_id: 43 });
        const relevo = marca({ id: 700, puesto_id: 40, hora_entrada_digitada: dt("12:10"), hora_salida_digitada: null });
        const { pnc, deps, creados, consultas } = fakes({ candidatas: [conPuesto, conEntrega, pendiente, sin], otras: [relevo], conEntrega: [602] });
        const r = await revisarSalidasAnticipadas(pnc, deps);
        assert.deepEqual([r.revisadas, r.conRelevo, r.pendientes, r.creados], [4, 2, 1, 1]);
        assert.deepEqual(creados.map((c) => c.registro_id), [604]);
        // una sola consulta de las marcas de los puestos, con el día anterior y el siguiente a las candidatas
        assert.equal(consultas.length, 1);
        assert.deepEqual(consultas[0].puestoIds.sort(), [40, 41, 42, 43]);
        assert.deepEqual([consultas[0].desde, consultas[0].hasta], ["2026-11-24", "2026-11-27"]);
    });

    it("repetir la revisión no duplica: un PNC abierto de esa marca se cuenta como duplicado", async () => {
        const { pnc, deps, creados } = fakes({ candidatas: [marca({ id: 801 })], abierto: new Set([801]) });
        const r = await revisarSalidasAnticipadas(pnc, deps);
        assert.deepEqual([r.creados, r.duplicados, creados.length, r.detalle[0]!.resultado], [0, 1, 0, { status: "duplicado", id: 55 }]);
    });

    it("sin candidatas no consulta nada más; una marca sin salida digitada se ignora", async () => {
        const vacia = fakes();
        assert.deepEqual((await revisarSalidasAnticipadas(vacia.pnc, vacia.deps)).revisadas, 0);
        assert.equal(vacia.consultas.length, 0);
        const sinSalida = fakes({ candidatas: [marca({ hora_salida_digitada: null })] });
        assert.equal((await revisarSalidasAnticipadas(sinSalida.pnc, sinSalida.deps)).revisadas, 0);
    });

    it("NUNCA lanza: un fallo de la base se cuenta como error; sin la espera configurada usa 30 minutos", async () => {
        const caida = fakes({ candidatas: [marca()] });
        const r = await revisarSalidasAnticipadas(caida.pnc, { ...caida.deps, conEntradaEnPuestos: async () => { throw new Error("BD caída"); } });
        assert.equal(r.errores, 1);
        const sinEspera = fakes({ candidatas: [marca({ id: 901 })], espera: async () => { throw new Error("sin variables"); }, ahora: "12:31" });
        assert.equal((await revisarSalidasAnticipadas(sinEspera.pnc, sinEspera.deps)).creados, 1);
        const enBase = fakes({ candidatas: [marca({ id: 902 })] });
        const r2 = await revisarSalidasAnticipadas({ ...enBase.pnc, crear: async () => { throw new Error("no se pudo escribir"); } }, enBase.deps);
        assert.deepEqual([r2.creados, r2.errores], [0, 1]);
    });
});

describe("#233 · clave única por marca (`dia`) en crearPncAutomatico", () => {
    it("usa el día indicado si es válido y, si no, hoy", async () => {
        const hechos: Record<string, any>[] = [];
        const base: PncAutoDeps = { hoy: () => "2026-11-25", ubicacionDePuesto: async () => ({ cliente: 5, corpo: 30, empresa: 1, division: 9, contrato: 20 }), buscarAbierto: async () => null, buscarPorClave: async () => null, crear: async (d) => (hechos.push(d), { id: 1 }), config: async () => CONFIG_PNC_DEFECTO, notificar: async () => undefined, registrarError: () => undefined };
        const input = { regla: "SALIDA_ANTICIPADA_SIN_RELEVO" as const, registro: { tabla: "c_marca_dia", id: 9 }, puestoId: 40, descripcion: "x" };
        await crearPncAutomatico(base, { ...input, dia: "2026-11-23" });
        await crearPncAutomatico(base, { ...input, dia: "mañana" });
        await crearPncAutomatico(base, input);
        assert.deepEqual(hechos.map((h) => h.clave_unica), ["SALIDA_ANTICIPADA_SIN_RELEVO|c_marca_dia|9|2026-11-23", "SALIDA_ANTICIPADA_SIN_RELEVO|c_marca_dia|9|2026-11-25", "SALIDA_ANTICIPADA_SIN_RELEVO|c_marca_dia|9|2026-11-25"]);
    });
});

describe("#233 · llave de la revisión y ruta", () => {
    const LLAVE = "k".repeat(32);
    const headers = (h: Record<string, string>) => ({ get: (k: string) => h[k.toLowerCase()] ?? null });

    it("sin `PNC_REVISION_KEY` (o corta) la ruta queda deshabilitada: 503", () => {
        for (const env of [{}, { PNC_REVISION_KEY: "" }, { PNC_REVISION_KEY: "corta" }]) {
            const r = verifyPncRevisionKey(headers({ authorization: `Bearer ${LLAVE}` }), env);
            assert.deepEqual([r.ok, !r.ok && r.status, !r.ok && r.error], [false, 503, "not_configured"]);
        }
    });

    it("con la llave correcta (Bearer o x-pnc-key) pasa; sin llave o con otra, 401", () => {
        const env = { PNC_REVISION_KEY: LLAVE };
        assert.equal(verifyPncRevisionKey(headers({ authorization: `Bearer ${LLAVE}` }), env).ok, true);
        assert.equal(verifyPncRevisionKey(headers({ authorization: `bearer  ${LLAVE} ` }), env).ok, true);
        assert.equal(verifyPncRevisionKey(headers({ "x-pnc-key": LLAVE }), env).ok, true);
        const sinPermiso: Record<string, string>[] = [{}, { authorization: "Bearer otra-llave" }, { "x-pnc-key": "x".repeat(32) }, { authorization: LLAVE.slice(0, 31) }];
        for (const h of sinPermiso) {
            const r = verifyPncRevisionKey(headers(h), env);
            assert.deepEqual([r.ok, !r.ok && r.status], [false, 401], JSON.stringify(h));
        }
    });

    it("la ruta verifica la llave ANTES de tocar nada y marca la petición como interna solo después", () => {
        const s = leer("app/api/pnc-automatico/revision/route.ts");
        assert.ok(s.indexOf("verifyPncRevisionKey(req.headers)") < s.indexOf("markInternalRequest(req)"));
        assert.ok(s.indexOf("markInternalRequest(req)") < s.indexOf("revisarPncProgramadosDesdeRuta(req)"));
        assert.match(s, /if \(!auth\.ok\) return NextResponse\.json\(\{ status: false, error: auth\.error, message: auth\.message \}, \{ status: auth\.status \}\);/);
        assert.match(s, /export async function POST/);
        assert.equal(/export async function (PUT|PATCH|DELETE)\b/.test(s), false, "solo POST (arranca la revisión) y GET (estado)");
        // El GET de estado pide la misma llave antes de devolver nada.
        const get = s.slice(s.indexOf("export async function GET"));
        assert.match(get, /verifyPncRevisionKey\(req\.headers\)/);
    });

    it("la auditoría de rutas la reconoce como verificada por llave", () => {
        const file = path.join(server, "app/api/pnc-automatico/revision/route.ts");
        const f = analyzeRoute(file, fs.readFileSync(file, "utf8"));
        assert.deepEqual(f.auth, ["pnc-key"]);
        assert.equal(verifiesCaller(f), true);
    });
});

describe("#233 · las consultas de marcas de la capa de datos", () => {
    it("marcasConSalidaAnticipada pide las marcas con salida anticipada Y salida digitada del rango", async () => {
        const llamadas: any[] = [];
        const db: any = { c_marca_dia: { findMany: async (a: any) => (llamadas.push(a), []) } };
        await marcasConSalidaAnticipada(db, { desde: "2026-11-23", hasta: "2026-11-26" });
        assert.deepEqual(llamadas[0].where, { fecha: { gte: new Date("2026-11-23T00:00:00.000Z"), lt: new Date("2026-11-26T00:00:00.000Z") }, hora_salida_anticipada: { not: null }, hora_salida_digitada: { not: null } });
    });
    it("marcasConEntradaEnPuestos pide las marcas de esos puestos con entrada digitada, y sin puestos no consulta", async () => {
        const llamadas: any[] = [];
        const db: any = { c_marca_dia: { findMany: async (a: any) => (llamadas.push(a), []) } };
        await marcasConEntradaEnPuestos(db, { puestoIds: [40, 41], desde: "2026-11-24", hasta: "2026-11-27" });
        assert.deepEqual(llamadas[0].where.puesto_id, { in: [40, 41] });
        assert.deepEqual(llamadas[0].where.hora_entrada_digitada, { not: null });
        assert.deepEqual(await marcasConEntradaEnPuestos(db, { puestoIds: [], desde: "2026-11-24", hasta: "2026-11-27" }), []);
        assert.equal(llamadas.length, 1);
    });
});
