import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { FilaCumplimiento } from "../supervision/cumplimiento";
import { cumplimientoDe, periodoDe, ultimoPeriodoCerrado, type ReglaFrecuencia } from "../supervision/frecuencia";
import type { PncAutoDeps } from "./crearPncAutomatico";
import { CONFIG_PNC_DEFECTO } from "./reglas";
import {
    CONFIG_SUPERVISION_PNC_DEFECTO,
    descripcionFueraDeFrecuencia,
    fueraDeFrecuencia,
    parseConfigSupervisionPnc,
    revisarSupervisionesFueraDeFrecuencia,
    textoPeriodo,
    type ConfigSupervisionPnc,
    type SupervisionDeps,
} from "./supervisionFrecuencia";

const server = path.resolve(__dirname, "..", "..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8").replace(/\r\n/g, "\n");
const regla = (o: Partial<ReglaFrecuencia> = {}): ReglaFrecuencia => ({ id: 1, nivel: "contrato", referencia_id: 20, periodo: "semanal", cantidad: 2, tolerancia: 0, ...o });
const HOY = "2026-11-25"; // el último periodo cerrado: semana del 16 al 22 de noviembre; mes de octubre

function fila(puestoId: number, r: ReglaFrecuencia, realizadas: number, periodo = periodoDe("2026-11-16", "semanal")): FilaCumplimiento {
    return { puestoId, hier: { puesto: puestoId, corpo: 30, contrato: 20 }, regla: r, periodo, cumplimiento: cumplimientoDe(r, realizadas, periodo, HOY) };
}

describe("#237 · configuración y criterio de «fuera de frecuencia»", () => {
    it("está APAGADA por defecto; `supervision_pnc_activo` y `supervision_pnc_exceso` la configuran", () => {
        assert.deepEqual(parseConfigSupervisionPnc([]), CONFIG_SUPERVISION_PNC_DEFECTO);
        assert.deepEqual(CONFIG_SUPERVISION_PNC_DEFECTO, { activo: false, exceso: false });
        assert.deepEqual(parseConfigSupervisionPnc([{ variable_name: "supervision_pnc_activo", variable_value: " Sí " }, { variable_name: "supervision_pnc_exceso", variable_value: "true" }]), { activo: true, exceso: true });
        for (const v of ["no", "0", "false", "", "quizá"]) assert.equal(parseConfigSupervisionPnc([{ variable_name: "supervision_pnc_activo", variable_value: v }]).activo, false, v);
    });

    it("faltan: un periodo cerrado por debajo de lo esperado (más allá de la tolerancia); En curso o cumplido, no", () => {
        const cfg = CONFIG_SUPERVISION_PNC_DEFECTO;
        assert.equal(fueraDeFrecuencia(fila(40, regla(), 1), cfg), "faltan");
        assert.equal(fueraDeFrecuencia(fila(40, regla(), 2), cfg), null);
        assert.equal(fueraDeFrecuencia(fila(40, regla({ tolerancia: 1 }), 1), cfg), null);
        assert.equal(fueraDeFrecuencia(fila(40, regla(), 0, periodoDe("2026-11-23", "semanal")), cfg), null, "la semana en curso no se acusa");
    });

    it("el exceso solo cuenta si se activa, y respeta la tolerancia", () => {
        const sobra = fila(40, regla(), 5);
        assert.equal(fueraDeFrecuencia(sobra, { activo: true, exceso: false }), null);
        assert.equal(fueraDeFrecuencia(sobra, { activo: true, exceso: true }), "exceso");
        assert.equal(fueraDeFrecuencia(fila(40, regla({ tolerancia: 3 }), 5), { activo: true, exceso: true }), null, "3 de más con tolerancia 3 no cuenta");
        assert.equal(fueraDeFrecuencia(fila(40, regla(), 2), { activo: true, exceso: true }), null);
    });
});

