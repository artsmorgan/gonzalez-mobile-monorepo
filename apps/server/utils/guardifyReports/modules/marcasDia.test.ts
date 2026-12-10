import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { aggregateRows, parseSpec } from "../aggregate";
import { GUARDIFY_REPORT_MODULES } from "../registry";
import { marcaAnteriorDeLaPlaza, marcasDelDia, type MarcaDia } from "../../proveedorDatos/marcas";
import {
    CONFIG_ASISTENCIA_DEFECTO,
    buildMarcasDiaRows,
    clasificarMarca,
    esTurnoPlanificado,
    marcasDia,
    marcasJustificadas,
    parseConfigAsistencia,
    type ConfigAsistencia,
} from "./marcasDia";

const utc = (s: string) => new Date(s.endsWith("Z") ? s : `${s}Z`);
const hora = (h: string) => utc(`1970-01-01T${h}:00`);
let n = 0;
const marca = (o: Partial<MarcaDia> = {}): MarcaDia => ({
    id: ++n, plaza_id: 7, puesto_id: 40, fecha: utc("2026-11-24T00:00:00"), hora_inicio: hora("06:00"), hora_fin: hora("14:00"), tipo_turno: "D",
    hora_entrada_digitada: null, hora_salida_digitada: null, hora_salida_anticipada: null, motivo_ausente: null,
    empleadoFijo_id: 100, empleadoReemplaza_id: null, accionPersonal_id: null, is_dia_excepcion: false, is_puesto_no_cubierto: false, ...o,
});
const cfg = (o: Partial<ConfigAsistencia> = {}): ConfigAsistencia => ({ ...CONFIG_ASISTENCIA_DEFECTO, ...o });
const DESPUES = Date.UTC(2026, 10, 24, 20, 0); // 24-nov 20:00 (ya pasó el turno)
const ANTES = Date.UTC(2026, 10, 24, 5, 0); // 24-nov 05:00 (aún no empieza)
const estado = (m: MarcaDia, ctx: { cfg?: ConfigAsistencia; ahoraMs?: number; justificada?: boolean } = {}) => clasificarMarca(m, { cfg: ctx.cfg ?? cfg(), ahoraMs: ctx.ahoraMs ?? DESPUES, justificada: ctx.justificada ?? false });

