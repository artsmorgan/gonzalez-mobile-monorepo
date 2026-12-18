import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { marcasConRefuerzo, marcasRegistradasComoNoCubiertas, marcasSinEntrada, type MarcaDia } from "../proveedorDatos/marcas";
import type { PncAutoDeps } from "./crearPncAutomatico";
import { CONFIG_PNC_DEFECTO } from "./reglas";
import { CONFIG_NO_CUBIERTO_DEFECTO, descripcionPuestoNoCubierto, evaluarPuestoNoCubierto, horarioDeTurno, parseConfigNoCubierto, revisarPuestosNoCubiertos, type ConfigNoCubierto, type PuestoNoCubiertoDeps } from "./puestoNoCubierto";

const server = path.resolve(__dirname, "..", "..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8").replace(/\r\n/g, "\n");
const T = (hhmm: string, dia = 25) => Date.UTC(2026, 10, dia, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));
const hora = (h: string) => new Date(`1970-01-01T${h}:00Z`);
let n = 100;
const marca = (o: Partial<MarcaDia> = {}): MarcaDia => ({
    id: ++n, plaza_id: 7, puesto_id: 40, fecha: new Date("2026-11-25T00:00:00Z"), hora_inicio: hora("06:00"), hora_fin: hora("14:00"), tipo_turno: "D",
    hora_entrada_digitada: null, hora_salida_digitada: null, hora_salida_anticipada: null, motivo_ausente: null,
    empleadoFijo_id: 100, empleadoReemplaza_id: null, accionPersonal_id: null, is_dia_excepcion: false, is_puesto_no_cubierto: false, is_cubierto_como_comodin: false, ...o,
});
const cfg = (o: Partial<ConfigNoCubierto> = {}): ConfigNoCubierto => ({ ...CONFIG_NO_CUBIERTO_DEFECTO, ...o });
const ev = (m: MarcaDia, o: { reg?: boolean; ref?: boolean; cfg?: ConfigNoCubierto; ahora?: string } = {}) => evaluarPuestoNoCubierto({ marca: m, registradoPlanillas: o.reg ?? false, conRefuerzo: o.ref ?? false, cfg: o.cfg ?? cfg(), ahoraMs: T(o.ahora ?? "08:00") });

describe("#234 · configuración", () => {
    it("por defecto: ambas fuentes y 60 minutos de tolerancia", () => {
        assert.deepEqual(parseConfigNoCubierto([]), { fuente: "ambas", toleranciaMin: 60 });
    });
    it("lee la fuente y la tolerancia; lo inválido vuelve al valor por defecto", () => {
        assert.deepEqual(parseConfigNoCubierto([{ variable_name: "no_cubierto_fuente", variable_value: " Planillas " }, { variable_name: "no_cubierto_tolerancia_minutos", variable_value: "15" }]), { fuente: "planillas", toleranciaMin: 15 });
        assert.deepEqual(parseConfigNoCubierto([{ variable_name: "no_cubierto_fuente", variable_value: "marca" }, { variable_name: "no_cubierto_tolerancia_minutos", variable_value: "0" }]), { fuente: "marca", toleranciaMin: 0 });
        assert.deepEqual(parseConfigNoCubierto([{ variable_name: "no_cubierto_fuente", variable_value: "otra" }, { variable_name: "no_cubierto_tolerancia_minutos", variable_value: "-3" }]), CONFIG_NO_CUBIERTO_DEFECTO);
        assert.deepEqual(parseConfigNoCubierto([{ variable_name: "no_cubierto_tolerancia_minutos", variable_value: "" }]), CONFIG_NO_CUBIERTO_DEFECTO);
    });
});