describe("#237 · texto", () => {
    it("el periodo se escribe corto", () => {
        assert.equal(textoPeriodo(periodoDe("2026-11-16", "semanal")), "16 al 22 nov");
        assert.equal(textoPeriodo(periodoDe("2026-11-25", "semanal")), "23 al 29 nov");
        assert.equal(textoPeriodo(periodoDe("2026-12-01", "semanal")), "30 nov al 6 dic", "cambia de mes");
        assert.equal(textoPeriodo(periodoDe("2026-10-10", "mensual")), "1 al 31 oct");
    });

    it("dice el puesto, cuántas hubo de cuántas, el periodo y de dónde sale la frecuencia", () => {
        const p = periodoDe("2026-11-16", "semanal");
        assert.equal(descripcionFueraDeFrecuencia({ puesto: "P40 - Recepción", contrato: "C-20 - Contrato", motivo: "faltan", realizadas: 1, esperadas: 2, periodo: p, regla: regla() }), "P40 - Recepción (C-20 - Contrato) tuvo 1 de 2 supervisiones requeridas en el periodo del 16 al 22 nov (semanal; frecuencia definida a nivel contrato).");
        assert.equal(descripcionFueraDeFrecuencia({ motivo: "faltan", realizadas: 0, esperadas: 1, periodo: p, regla: regla({ nivel: "puesto", tolerancia: 1 }) }), "El puesto tuvo 0 de 1 supervisión requerida en el periodo del 16 al 22 nov (semanal; frecuencia definida a nivel puesto, con una tolerancia de 1).");
        assert.match(descripcionFueraDeFrecuencia({ puesto: "P40", motivo: "exceso", realizadas: 5, esperadas: 2, periodo: p, regla: regla() }), /^P40 tuvo 5 supervisiones, más de las 2 requeridas/);
    });
});

function fakes(o: { cfg?: ConfigSupervisionPnc | (() => Promise<ConfigSupervisionPnc>); reglas?: ReglaFrecuencia[]; filas?: (desde: string, hasta: string) => FilaCumplimiento[]; abierto?: Set<number> } = {}) {
    const creados: Record<string, any>[] = [];
    const consultas: { desde: string; hasta: string }[] = [];
    let seLeyeronReglas = 0;
    const pnc: PncAutoDeps = {
        hoy: () => HOY,
        ubicacionDePuesto: async () => ({ cliente: 5, corpo: 30, empresa: 1, division: 9, contrato: 20 }),
        buscarAbierto: async (_r, _t, id) => (o.abierto?.has(id) ? { id: 55 } : null),
        buscarPorClave: async () => null,
        crear: async (d) => (creados.push(d), { id: 900 + creados.length }),
        config: async () => CONFIG_PNC_DEFECTO,
        notificar: async () => undefined,
        registrarError: () => undefined,
    };
    const deps: SupervisionDeps = {
        config: typeof o.cfg === "function" ? o.cfg : async () => (o.cfg as ConfigSupervisionPnc | undefined) ?? { activo: true, exceso: false },
        hoy: () => HOY,
        reglas: async () => (seLeyeronReglas++, o.reglas ?? [regla()]),
        cumplimiento: async (_r, p) => (consultas.push({ desde: p.desde, hasta: p.hasta }), o.filas ? o.filas(p.desde, p.hasta) : []),
        textos: async () => () => ({ puesto: "P40 - Recepción", contrato: "C-20 - Contrato" }),
    };
    return { pnc, deps, creados, consultas, leyeronReglas: () => seLeyeronReglas };
}

