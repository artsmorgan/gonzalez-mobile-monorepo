import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateRows, parseSpec } from "../guardifyReports/aggregate";
import { GUARDIFY_REPORT_MODULES } from "../guardifyReports/registry";
import { buildCumplimientoRows, cumplimientoSupervisiones, mapCumplimientoRow } from "../guardifyReports/modules/cumplimientoSupervisiones";
import { calcularCumplimiento, cargarReglasFrecuencia, puestosDeReglas } from "./cumplimiento";
import { cumplimientoDe, normalizarRegla, normalizarReglas, periodoDe, periodosEnRango, reglaDePuesto, ultimoPeriodoCerrado, type ReglaFrecuencia } from "./frecuencia";

const regla = (o: Partial<ReglaFrecuencia> = {}): ReglaFrecuencia => ({ id: 1, nivel: "contrato", referencia_id: 20, periodo: "mensual", cantidad: 2, tolerancia: 0, ...o });

describe("#235 · reglas de frecuencia de supervisión", () => {
    it("una fila válida se normaliza; la tolerancia por defecto es 0", () => {
        assert.deepEqual(normalizarRegla({ id: 5, nivel: " Contrato ", referencia_id: "20", periodo: "MENSUAL", cantidad: "2", tolerancia: null, activo: true }), regla({ id: 5 }));
        assert.equal(normalizarRegla({ id: 6, nivel: "puesto", referencia_id: 40, periodo: "semanal", cantidad: 1, tolerancia: 1 })!.tolerancia, 1);
    });

    it("las inactivas o mal cargadas (nivel, periodo, referencia o cantidad inválidos) no cuentan", () => {
        const buena = { id: 1, nivel: "puesto", referencia_id: 1, periodo: "semanal", cantidad: 1 };
        assert.ok(normalizarRegla(buena));
        for (const mala of [{ ...buena, activo: false }, { ...buena, activo: 0 }, { ...buena, nivel: "division" }, { ...buena, periodo: "diario" }, { ...buena, referencia_id: 0 }, { ...buena, referencia_id: "x" }, { ...buena, cantidad: 0 }, { ...buena, cantidad: -1 }, { ...buena, cantidad: 1.5 }, { ...buena, cantidad: "" }]) assert.equal(normalizarRegla(mala), null, JSON.stringify(mala));
        for (const v of [null, undefined]) assert.equal(normalizarRegla(v), null);
        assert.equal(normalizarReglas([buena, { ...buena, cantidad: 0 }, null]).length, 1);
        assert.equal(normalizarRegla({ ...buena, tolerancia: -2 })!.tolerancia, 0);
    });

    it("para un puesto manda la regla más específica: puesto, luego sucursal, luego contrato", () => {
        const contrato = regla({ id: 1, nivel: "contrato", referencia_id: 20, cantidad: 4 });
        const sucursal = regla({ id: 2, nivel: "sucursal", referencia_id: 30, cantidad: 3 });
        const puesto = regla({ id: 3, nivel: "puesto", referencia_id: 40, cantidad: 2 });
        const todas = [contrato, sucursal, puesto];
        assert.equal(reglaDePuesto({ puesto: 40, corpo: 30, contrato: 20 }, todas)!.id, 3);
        assert.equal(reglaDePuesto({ puesto: 41, corpo: 30, contrato: 20 }, todas)!.id, 2);
        assert.equal(reglaDePuesto({ puesto: 42, corpo: 31, contrato: 20 }, todas)!.id, 1);
        assert.equal(reglaDePuesto({ puesto: 43, corpo: 32, contrato: 21 }, todas), null);
        assert.equal(reglaDePuesto({ puesto: 43 }, todas), null);
    });
});