describe("#234 · cuándo un turno queda sin cubrir", () => {
    it("el horario sale de la marca; un turno de noche cruza la medianoche; libre, sin horario o día de excepción no tienen turno", () => {
        assert.deepEqual(horarioDeTurno(marca()), { inicioMs: T("06:00"), finMs: T("14:00"), turno: "Diurno" });
        assert.equal(horarioDeTurno(marca({ tipo_turno: "N", hora_inicio: hora("22:00"), hora_fin: hora("06:00") }))!.finMs, T("06:00", 26));
        for (const m of [marca({ tipo_turno: "L" }), marca({ tipo_turno: null }), marca({ hora_inicio: null }), marca({ is_dia_excepcion: true })]) assert.equal(horarioDeTurno(m), null);
    });

    it("una entrada digitada, un refuerzo o un comodín: cubierto", () => {
        assert.equal(ev(marca({ hora_entrada_digitada: new Date(T("06:00")) }), { ahora: "20:00" }).estado, "cubierto");
        assert.equal(ev(marca({ is_puesto_no_cubierto: true }), { ref: true, ahora: "20:00" }).estado, "cubierto");
        assert.equal(ev(marca({ is_puesto_no_cubierto: true, is_cubierto_como_comodin: true }), { ahora: "20:00" }).estado, "cubierto");
    });

    it("Planillas lo registró (la marca o `m_puesto_no_cubierto`): no cubierto de inmediato, aunque no haya pasado la tolerancia", () => {
        assert.deepEqual(ev(marca({ is_puesto_no_cubierto: true }), { ahora: "06:05" }), { estado: "no_cubierto", origen: "planillas" });
        assert.deepEqual(ev(marca(), { reg: true, ahora: "06:05" }), { estado: "no_cubierto", origen: "planillas" });
        // una marca de puesto no cubierto no necesita titular
        assert.deepEqual(ev(marca({ empleadoFijo_id: null, is_puesto_no_cubierto: true }), { ahora: "06:05" }), { estado: "no_cubierto", origen: "planillas" });
    });

    it("falta de marca: con titular, sin entrada y sin reemplazo, pasado el inicio más la tolerancia (60); antes, pendiente", () => {
        assert.deepEqual(ev(marca(), { ahora: "06:59" }), { estado: "pendiente" });
        assert.deepEqual(ev(marca(), { ahora: "07:00" }), { estado: "no_cubierto", origen: "marca" });
        assert.deepEqual(ev(marca(), { ahora: "07:00", cfg: cfg({ toleranciaMin: 15 }) }), { estado: "no_cubierto", origen: "marca" });
        assert.deepEqual(ev(marca(), { ahora: "06:14", cfg: cfg({ toleranciaMin: 15 }) }), { estado: "pendiente" });
    });

    it("con reemplazo en la marca, no es falta de marca (alguien lo cubre)", () => {
        assert.equal(ev(marca({ empleadoReemplaza_id: 200 }), { ahora: "20:00" }).estado, "cubierto");
    });

    it("sin titular y sin registro de Planillas no hay a quién esperar: no se acusa nada", () => {
        assert.equal(ev(marca({ empleadoFijo_id: null }), { ahora: "20:00" }).estado, "cubierto");
    });

    it("`no_cubierto_fuente`: solo Planillas ignora la falta de marca; solo marca ignora lo que registra Planillas", () => {
        assert.equal(ev(marca(), { ahora: "20:00", cfg: cfg({ fuente: "planillas" }) }).estado, "cubierto");
        assert.deepEqual(ev(marca({ is_puesto_no_cubierto: true }), { ahora: "20:00", cfg: cfg({ fuente: "planillas" }) }), { estado: "no_cubierto", origen: "planillas" });
        assert.deepEqual(ev(marca(), { ahora: "20:00", cfg: cfg({ fuente: "marca" }) }), { estado: "no_cubierto", origen: "marca" });
        assert.equal(ev(marca({ empleadoFijo_id: null, is_puesto_no_cubierto: true }), { ahora: "20:00", cfg: cfg({ fuente: "marca" }) }).estado, "cubierto");
    });

    it("lo que no es un turno (libre, excepción, sin horario) no aplica", () => {
        assert.equal(ev(marca({ tipo_turno: "L" }), { ahora: "20:00" }).estado, "no_aplica");
        assert.equal(ev(marca({ is_dia_excepcion: true, is_puesto_no_cubierto: true }), { ahora: "20:00" }).estado, "no_aplica");
    });

    it("el texto dice el turno y por qué se considera sin cubrir", () => {
        assert.equal(descripcionPuestoNoCubierto({ origen: "planillas", turno: "Diurno", inicioMs: T("06:00"), finMs: T("14:00"), toleranciaMin: 60 }), "El turno diurno de las 06:00 a las 14:00 del puesto no fue cubierto.\nPlanillas lo registró como puesto no cubierto.");
        assert.equal(descripcionPuestoNoCubierto({ origen: "marca", turno: "Nocturno", inicioMs: T("22:00"), finMs: T("06:00", 26), titular: "E100 - Ana Soto", toleranciaMin: 60 }), "El turno nocturno de las 22:00 a las 06:00 del puesto no fue cubierto.\nE100 - Ana Soto no marcó entrada y, pasados 60 minutos del inicio, no hay reemplazo, refuerzo ni cobertura por comodín.");
        assert.match(descripcionPuestoNoCubierto({ origen: "marca", turno: "Mixto", inicioMs: T("10:00"), finMs: T("18:00"), toleranciaMin: 1 }), /^.*\nEl titular no marcó entrada y, pasados 1 minuto del inicio/);
    });
});