describe("#237 · la revisión programada de supervisiones fuera de frecuencia", () => {
    it("apagada (por defecto): no lee reglas ni crea nada", async () => {
        const { pnc, deps, creados, consultas, leyeronReglas } = fakes({ cfg: CONFIG_SUPERVISION_PNC_DEFECTO });
        const r = await revisarSupervisionesFueraDeFrecuencia(pnc, deps);
        assert.deepEqual([r.activo, r.revisados, r.creados], [false, 0, 0]);
        assert.deepEqual([consultas.length, creados.length, leyeronReglas()], [0, 0, 0]);
    });

    it("activa pero sin frecuencias cargadas: no hay nada que revisar", async () => {
        const { pnc, deps, creados, consultas } = fakes({ reglas: [] });
        const r = await revisarSupervisionesFueraDeFrecuencia(pnc, deps);
        assert.deepEqual([r.activo, r.revisados, consultas.length, creados.length], [true, 0, 0, 0]);
    });

    it("registra el PNC SUPERVISION_FUERA_FRECUENCIA del puesto que quedó corto en el último periodo cerrado, con la clave del fin del periodo", async () => {
        const rg = regla();
        const { pnc, deps, creados, consultas } = fakes({ reglas: [rg], filas: (d) => [fila(40, rg, 1, periodoDe(d, "semanal")), fila(41, rg, 2, periodoDe(d, "semanal"))] });
        const r = await revisarSupervisionesFueraDeFrecuencia(pnc, deps);
        assert.deepEqual(consultas, [{ desde: "2026-11-16", hasta: "2026-11-23" }], "solo la semana pasada");
        assert.deepEqual([r.revisados, r.creados, r.cumplidos, r.errores], [2, 1, 1, 0]);
        const d = creados[0]!;
        assert.deepEqual([d.regla, d.registro_tabla, d.registro_id, d.puesto_id, d.origen, d.estado], ["SUPERVISION_FUERA_FRECUENCIA", "e_estructura_puesto", 40, 40, "automatico", "abierto"]);
        assert.equal(d.registro_origen, "Supervisiones del 16 al 22 nov (1 de 2)");
        assert.equal(d.tipo_servicio_no_conforme, "Supervisión fuera de frecuencia");
        assert.equal(d.clave_unica, "SUPERVISION_FUERA_FRECUENCIA|e_estructura_puesto|40|2026-11-22");
        assert.match(d.descripcion, /P40 - Recepción \(C-20 - Contrato\) tuvo 1 de 2 supervisiones requeridas en el periodo del 16 al 22 nov/);
        assert.equal(d.persona_origino_pnc, null);
        assert.equal(ultimoPeriodoCerrado(HOY, "semanal").fin, "2026-11-22");
    });

    it("revisa cada tipo de periodo que tenga reglas: la semana pasada y el mes pasado", async () => {
        const sem = regla({ id: 1, periodo: "semanal" });
        const mes = regla({ id: 2, nivel: "puesto", referencia_id: 41, periodo: "mensual", cantidad: 4 });
        const { pnc, deps, creados, consultas } = fakes({ reglas: [sem, mes], filas: (d, h) => (d === "2026-10-01" ? [fila(41, mes, 1, periodoDe("2026-10-01", "mensual"))] : [fila(40, sem, 0, periodoDe(d, "semanal"))]) });
        const r = await revisarSupervisionesFueraDeFrecuencia(pnc, deps);
        assert.deepEqual(consultas, [{ desde: "2026-11-16", hasta: "2026-11-23" }, { desde: "2026-10-01", hasta: "2026-11-01" }]);
        assert.equal(r.creados, 2);
        assert.deepEqual(creados.map((c) => c.clave_unica), ["SUPERVISION_FUERA_FRECUENCIA|e_estructura_puesto|40|2026-11-22", "SUPERVISION_FUERA_FRECUENCIA|e_estructura_puesto|41|2026-10-31"]);
    });

    it("solo cuentan las filas del tipo y del periodo evaluados (una fila de otro tipo o de otro periodo se ignora)", async () => {
        const sem = regla({ id: 1, periodo: "semanal" });
        const { pnc, deps, creados } = fakes({ reglas: [sem], filas: () => [fila(40, sem, 0, periodoDe("2026-11-09", "semanal")), fila(41, regla({ periodo: "mensual" }), 0, periodoDe("2026-10-01", "mensual"))] });
        const r = await revisarSupervisionesFueraDeFrecuencia(pnc, deps);
        assert.deepEqual([r.revisados, creados.length], [0, 0]);
    });

    it("el exceso solo se acusa si se activa", async () => {
        const rg = regla();
        const filas = (d: string) => [fila(40, rg, 6, periodoDe(d, "semanal"))];
        const sin = fakes({ filas });
        assert.equal((await revisarSupervisionesFueraDeFrecuencia(sin.pnc, sin.deps)).creados, 0);
        const con = fakes({ filas, cfg: { activo: true, exceso: true } });
        const r = await revisarSupervisionesFueraDeFrecuencia(con.pnc, con.deps);
        assert.deepEqual([r.creados, r.detalle[0]!.motivo], [1, "exceso"]);
        assert.match(con.creados[0]!.descripcion, /tuvo 6 supervisiones, más de las 2 requeridas/);
    });

    it("repetir la revisión no duplica: un PNC abierto del puesto cuenta como duplicado", async () => {
        const rg = regla();
        const { pnc, deps, creados } = fakes({ filas: (d) => [fila(40, rg, 0, periodoDe(d, "semanal"))], abierto: new Set([40]) });
        const r = await revisarSupervisionesFueraDeFrecuencia(pnc, deps);
        assert.deepEqual([r.creados, r.duplicados, creados.length], [0, 1, 0]);
    });

    it("NUNCA lanza: un fallo de la base se cuenta como error y una configuración ilegible deja la regla apagada", async () => {
        const rg = regla();
        const caida = fakes({ filas: () => { throw new Error("BD caída"); } });
        assert.equal((await revisarSupervisionesFueraDeFrecuencia(caida.pnc, caida.deps)).errores, 1);
        const sinCfg = fakes({ cfg: async () => { throw new Error("sin variables"); }, filas: (d) => [fila(40, rg, 0, periodoDe(d, "semanal"))] });
        const r = await revisarSupervisionesFueraDeFrecuencia(sinCfg.pnc, sinCfg.deps);
        assert.deepEqual([r.activo, sinCfg.creados.length], [false, 0]);
        const enBase = fakes({ filas: (d) => [fila(40, rg, 0, periodoDe(d, "semanal"))] });
        const r2 = await revisarSupervisionesFueraDeFrecuencia({ ...enBase.pnc, crear: async () => { throw new Error("no se pudo escribir"); } }, enBase.deps);
        assert.deepEqual([r2.creados, r2.errores], [0, 1]);
    });
});

