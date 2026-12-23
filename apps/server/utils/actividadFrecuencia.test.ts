import assert from "node:assert/strict";
import test from "node:test";
import { ocurreEnDia } from "./actividadFrecuencia";

const diaria = JSON.stringify({ type: "daily", interval: 1 });
const lunes = JSON.stringify({ type: "weekly", interval: 1, weekday: 1 });

test("diaria: ocurre todos los días desde el inicio y no antes", () => {
    assert.equal(ocurreEnDia({ fechaInicio: "2026-12-01", frecuencia: diaria, dia: "2026-11-30" }), false);
    assert.equal(ocurreEnDia({ fechaInicio: "2026-12-01", frecuencia: diaria, dia: "2026-12-01" }), true);
    assert.equal(ocurreEnDia({ fechaInicio: "2026-12-01", frecuencia: diaria, dia: "2026-12-15" }), true);
});

test("semanal en lunes: solo cae en lunes (no depende de la zona del servidor)", () => {
    const inicio = new Date("2026-12-01T00:00:00.000Z"); // martes, como llega un @db.Date
    assert.equal(ocurreEnDia({ fechaInicio: inicio, frecuencia: lunes, dia: "2026-12-07" }), true); // lunes
    assert.equal(ocurreEnDia({ fechaInicio: inicio, frecuencia: lunes, dia: "2026-12-08" }), false);
});

test("respeta fecha de fin y descarta frecuencias inválidas", () => {
    assert.equal(ocurreEnDia({ fechaInicio: "2026-12-01", fechaFin: "2026-12-10", frecuencia: diaria, dia: "2026-12-11" }), false);
    assert.equal(ocurreEnDia({ fechaInicio: "2026-12-01", frecuencia: "no es json", dia: "2026-12-02" }), false);
});