function fakes(o: { candidatas?: MarcaDia[]; planillas?: number[]; refuerzos?: number[]; ahora?: string; cfg?: ConfigNoCubierto | (() => Promise<ConfigNoCubierto>); abierto?: Set<number> } = {}) {
    const creados: Record<string, any>[] = [];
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
    const deps: PuestoNoCubiertoDeps = {
        config: typeof o.cfg === "function" ? o.cfg : async () => (o.cfg as ConfigNoCubierto | undefined) ?? CONFIG_NO_CUBIERTO_DEFECTO,
        ahoraMs: () => T(o.ahora ?? "08:00"),
        candidatas: async () => o.candidatas ?? [],
        registradasEnPlanillas: async () => new Set(o.planillas ?? []),
        conRefuerzo: async () => new Set(o.refuerzos ?? []),
        personas: async () => new Map([[100, "E100 - Ana Soto"]]),
    };
    return { pnc, deps, creados };
}

describe("#234 · la revisión programada de puestos no cubiertos", () => {
    it("registra el PNC PUESTO_NO_CUBIERTO de la marca, con el titular, la descripción y la clave de la marca", async () => {
        const { pnc, deps, creados } = fakes({ candidatas: [marca({ id: 501 })] });
        const r = await revisarPuestosNoCubiertos(pnc, deps);
        assert.deepEqual([r.revisadas, r.creados, r.errores], [1, 1, 0]);
        const d = creados[0]!;
        assert.deepEqual([d.regla, d.registro_tabla, d.registro_id, d.puesto_id, d.persona_origino_pnc, d.origen, d.estado], ["PUESTO_NO_CUBIERTO", "c_marca_dia", 501, 40, "E100 - Ana Soto", "automatico", "abierto"]);
        assert.equal(d.registro_origen, "Turno sin cubrir #501 · 25 nov 06:00");
        assert.equal(d.tipo_servicio_no_conforme, "Puesto no cubierto");
        assert.match(d.descripcion, /E100 - Ana Soto no marcó entrada y, pasados 60 minutos/);
        assert.equal(d.clave_unica, "PUESTO_NO_CUBIERTO|c_marca_dia|501|2026-11-25");
        assert.equal(r.detalle[0]!.origen, "marca");
    });

    it("clasifica cada marca: lo que Planillas registró, la falta de marca, lo cubierto y lo pendiente", async () => {
        const porPlanillas = marca({ id: 601, empleadoFijo_id: null });
        const porMarca = marca({ id: 602 });
        const conRefuerzo = marca({ id: 603 });
        const cubierta = marca({ id: 604, empleadoReemplaza_id: 200 });
        const libre = marca({ id: 605, tipo_turno: "L" });
        const { pnc, deps, creados } = fakes({ candidatas: [porPlanillas, porMarca, conRefuerzo, cubierta, libre], planillas: [601, 603], refuerzos: [603] });
        const r = await revisarPuestosNoCubiertos(pnc, deps);
        assert.deepEqual([r.revisadas, r.creados, r.cubiertos, r.pendientes], [4, 2, 2, 0]);
        assert.deepEqual(creados.map((c) => c.registro_id).sort(), [601, 602]);
        assert.deepEqual(r.detalle.map((d) => [d.marcaId, d.origen]), [[601, "planillas"], [602, "marca"]]);
        assert.equal(creados.find((c) => c.registro_id === 601)!.persona_origino_pnc, null, "una marca sin titular no tiene a quién atribuirlo");
    });

    it("antes de vencer la tolerancia queda pendiente y no crea nada", async () => {
        const { pnc, deps, creados } = fakes({ candidatas: [marca()], ahora: "06:30" });
        const r = await revisarPuestosNoCubiertos(pnc, deps);
        assert.deepEqual([r.pendientes, r.creados, creados.length], [1, 0, 0]);
    });

    it("repetir la revisión no duplica: un PNC abierto de esa marca cuenta como duplicado", async () => {
        const { pnc, deps, creados } = fakes({ candidatas: [marca({ id: 701 })], abierto: new Set([701]) });
        const r = await revisarPuestosNoCubiertos(pnc, deps);
        assert.deepEqual([r.creados, r.duplicados, creados.length], [0, 1, 0]);
    });

    it("un turno de ayer se revisa con la clave de su día, no la de hoy", async () => {
        const ayer = marca({ id: 801, fecha: new Date("2026-11-24T00:00:00Z") });
        const { pnc, deps, creados } = fakes({ candidatas: [ayer], ahora: "09:00" });
        await revisarPuestosNoCubiertos(pnc, { ...deps, ahoraMs: () => T("09:00", 25) });
        assert.equal(creados[0]!.clave_unica, "PUESTO_NO_CUBIERTO|c_marca_dia|801|2026-11-24");
    });

    it("sin candidatas no consulta Planillas; una marca sin puesto se ignora", async () => {
        let consultas = 0;
        const v = fakes();
        await revisarPuestosNoCubiertos(v.pnc, { ...v.deps, registradasEnPlanillas: async () => (consultas++, new Set()), conRefuerzo: async () => (consultas++, new Set()) });
        assert.equal(consultas, 0);
        const sinPuesto = fakes({ candidatas: [marca({ puesto_id: null })] });
        assert.equal((await revisarPuestosNoCubiertos(sinPuesto.pnc, sinPuesto.deps)).revisadas, 0);
    });

    it("NUNCA lanza: un fallo de la base se cuenta como error; sin configuración usa los valores por defecto", async () => {
        const caida = fakes({ candidatas: [marca()] });
        const r = await revisarPuestosNoCubiertos(caida.pnc, { ...caida.deps, registradasEnPlanillas: async () => { throw new Error("BD caída"); } });
        assert.equal(r.errores, 1);
        const sinCfg = fakes({ candidatas: [marca({ id: 901 })], cfg: async () => { throw new Error("sin variables"); } });
        assert.equal((await revisarPuestosNoCubiertos(sinCfg.pnc, sinCfg.deps)).creados, 1);
        const enBase = fakes({ candidatas: [marca({ id: 902 })] });
        const r2 = await revisarPuestosNoCubiertos({ ...enBase.pnc, crear: async () => { throw new Error("no se pudo escribir"); } }, enBase.deps);
        assert.deepEqual([r2.creados, r2.errores], [0, 1]);
    });
});

