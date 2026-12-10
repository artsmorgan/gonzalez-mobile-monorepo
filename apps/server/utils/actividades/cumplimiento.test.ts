import assert from "node:assert/strict";
import test from "node:test";
import { armarFilas, diagnosticarCumplimientoActividades, diaDesdeVigencia, esperadasDeTurno, turnoSeTrabaja, type ActividadDePuesto } from "./cumplimiento";
import type { MarcaDia } from "../proveedorDatos/marcas";

const diaria = JSON.stringify({ type: "daily", interval: 1 });
const cuandoAplica = JSON.stringify({ type: "on-demand", interval: 1, endType: "never", title: "Cuando aplica" });
const act = (id: number, frecuencia: string, tipoTurno: string | null = null): ActividadDePuesto => ({
    actividadPuestoId: id * 10, actividadId: id, frecuencia, fechaInicio: "2026-11-01", fechaFin: null, tipoTurno,
});
const marca = (id: number, tipo: string, extra: Partial<MarcaDia> = {}): MarcaDia => ({
    id, plaza_id: 1, puesto_id: 7, fecha: "2026-11-10", hora_inicio: null, hora_fin: null, tipo_turno: tipo, hora_entrada_digitada: null,
    hora_salida_digitada: null, hora_salida_anticipada: null, motivo_ausente: null, empleadoFijo_id: null, empleadoReemplaza_id: null,
    accionPersonal_id: null, is_dia_excepcion: false, is_puesto_no_cubierto: false, ...extra,
});
const base = (marcas: MarcaDia[], acts: ActividadDePuesto[], hechas: Record<number, number[]> = {}, hoy = "2026-11-20") => armarFilas({
    marcas, hier: new Map(), scope: null, actividadesPorPuesto: new Map([[7, acts]]), tiposPorActividad: new Map(),
    realizadasPorMarca: new Map(Object.entries(hechas).map(([k, v]) => [Number(k), new Set(v)])), hoy,
});

test("«cuando aplica» no cuenta y la actividad de otro turno no se espera", () => {
    const acts = [act(1, diaria), act(2, cuandoAplica), act(3, diaria, "N")];
    assert.deepEqual(esperadasDeTurno(acts, new Map(), { tipo_turno: "D" }, "2026-11-10").map((a) => a.actividadId), [1]);
});

test("un turno de excepción o con ausencia justificada no espera nada", () => {
    assert.equal(turnoSeTrabaja({ is_dia_excepcion: true, motivo_ausente: null }), false);
    assert.equal(turnoSeTrabaja({ is_dia_excepcion: false, motivo_ausente: "Incapacidad" }), false);
    assert.equal(turnoSeTrabaja({ is_dia_excepcion: false, motivo_ausente: "" }), true);
    assert.deepEqual(base([marca(1, "D", { motivo_ausente: "Vacaciones" })], [act(1, diaria)]), []);
});

test("esperadas por turno del puesto y realizadas solo de ese turno", () => {
    const acts = [act(1, diaria), act(2, diaria)];
    const filas = base([marca(1, "D"), marca(2, "N")], acts, { 1: [10, 20], 2: [10] });
    assert.equal(filas.length, 1);
    assert.deepEqual({ t: filas[0]!.turnos, e: filas[0]!.esperadas, r: filas[0]!.realizadas, s: filas[0]!.estado }, { t: 2, e: 4, r: 3, s: "Parcial" });
});

test("estados: cumplido, sin ejecutar y en curso (el día de hoy)", () => {
    assert.equal(base([marca(1, "D")], [act(1, diaria)], { 1: [10] })[0]!.estado, "Cumplido");
    assert.equal(base([marca(1, "D")], [act(1, diaria)])[0]!.estado, "Sin ejecutar");
    assert.equal(base([marca(1, "D")], [act(1, diaria)], {}, "2026-11-10")[0]!.estado, "En curso");
});

