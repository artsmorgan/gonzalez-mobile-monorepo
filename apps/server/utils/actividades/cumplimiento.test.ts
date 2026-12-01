import assert from "node:assert/strict";
import test from "node:test";
import { armarFilas, esperadasDeTurno, turnoSeTrabaja, type ActividadDePuesto } from "./cumplimiento";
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

test("la actividad aún no vigente no se espera", () => {
    assert.deepEqual(base([marca(1, "D", { fecha: "2026-10-30" })], [act(1, diaria)]), []);
});
