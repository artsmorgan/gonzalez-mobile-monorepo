import assert from "node:assert/strict";
import test from "node:test";
import { aPared } from "../zonaHoraria";
import { claveArticulo, conCandadoArticulos, decidirCambioArticulo, normalizarHoraAccion, TOPE_ADELANTO_ACCION_MS } from "./reglaEquipoPuesto";

const ahora = new Date("2026-12-15T20:00:00Z"); // 14:00 en Costa Rica; la hora de pared de ahora es 14:00Z

test("la hora de pared que manda la app se usa tal cual", () => {
  const h = normalizarHoraAccion("2026-12-15T13:00:00.000Z", ahora);
  assert.equal(h.ok, true);
  if (h.ok) assert.equal(h.pared.toISOString(), "2026-12-15T13:00:00.000Z");
});

test("una hora con el instante real (versión antigua de la app) se convierte a hora de pared", () => {
  const h = normalizarHoraAccion("2026-12-15T19:00:00Z", ahora); // 13:00 de Costa Rica como instante real
  assert.equal(h.ok, true);
  if (h.ok) assert.equal(h.pared.toISOString(), "2026-12-15T13:00:00.000Z");
});

test("una hora inválida o vacía no sirve", () => {
  for (const v of [null, undefined, "", "no-es-fecha"]) {
    const h = normalizarHoraAccion(v, ahora);
    assert.equal(h.ok, false);
    if (!h.ok) assert.equal(h.motivo, "invalida");
  }
});

test("una hora imposible (adelantada aun después de convertir) se rechaza; dentro de la tolerancia se acepta", () => {
  const dentro = new Date(ahora.getTime() - 6 * 3600_000 + TOPE_ADELANTO_ACCION_MS - 1000).toISOString(); // pared de ahora + 4 min 59 s
  const fuera = new Date(ahora.getTime() + 3600_000).toISOString(); // 1 h después del instante real de ahora
  assert.equal(normalizarHoraAccion(dentro, ahora).ok, true);
  const f = normalizarHoraAccion(fuera, ahora);
  assert.equal(f.ok, false);
  if (!f.ok) assert.equal(f.motivo, "adelantada");
});

test("una acción vieja se descarta al comparar en hora de pared", () => {
  const ultimo = { id: 7, estado: "Malo", updated_at: new Date("2026-12-15T13:00:00Z") };
  const vieja = normalizarHoraAccion("2026-12-15T09:00:00.000Z", ahora); // 09:00 de pared
  assert.equal(vieja.ok, true);
  if (!vieja.ok) return;
  assert.deepEqual(decidirCambioArticulo(ultimo, "Bueno", vieja.pared), { accion: "descartar", motivo: "mas_viejo" });
  const nueva = normalizarHoraAccion("2026-12-15T13:30:00.000Z", ahora);
  if (nueva.ok) assert.equal(decidirCambioArticulo(ultimo, "Bueno", nueva.pared).accion, "completar");
});

test("con la misma hora que el último registro la acción sí se aplica", () => {
  const t = new Date("2026-12-15T10:00:00Z");
  assert.equal(decidirCambioArticulo({ id: 1, estado: "Bueno", updated_at: t }, "Malo", t).accion, "crear");
});

test("transiciones de estado", () => {
  const antes = new Date("2026-12-15T08:00:00Z");
  const despues = new Date("2026-12-15T09:00:00Z");
  assert.deepEqual(decidirCambioArticulo(null, "Malo", despues), { accion: "crear" });
  assert.deepEqual(decidirCambioArticulo({ id: 1, estado: "Bueno", updated_at: antes }, "Malo", despues), { accion: "crear" });
  assert.deepEqual(decidirCambioArticulo({ id: 1, estado: "Malo", updated_at: antes }, "Bueno", despues), { accion: "completar", id: 1 });
  assert.deepEqual(decidirCambioArticulo({ id: 1, estado: "Malo", updated_at: antes }, "No está", despues), { accion: "actualizar", id: 1, reabre: true });
  assert.deepEqual(decidirCambioArticulo({ id: 1, estado: "Malo", updated_at: antes }, "Malo", despues), { accion: "actualizar", id: 1, reabre: false });
  assert.deepEqual(decidirCambioArticulo({ id: 1, estado: "Bueno", updated_at: antes }, "Bueno", despues), { accion: "refrescar", id: 1 });
});

test("aPared coincide con la convención de la base", () => {
  assert.equal(aPared(new Date("2026-12-15T19:00:00Z")).toISOString(), "2026-12-15T13:00:00.000Z");
});

test("la clave distingue Plan de Asignado", () => {
  assert.equal(claveArticulo("Plan", 5), "plan:5");
  assert.equal(claveArticulo("Plan de dotación", 5), "plan:5");
  assert.equal(claveArticulo("Asignado", 5), "asignado:5");
});

test("el candado ejecuta en orden las peticiones del mismo artículo y se libera si una falla", async () => {
  const orden: string[] = [];
  const a = conCandadoArticulos(["plan:1"], async () => { await new Promise((r) => setTimeout(r, 30)); orden.push("a"); });
  const b = conCandadoArticulos(["plan:1"], async () => { orden.push("b"); });
  const c = conCandadoArticulos(["plan:1"], async () => { throw new Error("falla"); }).catch(() => orden.push("c-error"));
  const d = conCandadoArticulos(["plan:1"], async () => { orden.push("d"); });
  await Promise.all([a, b, c, d]);
  assert.deepEqual(orden, ["a", "b", "c-error", "d"]);
});

test("el candado no bloquea artículos distintos ni se traba con claves cruzadas", async () => {
  const orden: string[] = [];
  const lento = conCandadoArticulos(["plan:1", "plan:2"], async () => { await new Promise((r) => setTimeout(r, 30)); orden.push("lento"); });
  const cruzado = conCandadoArticulos(["plan:2", "plan:1"], async () => { orden.push("cruzado"); });
  const otro = conCandadoArticulos(["plan:9"], async () => { orden.push("otro"); });
  await Promise.all([lento, cruzado, otro]);
  assert.deepEqual(orden, ["otro", "lento", "cruzado"]);
});