describe("#228 · marcas_dia: estado de asistencia de un turno", () => {
    it("entrada a tiempo: asistió, esperado y a tiempo", () => {
        const c = estado(marca({ hora_entrada_digitada: utc("2026-11-24T05:58:00") }))!;
        assert.deepEqual([c.estado, c.esperado, c.asistio, c.a_tiempo, c.minutos_tardia], ["Asistió", 1, 1, 1, 0]);
    });

    it("la tolerancia de tardía es la misma de hoy: dentro cuenta a tiempo; fuera es «Asistió con tardía» y asistió igual", () => {
        const t = cfg({ toleranciaMin: 5 });
        assert.deepEqual([estado(marca({ hora_entrada_digitada: utc("2026-11-24T06:05:00") }), { cfg: t })!.estado, estado(marca({ hora_entrada_digitada: utc("2026-11-24T06:05:00") }), { cfg: t })!.a_tiempo], ["Asistió", 1]);
        const c = estado(marca({ hora_entrada_digitada: utc("2026-11-24T06:12:00") }), { cfg: t })!;
        assert.deepEqual([c.estado, c.esperado, c.asistio, c.a_tiempo, c.minutos_tardia], ["Asistió con tardía", 1, 1, 0, 12]);
    });

    it("`asistencia_cuenta_tardia = no`: la tardía sigue esperada pero no cuenta como asistida", () => {
        const c = estado(marca({ hora_entrada_digitada: utc("2026-11-24T06:30:00") }), { cfg: cfg({ cuentaTardia: false }) })!;
        assert.deepEqual([c.estado, c.esperado, c.asistio], ["Asistió con tardía", 1, 0]);
    });

    it("sin entrada: Pendiente (esperado 0) hasta pasar el inicio más la tolerancia; después Ausente (esperado 1)", () => {
        const p = estado(marca(), { ahoraMs: ANTES })!;
        assert.deepEqual([p.estado, p.esperado, p.asistio], ["Pendiente", 0, 0]);
        const t = cfg({ toleranciaMin: 10 });
        assert.equal(estado(marca(), { cfg: t, ahoraMs: Date.UTC(2026, 10, 24, 6, 9) })!.estado, "Pendiente");
        const a = estado(marca(), { cfg: t, ahoraMs: Date.UTC(2026, 10, 24, 6, 10) })!;
        assert.deepEqual([a.estado, a.esperado, a.asistio, a.a_tiempo], ["Ausente", 1, 0, 0]);
    });

    it("puesto no cubierto: «No cubierto», esperado y sin asistencia", () => {
        const c = estado(marca({ empleadoFijo_id: null, is_puesto_no_cubierto: true }))!;
        assert.deepEqual([c.estado, c.esperado, c.asistio], ["No cubierto", 1, 0]);
    });

    it("ausencia justificada: se excluye del esperado; con `asistencia_excluye_justificadas = no` sí se espera", () => {
        const j = estado(marca(), { justificada: true })!;
        assert.deepEqual([j.estado, j.esperado, j.asistio], ["Ausente justificado", 0, 0]);
        assert.equal(estado(marca(), { justificada: true, cfg: cfg({ excluyeJustificadas: false }) })!.esperado, 1);
        // una persona que sí entró no es una ausencia, aunque tenga una acción
        assert.equal(estado(marca({ hora_entrada_digitada: utc("2026-11-24T06:00:00") }), { justificada: true })!.estado, "Asistió");
    });

    it("si lo cubrió un reemplazo que entró, el turno cuenta como asistido", () => {
        const c = estado(marca({ empleadoFijo_id: 100, empleadoReemplaza_id: 200, hora_entrada_digitada: utc("2026-11-24T06:00:00") }))!;
        assert.deepEqual([c.estado, c.esperado, c.asistio], ["Asistió", 1, 1]);
    });

    it("un turno nocturno que cruza la medianoche termina al día siguiente", () => {
        const c = estado(marca({ tipo_turno: "N", hora_inicio: hora("22:00"), hora_fin: hora("06:00") }), { ahoraMs: Date.UTC(2026, 10, 24, 21, 0) })!;
        assert.equal(c.finMs - c.inicioMs, 8 * 60 * 60_000);
        assert.equal(c.estado, "Pendiente");
    });

    it("no son turnos planificados: día de excepción, libre, sin horario, plaza sin titular", () => {
        for (const m of [marca({ is_dia_excepcion: true }), marca({ tipo_turno: "L" }), marca({ tipo_turno: null }), marca({ hora_inicio: null }), marca({ empleadoFijo_id: null })]) {
            assert.equal(esTurnoPlanificado(m), false);
            assert.equal(estado(m), null);
        }
    });

    it("lee las horas como hora de pared (UTC) aunque vengan como texto", () => {
        const c = estado(marca({ fecha: "2026-11-24", hora_inicio: "06:00:00", hora_fin: "14:00:00", hora_entrada_digitada: "2026-11-24 06:20:00" }), { cfg: cfg({ toleranciaMin: 5 }) })!;
        assert.deepEqual([c.estado, c.minutos_tardia], ["Asistió con tardía", 20]);
    });
});