test("solo esperan actividades los turnos en los que se puede marcar ingreso y salida: un día libre no cuenta", () => {
    assert.equal(turnoSeTrabaja({ is_dia_excepcion: false, motivo_ausente: null, tipo_turno: "L", hora_inicio: null, hora_fin: null }), false);
    assert.equal(turnoSeTrabaja({ is_dia_excepcion: false, motivo_ausente: null, tipo_turno: null, hora_inicio: null, hora_fin: null }), false);
    assert.equal(turnoSeTrabaja({ is_dia_excepcion: false, motivo_ausente: null, tipo_turno: "D", hora_inicio: null, hora_fin: null }), true);
    assert.deepEqual(base([marca(1, "L")], [act(1, diaria)]), []);
    assert.deepEqual(base([marca(1, "", { tipo_turno: null })], [act(1, diaria)]), []);
});

test("se mide por plaza: dos plazas del mismo puesto dan dos filas", () => {
    const filas = base([marca(1, "D", { plaza_id: 1 }), marca(2, "D", { plaza_id: 2 })], [act(1, diaria)], { 1: [10] });
    assert.deepEqual(filas.map((f) => [f.plazaId, f.esperadas, f.realizadas, f.estado]), [[1, 1, 1, "Cumplido"], [2, 1, 0, "Sin ejecutar"]]);
    // Dos turnos de una misma plaza el mismo día siguen en una sola fila.
    assert.equal(base([marca(1, "D", { plaza_id: 1 }), marca(2, "N", { plaza_id: 1 })], [act(1, diaria)]).length, 1);
});

test("el % cuenta desde la fecha del despliegue: los días anteriores no generan filas", () => {
    const marcas = [marca(1, "D", { fecha: "2026-11-10" }), marca(2, "D", { fecha: "2026-11-12" })];
    const filas = armarFilas({
        marcas, hier: new Map(), scope: null, actividadesPorPuesto: new Map([[7, [act(1, diaria)]]]), tiposPorActividad: new Map(),
        realizadasPorMarca: new Map(), hoy: "2026-11-20", desdeVigencia: "2026-11-11",
    });
    assert.deepEqual(filas.map((f) => f.dia), ["2026-11-12"]);
});

test("el primer día que cuenta sale de la variable de entorno o de la primera ejecución con turno", async () => {
    const dbCon = { e_actividades_puesto_plaza: { findMany: async () => [{ created_at: new Date("2026-12-03T15:00:00.000Z") }] } };
    const dbSin = { e_actividades_puesto_plaza: { findMany: async () => [] } };
    assert.equal(await diaDesdeVigencia(dbCon, { CUMPLIMIENTO_ACTIVIDADES_DESDE: "2026-12-05" }), "2026-12-05");
    assert.equal(await diaDesdeVigencia(dbCon, {}), "2026-12-03");
    assert.equal(await diaDesdeVigencia(dbCon, { CUMPLIMIENTO_ACTIVIDADES_DESDE: "mañana" }), "2026-12-03");
    assert.equal(await diaDesdeVigencia(dbSin, {}), null);
});

test("la actividad aún no vigente no se espera", () => {
    assert.deepEqual(base([marca(1, "D", { fecha: "2026-10-30" })], [act(1, diaria)]), []);
});

// ── Diagnóstico (?debug=1) ──
const fakeDiag = (marcas: any[], aps: any[], acts: any[], ejecuciones: any[]) => ({
    c_marca_dia: { findMany: async () => marcas },
    e_actividades_puesto: { findMany: async () => aps },
    e_actividades: { findMany: async () => acts },
    c_actividades_tipo_turno: { findMany: async () => [] },
    e_actividades_puesto_plaza: { findMany: async (a: any) => (a?.where?.marca_id ? ejecuciones.filter((e) => a.where.marca_id.in.includes(e.marca_id)) : ejecuciones) },
});
const mc = (extra: any = {}) => ({ ...marca(11, "D", { plaza_id: 2247, puesto_id: 15, fecha: "2026-12-10" }), ...extra });
const A = (id: number, frecuencia: string) => ({ id, frecuencia, fecha_inicio: "2026-11-01", fecha_fin: null, tipo_turno: null });
const P = { desde: "2026-12-10", hasta: "2026-12-11", hoy: "2026-12-10", plazaId: 2247, env: { CUMPLIMIENTO_ACTIVIDADES_DESDE: "2026-12-09" } };