describe("#234 · las consultas de Planillas y la ruta compartida", () => {
    it("marcasSinEntrada pide las marcas del rango sin entrada digitada", async () => {
        const llamadas: any[] = [];
        const db: any = { c_marca_dia: { findMany: async (a: any) => (llamadas.push(a), []) } };
        await marcasSinEntrada(db, { desde: "2026-11-24", hasta: "2026-11-26" });
        assert.deepEqual(llamadas[0].where, { fecha: { gte: new Date("2026-11-24T00:00:00.000Z"), lt: new Date("2026-11-26T00:00:00.000Z") }, hora_entrada_digitada: null });
        assert.equal(llamadas[0].select.is_cubierto_como_comodin, true);
    });

    it("`m_puesto_no_cubierto` cuenta solo las filas sin borrar; `m_refuerzo` cualquiera; ambas por lotes de 1000", async () => {
        const consultas: any[] = [];
        const db: any = {
            m_puesto_no_cubierto: { findMany: async (a: any) => (consultas.push(a), [{ marcaDia_id: 1, deleted_at: null }, { marcaDia_id: 2, deleted_at: new Date() }, { marcaDia_id: null, deleted_at: null }]) },
            m_refuerzo: { findMany: async () => [{ marcaDia_id: 3 }, { marcaDia_id: null }] },
        };
        assert.deepEqual([...(await marcasRegistradasComoNoCubiertas(db, [1, 2, 3]))], [1]);
        assert.deepEqual(consultas[0].where, { marcaDia_id: { in: [1, 2, 3] }, deleted_at: null });
        assert.deepEqual([...(await marcasConRefuerzo(db, [3]))], [3]);
        const muchas = Array.from({ length: 2500 }, (_, i) => i + 1);
        consultas.length = 0;
        await marcasRegistradasComoNoCubiertas(db, muchas);
        assert.equal(consultas.length, 3);
    });

    it("la ruta de revisión corre esta regla junto con las demás (el detalle de las tres está en la prueba de #237)", () => {
        const s = leer("app/api/pnc-automatico/revision/route.ts");
        assert.match(s, /await revisarPncProgramadosDesdeRuta\(req\);/);
        assert.match(s, /puestosNoCubiertos\.errores === 0/);
        const d = leer("utils/pnc/pncAutomaticoDeps.ts");
        assert.match(d, /const puestosNoCubiertos = await revisarPuestosNoCubiertos\(pncAutomaticoDeps\(req\), puestoNoCubiertoDeps\(req\)\);/);
        assert.match(d, /marcasRegistradasComoNoCubiertas\(prisma as any, ids\)/);
    });
});