describe("#235 · periodos", () => {
    it("la semana va de lunes a domingo y el mes es el calendario", () => {
        assert.deepEqual(periodoDe("2026-11-25", "semanal"), { periodo: "semanal", desde: "2026-11-23", fin: "2026-11-29", hasta: "2026-11-30" });
        assert.equal(periodoDe("2026-11-23", "semanal").desde, "2026-11-23", "un lunes es el inicio");
        assert.equal(periodoDe("2026-11-29", "semanal").desde, "2026-11-23", "un domingo es el final");
        assert.deepEqual(periodoDe("2026-11-25", "mensual"), { periodo: "mensual", desde: "2026-11-01", fin: "2026-11-30", hasta: "2026-12-01" });
        assert.deepEqual(periodoDe("2026-12-15", "mensual"), { periodo: "mensual", desde: "2026-12-01", fin: "2026-12-31", hasta: "2027-01-01" });
        assert.equal(periodoDe("2028-02-10", "mensual").fin, "2028-02-29", "año bisiesto");
        assert.throws(() => periodoDe("no es fecha", "semanal"), RangeError);
    });

    it("los periodos que tocan un rango (hasta exclusivo), en orden", () => {
        assert.deepEqual(periodosEnRango("2026-11-25", "2026-12-08", "semanal").map((p) => p.desde), ["2026-11-23", "2026-11-30", "2026-12-07"]);
        assert.deepEqual(periodosEnRango("2026-11-25", "2026-11-30", "semanal").map((p) => p.desde), ["2026-11-23"], "el 30 no entra: es exclusivo");
        assert.deepEqual(periodosEnRango("2026-10-20", "2026-12-02", "mensual").map((p) => p.desde), ["2026-10-01", "2026-11-01", "2026-12-01"]);
        for (const [a, b] of [["2026-11-25", "2026-11-25"], ["2026-11-25", "2026-11-01"], ["x", "2026-12-01"]]) assert.deepEqual(periodosEnRango(a!, b!, "semanal"), []);
        assert.equal(periodosEnRango("2000-01-01", "2026-12-01", "semanal", 10).length, 10, "tiene un tope");
    });

    it("el último periodo cerrado es la semana o el mes anterior", () => {
        assert.deepEqual([ultimoPeriodoCerrado("2026-11-25", "semanal").desde, ultimoPeriodoCerrado("2026-11-25", "semanal").fin], ["2026-11-16", "2026-11-22"]);
        assert.deepEqual([ultimoPeriodoCerrado("2026-11-23", "semanal").desde, ultimoPeriodoCerrado("2026-11-23", "semanal").fin], ["2026-11-16", "2026-11-22"]);
        assert.deepEqual([ultimoPeriodoCerrado("2026-11-25", "mensual").desde, ultimoPeriodoCerrado("2026-11-25", "mensual").fin], ["2026-10-01", "2026-10-31"]);
        assert.equal(ultimoPeriodoCerrado("2027-01-05", "mensual").desde, "2026-12-01");
    });
});

describe("#235 · cumplimiento de un periodo", () => {
    const sem = periodoDe("2026-11-16", "semanal"); // 16 al 22 de noviembre

    it("mientras el periodo no termina está «En curso»; terminado, Cumplido o Incompleto", () => {
        assert.equal(cumplimientoDe({ cantidad: 2, tolerancia: 0 }, 0, sem, "2026-11-22").estado, "En curso", "el último día todavía cuenta");
        assert.equal(cumplimientoDe({ cantidad: 2, tolerancia: 0 }, 2, sem, "2026-11-23").estado, "Cumplido");
        assert.equal(cumplimientoDe({ cantidad: 2, tolerancia: 0 }, 1, sem, "2026-11-23").estado, "Incompleto");
    });

    it("la tolerancia deja pasar las que falten hasta ese número", () => {
        assert.equal(cumplimientoDe({ cantidad: 3, tolerancia: 1 }, 2, sem, "2026-12-01").estado, "Cumplido");
        assert.equal(cumplimientoDe({ cantidad: 3, tolerancia: 1 }, 1, sem, "2026-12-01").estado, "Incompleto");
    });

    it("las cumplidas no pasan de las esperadas; faltantes y excedentes salen aparte", () => {
        assert.deepEqual(cumplimientoDe({ cantidad: 2, tolerancia: 0 }, 5, sem, "2026-12-01"), { esperadas: 2, realizadas: 5, cumplidas: 2, faltantes: 0, excedentes: 3, estado: "Cumplido" });
        assert.deepEqual(cumplimientoDe({ cantidad: 2, tolerancia: 0 }, 1, sem, "2026-12-01"), { esperadas: 2, realizadas: 1, cumplidas: 1, faltantes: 1, excedentes: 0, estado: "Incompleto" });
        assert.equal(cumplimientoDe({ cantidad: 2, tolerancia: 0 }, -3, sem, "2026-12-01").realizadas, 0);
    });
});

// ---------------------------------------------------------------------------------------------------------------------------------