describe("#228 · configuración de asistencia (supuestos configurables)", () => {
    it("sin variables usa los valores por defecto del acuerdo", () => {
        assert.deepEqual(parseConfigAsistencia([]), CONFIG_ASISTENCIA_DEFECTO);
        assert.equal(CONFIG_ASISTENCIA_DEFECTO.cuentaTardia, true);
        assert.equal(CONFIG_ASISTENCIA_DEFECTO.excluyeJustificadas, true);
        assert.equal(CONFIG_ASISTENCIA_DEFECTO.toleranciaMin, 0);
    });
    it("lee la tolerancia, los dos interruptores y la lista de acciones; lo inválido vuelve al valor por defecto", () => {
        const c = parseConfigAsistencia([
            { variable_name: "monitoring_post_minutes", variable_value: "7" },
            { variable_name: "asistencia_cuenta_tardia", variable_value: "no" },
            { variable_name: "asistencia_excluye_justificadas", variable_value: "0" },
            { variable_name: "asistencia_acciones_justificadas", variable_value: " pcg , vcd " },
        ]);
        assert.deepEqual(c, { toleranciaMin: 7, cuentaTardia: false, excluyeJustificadas: false, accionesJustificadas: ["PCG", "VCD"] });
        const malo = parseConfigAsistencia([{ variable_name: "monitoring_post_minutes", variable_value: "abc" }, { variable_name: "asistencia_cuenta_tardia", variable_value: "" }, { variable_name: "asistencia_acciones_justificadas", variable_value: " , " }]);
        assert.deepEqual(malo, CONFIG_ASISTENCIA_DEFECTO);
    });
});

const tablas: Record<string, any[]> = {
    c_tipo_accion: [{ id: 1, codigo: "PCG" }, { id: 2, codigo: "AUS" }, { id: 3, codigo: "VCD" }],
    c_ausencia: [{ id: 50, tipo: "INJ" }, { id: 51, tipo: "JUS" }],
    c_accion_personal: [
        { id: 10, empleado_id: 100, tipoAccion_id: 1, ausencia_id: null, fecha_inicio: utc("2026-11-20T00:00:00"), fecha_fin: utc("2026-11-26T00:00:00"), fecha_reversion: null }, // permiso con goce: cubre el 24
        { id: 11, empleado_id: 101, tipoAccion_id: 2, ausencia_id: 50, fecha_inicio: utc("2026-11-24T00:00:00"), fecha_fin: utc("2026-11-24T00:00:00"), fecha_reversion: null }, // ausencia injustificada
        { id: 12, empleado_id: 102, tipoAccion_id: 2, ausencia_id: 51, fecha_inicio: utc("2026-11-24T00:00:00"), fecha_fin: utc("2026-11-24T00:00:00"), fecha_reversion: null }, // ausencia justificada
        { id: 13, empleado_id: 103, tipoAccion_id: 3, ausencia_id: null, fecha_inicio: utc("2026-11-20T00:00:00"), fecha_fin: null, fecha_reversion: utc("2026-11-23T00:00:00") }, // vacaciones revertidas
        { id: 14, empleado_id: 104, tipoAccion_id: 3, ausencia_id: null, fecha_inicio: utc("2026-12-01T00:00:00"), fecha_fin: utc("2026-12-05T00:00:00"), fecha_reversion: null }, // vacaciones de otro periodo
        { id: 15, empleado_id: 105, tipoAccion_id: 99, ausencia_id: null, fecha_inicio: utc("2026-11-24T00:00:00"), fecha_fin: null, fecha_reversion: null }, // entrada tardía (no justifica)
    ],
};
const dbJust = new Proxy({}, { get: (_t, name: string) => ({ findMany: async () => tablas[name] ?? [] }) }) as any;

describe("#228 · marcas_dia: ausencias justificadas", () => {
    it("justifican: permiso vigente del titular y ausencia registrada como justificada; no: injustificada, revertida, otro periodo, otro tipo", async () => {
        const ms = [marca({ id: 1, empleadoFijo_id: 100 }), marca({ id: 2, empleadoFijo_id: 101 }), marca({ id: 3, empleadoFijo_id: 102 }), marca({ id: 4, empleadoFijo_id: 103 }), marca({ id: 5, empleadoFijo_id: 104 }), marca({ id: 6, empleadoFijo_id: 105 })];
        const j = await marcasJustificadas(dbJust, ms, cfg());
        assert.deepEqual([...j].sort(), [1, 3]);
    });
    it("la marca que referencia su acción (`accionPersonal_id`) también se justifica, y una que sí entró no se evalúa", async () => {
        const j = await marcasJustificadas(dbJust, [marca({ id: 20, empleadoFijo_id: 999, accionPersonal_id: 10 }), marca({ id: 21, empleadoFijo_id: 100, hora_entrada_digitada: utc("2026-11-24T06:00:00") })], cfg());
        assert.deepEqual([...j], [20]);
    });
    it("con otra lista de acciones, lo que no está en la lista deja de justificar", async () => {
        const j = await marcasJustificadas(dbJust, [marca({ id: 30, empleadoFijo_id: 100 })], cfg({ accionesJustificadas: ["VCD"] }));
        assert.equal(j.size, 0);
    });
});

