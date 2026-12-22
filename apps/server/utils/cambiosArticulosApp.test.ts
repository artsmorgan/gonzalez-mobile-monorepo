import assert from "node:assert/strict";
import test from "node:test";
import { claveDeArticulo, claveDeCambio, ordenarCambios, ponerMantenimientosDelServidor } from "../../mobile/hooks/cambiosArticulosCore";

test("un plan y un asignado con el mismo id son artículos distintos", () => {
  assert.notEqual(claveDeCambio({ tipo: "Plan", articulo_id: 5 }), claveDeCambio({ tipo: "Asignado", articulo_id: 5 }));
  assert.equal(claveDeArticulo({ source: "plan", estructura_id: 5 }), claveDeCambio({ tipo: "Plan", articulo_id: 5 }));
});

test("los cambios pendientes se aplican del más viejo al más nuevo", () => {
  const r = ordenarCambios([{ hora_accion: "2026-12-22T11:00:00Z" }, { hora_accion: "2026-12-22T10:00:00Z" }]);
  assert.equal(r[0].hora_accion, "2026-12-22T10:00:00Z");
});

test("la jerarquía recibe el registro del servidor con su id y pierde el provisional", () => {
  const provisional = { id: 999999999, estado: "Malo", updated_at: "2026-12-22T12:00:00Z", evaluacion_mantenimiento_origen: "Actividad" };
  const [art] = ponerMantenimientosDelServidor(
    [{ id: 5, tipo: "Plan", mantenimientos: [provisional], ultimo_mantenimiento: provisional }],
    [{ uid: "a", puesto_id: 1, articulo_id: 5, tipo: "plan", resultado: "creado", mantenimiento: { id: 7, estado: "Malo", updated_at: "2026-12-22T11:00:00Z" } }],
  );
  assert.equal(art.ultimo_mantenimiento.id, 7);
  assert.deepEqual(art.mantenimientos.map((m: any) => m.id), [7]);
});