test("diagnóstico: cuenta la realizada normal y no la «Cuando aplica» ni la sin marcar", async () => {
    const db = fakeDiag([mc()], [{ id: 161, puesto_id: 15, actividad_id: 16 }, { id: 169, puesto_id: 15, actividad_id: 17 }, { id: 45, puesto_id: 15, actividad_id: 9 }],
        [A(16, diaria), A(17, diaria), A(9, cuandoAplica)], [{ id: 275, marca_id: 11, actividad_puesto_id: 161 }, { id: 271, marca_id: 11, actividad_puesto_id: 45 }]);
    const r: any = await diagnosticarCumplimientoActividades(db as any, P);
    const t = r.turnos[0];
    assert.equal(t.genera_fila, true);
    assert.equal(t.esperadas, 2);
    assert.equal(t.realizadas, 1);
    assert.equal(t.actividades.find((a: any) => a.actividad_puesto_id === 45).motivo, "«Cuando aplica» no cuenta");
});

test("diagnóstico: dice por qué un turno no genera fila", async () => {
    const libre: any = await diagnosticarCumplimientoActividades(fakeDiag([mc({ tipo_turno: "L" })], [], [], []) as any, P);
    assert.match(libre.turnos[0].motivo, /día libre/);
    const sinActs: any = await diagnosticarCumplimientoActividades(fakeDiag([mc()], [{ id: 45, puesto_id: 15, actividad_id: 9 }], [A(9, cuandoAplica)], []) as any, P);
    assert.equal(sinActs.turnos[0].genera_fila, false);
    assert.match(sinActs.turnos[0].motivo, /ninguna actividad/);
    const otraPlaza: any = await diagnosticarCumplimientoActividades(fakeDiag([mc()], [], [], []) as any, { ...P, plazaId: 999 });
    assert.match(otraPlaza.aviso, /plaza 999/);
    const antes: any = await diagnosticarCumplimientoActividades(fakeDiag([mc()], [], [], []) as any, { ...P, env: { CUMPLIMIENTO_ACTIVIDADES_DESDE: "2026-12-11" } });
    assert.match(antes.turnos[0].motivo, /anterior a la vigencia/);
});

test("diagnóstico: si falla la lectura de ejecuciones lo informa en vez de ocultarlo", async () => {
    const db: any = fakeDiag([mc()], [{ id: 161, puesto_id: 15, actividad_id: 16 }], [A(16, diaria)], []);
    db.e_actividades_puesto_plaza.findMany = async () => { throw new Error("Unknown argument marca_id"); };
    const r: any = await diagnosticarCumplimientoActividades(db, P);
    assert.match(r.lectura_ejecuciones.error, /marca_id/);
});

test("una entrada con tardía (TARD) sí es un turno trabajado; una ausencia con motivo no", async () => {
    assert.equal(turnoSeTrabaja({ is_dia_excepcion: false, motivo_ausente: "TARD" }), true);
    assert.equal(turnoSeTrabaja({ is_dia_excepcion: false, motivo_ausente: " tard " }), true);
    assert.equal(turnoSeTrabaja({ is_dia_excepcion: false, motivo_ausente: "Incapacidad" }), false);
    assert.equal(base([marca(1, "D", { motivo_ausente: "TARD" })], [act(1, diaria)]).length, 1);
    const db = fakeDiag([mc({ motivo_ausente: "TARD" })], [{ id: 161, puesto_id: 15, actividad_id: 16 }], [A(16, diaria)], []);
    const r: any = await diagnosticarCumplimientoActividades(db as any, P);
    assert.equal(r.turnos[0].genera_fila, true);
});
