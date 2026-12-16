import assert from "node:assert/strict";
import test from "node:test";
import { MAX_INTENTOS, accionesDeEquipo, horaDeAccion, leToca, puestoDeAccion } from "../../mobile/hooks/colaEquipoPuestoCore";

const t = (h: number) => Date.UTC(2026, 11, 15, h, 0, 0);
const checklist = (id: string, puesto: number, h: number) => ({ type: "create", id_local: id, requestData: { puesto_id: puesto, created_at: new Date(t(h)).toISOString() } });
const entrega = (id: string, puesto: number, h: number) => ({ type: "create", id, requestData: { puesto_id: puesto, hora_accion: new Date(t(h)).toISOString() } });
const actividad = (id: number, puesto: number, h: number) => ({ type: "update", activity_id: id, puesto_cola: puesto, timestamp: t(h), requestData: {} });
const mant = (id: number, puesto: number, h: number) => ({ type: "update", id, meta: { puestoId: puesto }, requestData: { hora_accion: t(h) } });

test("lee puesto y hora de cada cola", () => {
  assert.equal(puestoDeAccion("checklist", checklist("a", 7, 13)), 7);
  assert.equal(horaDeAccion("checklist", checklist("a", 7, 13)), t(13));
  assert.equal(puestoDeAccion("entrega", entrega("e", 7, 15)), 7);
  assert.equal(puestoDeAccion("activities", actividad(1, 7, 15)), 7);
  assert.equal(puestoDeAccion("mantenimiento", mant(9, 7, 14)), 7);
  assert.equal(horaDeAccion("mantenimiento", mant(9, 7, 14)), t(14));
  // Acciones antiguas o que no tocan equipo no tienen puesto: no se ordenan.
  assert.equal(puestoDeAccion("activities", { type: "update", activity_id: 1, timestamp: t(1) }), null);
  assert.equal(puestoDeAccion("entrega", { type: "delete", id: 1 }), null);
});

test("en un puesto solo le toca a la acción más antigua, aunque sea de otra cola", () => {
  const colas = { checklist: [checklist("c", 7, 13)], mantenimiento: [mant(9, 7, 14)], activities: [actividad(1, 7, 15)], entrega: [entrega("e", 7, 12)] };
  const p = accionesDeEquipo(colas);
  assert.equal(p.length, 4);
  const toca = p.filter((a) => leToca(a, p, {})).map((a) => a.cola);
  assert.deepEqual(toca, ["entrega"]); // la de las 12:00
});

test("puestos distintos no se esperan entre sí", () => {
  const p = accionesDeEquipo({ checklist: [checklist("c", 7, 13)], entrega: [entrega("e", 8, 10)], mantenimiento: [mant(1, 7, 9)] });
  const toca = p.filter((a) => leToca(a, p, {})).map((a) => `${a.cola}:${a.puestoId}`).sort();
  assert.deepEqual(toca, ["entrega:8", "mantenimiento:7"]);
});

test("con la misma hora se respeta el orden dentro de la cola (la actividad antes que su revisión de equipo)", () => {
  const colas = { activities: [actividad(1, 7, 15), { ...actividad(1, 7, 15), type: "update-equipo", revisionEquipo_id: 3 }] };
  const p = accionesDeEquipo(colas);
  assert.deepEqual(p.filter((a) => leToca(a, p, {})).map((a) => a.indice), [0]);
});

test("una acción que agotó sus intentos deja de bloquear a las demás", () => {
  const p = accionesDeEquipo({ checklist: [checklist("c", 7, 13)], activities: [actividad(1, 7, 15)] });
  const bloqueante = p.find((a) => a.cola === "checklist")!;
  const posterior = p.find((a) => a.cola === "activities")!;
  assert.equal(leToca(posterior, p, {}), false);
  assert.equal(leToca(posterior, p, { [bloqueante.clave]: MAX_INTENTOS }), true);
  assert.equal(leToca(bloqueante, p, { [bloqueante.clave]: MAX_INTENTOS }), true); // sigue reintentando
});

test("sin puesto u hora siempre puede ir", () => {
  assert.equal(leToca(null, [], {}), true);
});