describe("#237 · la ruta compartida y la base de datos", () => {
    it("la ruta de revisión corre las tres reglas y su estado es falso si cualquiera tuvo errores", () => {
        const s = leer("app/api/pnc-automatico/revision/route.ts");
        assert.match(s, /const r = await revisarPncProgramadosDesdeRuta\(req\);/);
        assert.match(s, /r\.salidaAnticipada\.errores === 0 && r\.puestosNoCubiertos\.errores === 0 && r\.supervisionFueraFrecuencia\.errores === 0/);
        const d = leer("utils/pnc/pncAutomaticoDeps.ts");
        assert.match(d, /const supervisionFueraFrecuencia = await revisarSupervisionesFueraDeFrecuencia\(pncAutomaticoDeps\(req\), supervisionDeps\(req\)\);/);
        assert.match(d, /cargarReglasFrecuencia\(db as any\)/);
    });

    const dynamicApi = path.resolve(server, "..", "..", "..", "gonzalez-mobile-dynamic-api", "app", "prisma");
    const hayDynamicApi = fs.existsSync(path.join(dynamicApi, "schema.prisma"));

    it("la migración crea n_frecuencia_supervision con una regla por nivel y referencia", { skip: !hayDynamicApi }, () => {
        const dir = fs.readdirSync(path.join(dynamicApi, "migrations")).find((x) => x.endsWith("_frecuencia_supervision"));
        assert.ok(dir, "falta la migración frecuencia_supervision");
        const sql = fs.readFileSync(path.join(dynamicApi, "migrations", dir!, "migration.sql"), "utf8");
        for (const c of ["CREATE TABLE `n_frecuencia_supervision`", "`nivel` VARCHAR(10) NOT NULL", "`referencia_id` INTEGER NOT NULL", "`periodo` VARCHAR(10) NOT NULL", "`cantidad` INTEGER NOT NULL", "`tolerancia` INTEGER NOT NULL DEFAULT 0", "`activo` BOOLEAN NOT NULL DEFAULT true", "UNIQUE INDEX `n_frecuencia_supervision_nivel_referencia_id_key`(`nivel`, `referencia_id`)"]) assert.ok(sql.includes(c), c);
        const schema = fs.readFileSync(path.join(dynamicApi, "schema.prisma"), "utf8").replace(/\r\n/g, "\n");
        const m = schema.slice(schema.indexOf("model n_frecuencia_supervision {"), schema.indexOf("\n}\n", schema.indexOf("model n_frecuencia_supervision {")));
        for (const re of [/\n\s+nivel\s+String\s+@db\.VarChar\(10\)/, /\n\s+referencia_id\s+Int/, /\n\s+cantidad\s+Int/, /\n\s+tolerancia\s+Int\s+@default\(0\)/, /\n\s+activo\s+Boolean\s+@default\(true\)/, /@@unique\(\[nivel, referencia_id\]/]) assert.match(m, re, String(re));
    });
});

describe("#237 · redacción en singular", () => {
    const texto = async (motivo: "faltan" | "exceso", realizadas: number) => {
        const { descripcionFueraDeFrecuencia } = await import("./supervisionFrecuencia");
        return descripcionFueraDeFrecuencia({ motivo, realizadas, esperadas: 1, periodo: { periodo: "semanal", desde: "2026-12-07", fin: "2026-12-13", hasta: "2026-12-14" }, regla: { nivel: "puesto", periodo: "semanal", tolerancia: 0 } });
    };
    it("con una sola supervisión esperada usa el singular", async () => {
        assert.match(await texto("faltan", 0), /tuvo 0 de 1 supervisión requerida en el periodo/);
        assert.match(await texto("exceso", 3), /tuvo 3 supervisiones, más de la 1 requerida en el periodo/);
    });
});