describe("#228 · marcas_dia: filas completas, alcance y agregados", () => {
    const todas: Record<string, any[]> = {
        n_mobile_variables: [{ variable_name: "monitoring_post_minutes", variable_value: "5" }],
        e_estructura_puesto: [{ id: 40, sucursal_id: 30, codigo: "P40", nombre: "Recepción" }, { id: 41, sucursal_id: 31, codigo: "P41", nombre: "Garita" }],
        e_estructura_sucursal: [{ id: 30, contrato_id: 20, nombre: "Sede", nro_sucursal: "S1" }, { id: 31, contrato_id: 21, nombre: "Otra", nro_sucursal: null }],
        e_estructura_contrato: [{ id: 20, cliente_id: 5, empresa_id: 1, division_id: 9, nombre: "Contrato", nro_contrato: "C-20" }, { id: 21, cliente_id: 6, empresa_id: 1, division_id: 8, nombre: "Otro", nro_contrato: null }],
        e_estructura_empresa: [{ id: 1, nombre: "Gonzalez", codigo: "G" }],
        e_estructura_cliente: [{ id: 5, nombre: "Cliente 5" }, { id: 6, nombre: "Cliente 6" }],
        n_division: [{ id: 9, nombre: "Seguridad" }, { id: 8, nombre: "Aseo y Limpieza" }],
        c_empleado: [{ id: 100, codigo: "E100", cedula: "1-0100-0100", nombre: "Ana", primer_apellido: "Soto", segundo_apellido: null }, { id: 200, codigo: "E200", cedula: "2", nombre: "Beto", primer_apellido: "Mora", segundo_apellido: null }, { id: 101, codigo: "E101", cedula: "3", nombre: "Caro", primer_apellido: "Vega", segundo_apellido: null }],
        e_estructura_plazas: [{ id: 7, nombre: "Plaza 7", codigo_plaza: "PL7" }],
        c_tipo_accion: tablas.c_tipo_accion, c_ausencia: tablas.c_ausencia, c_accion_personal: [],
    };
    const db = new Proxy({}, {
        get: (_t, name: string) => ({
            findMany: async (args: any = {}) => {
                const ids: number[] | undefined = args.where?.id?.in;
                return (todas[name] ?? []).filter((r) => !ids || ids.includes(r.id));
            },
        }),
    }) as any;
    const ms = [
        marca({ id: 501, puesto_id: 40, empleadoFijo_id: 100, hora_entrada_digitada: utc("2026-11-24T05:58:00") }), // a tiempo
        marca({ id: 502, puesto_id: 40, empleadoFijo_id: 101, hora_entrada_digitada: utc("2026-11-24T06:20:00"), hora_salida_anticipada: hora("12:00") }), // tardía, salida anticipada
        marca({ id: 503, puesto_id: 41, empleadoFijo_id: 100, empleadoReemplaza_id: 200, hora_entrada_digitada: utc("2026-11-24T06:00:00") }), // reemplazo entró
        marca({ id: 504, puesto_id: 41, empleadoFijo_id: 101, motivo_ausente: "ENF" }), // ausente
        marca({ id: 505, puesto_id: 41, empleadoFijo_id: null, is_puesto_no_cubierto: true }), // no cubierto
        marca({ id: 506, puesto_id: 41, is_dia_excepcion: true }), // no cuenta
    ];

    it("una fila por turno planificado, con jerarquía, nombres y las columnas del contrato", async () => {
        const rows = await buildMarcasDiaRows(db, ms, null, DESPUES);
        assert.deepEqual(rows.map((r) => r.id), [501, 502, 503, 504, 505]);
        const r1 = rows.find((r) => r.id === 501)!;
        for (const k of ["fecha", "turno", "hora_inicio", "hora_fin", "empleado", "cedula", "estado", "entrada", "salida", "minutos_tardia", "salida_anticipada", "reemplazo", "reemplazo_cedula", "motivo_ausencia", "esperado", "asistio", "a_tiempo", "empresa", "cliente", "division", "contrato", "sucursal", "puesto", "plaza"]) assert.ok(k in r1, k);
        assert.deepEqual([r1.fecha, r1.turno, r1.hora_inicio, r1.hora_fin, r1.empleado, r1.cedula, r1.estado], ["2026-11-24T00:00:00", "Diurno", "2026-11-24T06:00:00", "2026-11-24T14:00:00", "E100 - Ana Soto", "1-0100-0100", "Asistió"]);
        assert.deepEqual([r1.empresa, r1.cliente, r1.division, r1.contrato, r1.sucursal, r1.puesto, r1.plaza], ["G - Gonzalez", "Cliente 5", "Seguridad", "C-20 - Contrato", "S1 - Sede", "P40 - Recepción", "Plaza 7"]);
        const r2 = rows.find((r) => r.id === 502)!; // tolerancia 5 de n_mobile_variables
        assert.deepEqual([r2.estado, r2.minutos_tardia, r2.salida_anticipada, r2.a_tiempo], ["Asistió con tardía", 20, "Sí", 0]);
        assert.equal(rows.find((r) => r.id === 503)!.reemplazo, "E200 - Beto Mora");
        assert.equal(rows.find((r) => r.id === 503)!.reemplazo_cedula, "2", "la cédula de quien cubre viaja en su propia columna (#228)");
        assert.equal(rows.find((r) => r.id === 501)!.reemplazo_cedula, null, "sin reemplazo, la columna va vacía");
        const r4 = rows.find((r) => r.id === 504)!;
        assert.deepEqual([r4.estado, r4.motivo_ausencia, r4.esperado, r4.asistio], ["Ausente", "ENF", 1, 0]);
        assert.equal(rows.find((r) => r.id === 505)!.estado, "No cubierto");
    });

    it("con alcance: solo los puestos dentro; alcance vacío no ve nada", async () => {
        assert.deepEqual((await buildMarcasDiaRows(db, ms, [{ nivel: "contrato", id: 20 }], DESPUES)).map((r) => r.id), [501, 502]);
        assert.deepEqual((await buildMarcasDiaRows(db, ms, [{ nivel: "division", id: 8 }], DESPUES)).map((r) => r.id), [503, 504, 505]);
        assert.deepEqual(await buildMarcasDiaRows(db, ms, [], DESPUES), []);
    });

    it("el agregado de Guardify: suma de esperado, asistio y a_tiempo por división y por día de `fecha`", async () => {
        const rows = await buildMarcasDiaRows(db, ms, null, DESPUES);
        const spec = parseSpec(JSON.stringify([
            { id: "porDivision", metrics: [{ agg: "sum", col: "esperado" }, { agg: "sum", col: "asistio" }, { agg: "sum", col: "a_tiempo" }], group: "division" },
            { id: "porDia", metrics: [{ agg: "sum", col: "esperado" }, { agg: "sum", col: "asistio" }], group: "fecha", bucket: "day" },
        ]));
        const out: any = aggregateRows(rows, spec);
        const seg = out.widgets.porDivision.rows.find((r: any) => r.key === "Seguridad");
        assert.deepEqual([seg.sum_esperado, seg.sum_asistio, seg.sum_a_tiempo], [2, 2, 1]); // 501 a tiempo y 502 con tardía
        const aseo = out.widgets.porDivision.rows.find((r: any) => r.key === "Aseo y Limpieza");
        assert.deepEqual([aseo.sum_esperado, aseo.sum_asistio], [3, 1]); // 503 asistió; 504 ausente; 505 no cubierto
        assert.deepEqual(out.widgets.porDia.rows.map((r: any) => [r.key, r.sum_esperado, r.sum_asistio]), [["2026-11-24", 5, 3]]);
    });
});