const utc = (s: string) => new Date(`${s}T00:00:00.000Z`);
const tablas: Record<string, any[]> = {
    n_frecuencia_supervision: [
        { id: 1, nivel: "contrato", referencia_id: 20, periodo: "mensual", cantidad: 2, tolerancia: 0, activo: true },
        { id: 2, nivel: "puesto", referencia_id: 40, periodo: "semanal", cantidad: 1, tolerancia: 0, activo: true },
        { id: 3, nivel: "contrato", referencia_id: 21, periodo: "mensual", cantidad: 9, tolerancia: 0, activo: false },
    ],
    e_estructura_contrato: [{ id: 20, cliente_id: 5, empresa_id: 1, division_id: 9, nombre: "Contrato", nro_contrato: "C-20" }, { id: 21, cliente_id: 6, empresa_id: 1, division_id: 8, nombre: "Otro", nro_contrato: null }],
    e_estructura_sucursal: [{ id: 30, contrato_id: 20, nombre: "Sede", nro_sucursal: "S1" }, { id: 31, contrato_id: 21, nombre: "Otra", nro_sucursal: null }],
    e_estructura_puesto: [
        { id: 40, sucursal_id: 30, codigo: "P40", nombre: "Recepción", deleted: null, fecha_inactivacion: null },
        { id: 41, sucursal_id: 30, codigo: "P41", nombre: "Garita", deleted: null, fecha_inactivacion: null },
        { id: 42, sucursal_id: 31, codigo: "P42", nombre: "Bodega", deleted: null, fecha_inactivacion: null },
        { id: 43, sucursal_id: 30, codigo: "P43", nombre: "Cerrado", deleted: null, fecha_inactivacion: new Date("2026-01-01") },
    ],
    e_estructura_empresa: [{ id: 1, nombre: "Gonzalez", codigo: "G" }],
    e_estructura_cliente: [{ id: 5, nombre: "Cliente 5" }, { id: 6, nombre: "Cliente 6" }],
    n_division: [{ id: 9, nombre: "Seguridad" }, { id: 8, nombre: "Aseo y Limpieza" }],
    c_checklist_supervision: [
        { id: 1, puesto_id: 40, fecha: utc("2026-11-17"), isActive: true },
        { id: 2, puesto_id: 41, fecha: utc("2026-11-03"), isActive: true },
        { id: 3, puesto_id: 41, fecha: utc("2026-11-20"), isActive: true },
        { id: 4, puesto_id: 41, fecha: utc("2026-11-21"), isActive: false }, // anulado: no cuenta
        { id: 5, puesto_id: 42, fecha: utc("2026-11-10"), isActive: true }, // sin regla
    ],
};
const get = (obj: any, k: string) => obj?.[k];
const db = new Proxy({}, {
    get: (_t, name: string) => ({
        findMany: async (args: any = {}) => {
            const w = args.where ?? {};
            return (tablas[name] ?? []).filter((r) =>
                (!w.id?.in || w.id.in.includes(r.id)) && (!w.sucursal_id?.in || w.sucursal_id.in.includes(r.sucursal_id)) && (!w.contrato_id?.in || w.contrato_id.in.includes(r.contrato_id)) &&
                (!w.puesto_id?.in || w.puesto_id.in.includes(r.puesto_id)) && (w.activo === undefined || r.activo === w.activo) && (w.isActive === undefined || r.isActive === w.isActive) &&
                (!w.fecha?.gte || r.fecha >= w.fecha.gte) && (!w.fecha?.lt || r.fecha < w.fecha.lt) && (get(w, "deleted") === undefined || r.deleted == null));
        },
    }),
}) as any;
const HOY = "2026-11-25";

describe("#235 · cálculo del cumplimiento sobre la base", () => {
    it("lee solo las reglas activas y válidas; sin la tabla (migración sin aplicar) no hay reglas", async () => {
        assert.deepEqual((await cargarReglasFrecuencia(db)).map((r) => r.id), [1, 2]);
        const caida: any = { n_frecuencia_supervision: { findMany: async () => { throw new Error("Table doesn't exist"); } } };
        const orig = console.warn;
        console.warn = () => undefined;
        try { assert.deepEqual(await cargarReglasFrecuencia(caida), []); } finally { console.warn = orig; }
    });

    it("los puestos con regla: los nombrados, los de las sucursales y los de los contratos nombrados, sin los dados de baja", async () => {
        assert.deepEqual((await puestosDeReglas(db, await cargarReglasFrecuencia(db))).sort(), [40, 41]);
    });

    it("cada puesto con su regla más específica y sus supervisiones por periodo, sin contar las anuladas ni las de otro puesto", async () => {
        const reglas = await cargarReglasFrecuencia(db);
        const filas = await calcularCumplimiento(db, reglas, { desde: "2026-11-16", hasta: "2026-11-30", hoy: HOY, scope: null });
        const de = (p: number) => filas.filter((f) => f.puestoId === p);
        // puesto 40: regla de puesto (semanal, 1); semanas del 16 y del 23
        assert.deepEqual(de(40).map((f) => [f.periodo.desde, f.regla.id, f.cumplimiento.realizadas, f.cumplimiento.estado]), [["2026-11-16", 2, 1, "Cumplido"], ["2026-11-23", 2, 0, "En curso"]]);
        // puesto 41: regla del contrato (mensual, 2); noviembre completo (3 y 20 de noviembre; la anulada no cuenta); el mes sigue en curso
        assert.deepEqual(de(41).map((f) => [f.periodo.desde, f.regla.id, f.cumplimiento.realizadas, f.cumplimiento.esperadas, f.cumplimiento.estado]), [["2026-11-01", 1, 2, 2, "En curso"]]);
        assert.equal(de(42).length, 0, "un puesto sin regla no aparece");
    });

    it("con alcance restringe por estructura; sin reglas devuelve vacío sin consultar nada más", async () => {
        const reglas = await cargarReglasFrecuencia(db);
        assert.deepEqual((await calcularCumplimiento(db, reglas, { desde: "2026-11-16", hasta: "2026-11-30", hoy: HOY, scope: [{ nivel: "contrato", id: 21 }] })), []);
        assert.deepEqual([...new Set((await calcularCumplimiento(db, reglas, { desde: "2026-11-16", hasta: "2026-11-30", hoy: HOY, scope: [{ nivel: "division", id: 9 }] })).map((f) => f.puestoId))].sort(), [40, 41]);
        assert.deepEqual(await calcularCumplimiento(db, reglas, { desde: "2026-11-16", hasta: "2026-11-30", hoy: HOY, scope: [] }), []);
        assert.deepEqual(await calcularCumplimiento(db, [], { desde: "2026-11-16", hasta: "2026-11-30", hoy: HOY, scope: null }), []);
    });
});