describe("#228 · capa de datos de turnos y marcas (proveedorDatos/marcas.ts)", () => {
    it("marcasDelDia arma el filtro por día, rango (hasta exclusivo), puesto, plaza y persona", async () => {
        const llamadas: any[] = [];
        const db: any = { c_marca_dia: { findMany: async (a: any) => (llamadas.push(a), []) } };
        await marcasDelDia(db, { fecha: "2026-11-24", puestoId: 40, plazaId: 7, empleadoId: 100 });
        assert.deepEqual(llamadas[0].where.fecha, new Date("2026-11-24T00:00:00.000Z"));
        assert.deepEqual([llamadas[0].where.puesto_id, llamadas[0].where.plaza_id], [40, 7]);
        assert.deepEqual(llamadas[0].where.OR, [{ empleadoFijo_id: 100 }, { empleadoReemplaza_id: 100 }]);
        await marcasDelDia(db, { desde: "2026-11-01", hasta: "2026-12-01", puestoIds: [1, 2] });
        assert.deepEqual(llamadas[1].where.fecha, { gte: new Date("2026-11-01T00:00:00.000Z"), lt: new Date("2026-12-01T00:00:00.000Z") });
        assert.deepEqual(llamadas[1].where.puesto_id, { in: [1, 2] });
    });

    it("marcaAnteriorDeLaPlaza busca la de un día anterior o, el mismo día, la que empezó antes, sin la propia", async () => {
        const llamadas: any[] = [];
        const db: any = { c_marca_dia: { findMany: async () => [], findFirst: async (a: any) => (llamadas.push(a), { id: 9 }) } };
        const r = await marcaAnteriorDeLaPlaza(db, { plazaId: 7, fecha: "2026-11-24", horaInicio: hora("14:00"), excluirId: 55 });
        assert.deepEqual(r, { id: 9 } as any);
        const w = llamadas[0].where;
        assert.equal(w.plaza_id, 7);
        assert.deepEqual(w.id, { not: 55 });
        assert.deepEqual(w.OR, [{ fecha: { lt: new Date("2026-11-24T00:00:00.000Z") } }, { fecha: new Date("2026-11-24T00:00:00.000Z"), hora_inicio: { lt: hora("14:00") } }]);
        assert.deepEqual(llamadas[0].orderBy, [{ fecha: "desc" }, { hora_inicio: "desc" }, { id: "desc" }]);
    });

    it("las marcas del reporte se leen SOLO por la capa intermedia (el módulo no toca c_marca_dia por su cuenta)", () => {
        const src = fs.readFileSync(path.resolve(__dirname, "marcasDia.ts"), "utf8");
        assert.equal(/c_marca_dia\./.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")), false);
        assert.match(src, /marcasDelDia\(db as any, \{ desde: p\.from, hasta: p\.to \}\)/);
    });
});

describe("#228 · marcas_dia: el módulo", () => {
    it("está registrado para Guardify, con alcance y las claves de la tabla", () => {
        assert.equal(GUARDIFY_REPORT_MODULES.marcas_dia?.id, "marcas_dia");
        assert.equal(marcasDia.supportsScope, true);
        assert.equal(marcasDia.defaultSort, "fecha");
        for (const k of ["division", "estado", "turno", "empleado"]) assert.ok(marcasDia.filterKeys.includes(k), k);
    });

    it("declara claves que existen en la fila", async () => {
        const db: any = new Proxy({}, { get: (_t, name: string) => ({ findMany: async () => (name === "e_estructura_puesto" ? [{ id: 40, sucursal_id: 30 }] : []) }) });
        const rows = await buildMarcasDiaRows(db, [marca({ puesto_id: 40, hora_entrada_digitada: utc("2026-11-24T06:00:00") })], null, DESPUES);
        const keys = Object.keys(rows[0]!);
        for (const k of [...marcasDia.searchKeys, ...marcasDia.filterKeys, ...marcasDia.sortKeys, marcasDia.defaultSort]) assert.ok(keys.includes(k), k);
    });
});