describe("#235 · el reporte cumplimiento_supervisiones", () => {
    it("trae una fila por puesto y periodo con la ubicación, la frecuencia de origen y los números del tablero", async () => {
        const rows = await buildCumplimientoRows(db, "2026-11-01", "2026-12-01", null, "2026-12-02");
        const r41 = rows.find((r) => String(r.puesto).startsWith("P41"))!;
        assert.deepEqual([r41.periodo, r41.periodo_inicio, r41.periodo_fin, r41.frecuencia_origen, r41.esperadas, r41.realizadas, r41.cumplidas, r41.faltantes, r41.excedentes, r41.estado], ["Mensual", "2026-11-01T00:00:00", "2026-11-30T00:00:00", "Contrato", 2, 2, 2, 0, 0, "Cumplido"]);
        assert.deepEqual([r41.empresa, r41.cliente, r41.division, r41.contrato, r41.sucursal, r41.puesto], ["G - Gonzalez", "Cliente 5", "Seguridad", "C-20 - Contrato", "S1 - Sede", "P41 - Garita"]);
        const r40 = rows.filter((r) => String(r.puesto).startsWith("P40"));
        assert.equal(r40.length, 6, "las seis semanas que tocan noviembre (la del 26 de octubre incluye el domingo 1, y la del 30 de noviembre)");
        assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, "los ids son únicos");
        assert.equal(r41.id, Number("4120261101"));
    });

    it("sin frecuencias cargadas sale vacío: no se inventa ninguna meta", async () => {
        const vacia: any = new Proxy({}, { get: () => ({ findMany: async () => [] }) });
        assert.deepEqual(await buildCumplimientoRows(vacia, "2026-11-01", "2026-12-01", null, HOY), []);
    });

    it("el agregado de Guardify: % = suma de cumplidas entre suma de esperadas, por división", async () => {
        const rows = (await buildCumplimientoRows(db, "2026-11-01", "2026-12-01", null, "2026-12-02")).filter((r) => r.estado !== "En curso");
        const spec = parseSpec(JSON.stringify([{ id: "porDivision", metrics: [{ agg: "sum", col: "esperadas" }, { agg: "sum", col: "cumplidas" }], group: "division" }]));
        const seg = (aggregateRows(rows, spec) as any).widgets.porDivision.rows.find((r: any) => r.key === "Seguridad");
        // puesto 40: 5 semanas cerradas (la del 30 de noviembre sigue en curso y se excluye) × 1 esperada = 5, cumplidas 1 (la del 17); puesto 41: 2 esperadas, 2 cumplidas
        assert.deepEqual([seg.sum_esperadas, seg.sum_cumplidas], [7, 3]);
    });

    it("el módulo está registrado, con alcance, y sus claves existen en la fila", async () => {
        assert.equal(GUARDIFY_REPORT_MODULES.cumplimiento_supervisiones?.id, "cumplimiento_supervisiones");
        assert.equal(cumplimientoSupervisiones.supportsScope, true);
        const rows = await buildCumplimientoRows(db, "2026-11-01", "2026-12-01", null, HOY);
        const keys = Object.keys(rows[0]!);
        for (const k of [...cumplimientoSupervisiones.searchKeys, ...cumplimientoSupervisiones.filterKeys, ...cumplimientoSupervisiones.sortKeys, cumplimientoSupervisiones.defaultSort]) assert.ok(keys.includes(k), k);
        assert.ok(mapCumplimientoRow);
    });
});
