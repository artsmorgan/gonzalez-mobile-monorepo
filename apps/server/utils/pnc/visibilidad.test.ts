import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pncVisibilityWhere } from "./visibilidad";
import { datosPncDeMantenimiento } from "./sincronizarMantenimiento";

describe("pncVisibilityWhere", () => {
    it("sin ser ejecutivo y con puesto: solo los de ese puesto", () => {
        assert.deepEqual(pncVisibilityWhere({ corpoId: 3, puestoId: 9, empleadoId: 0, supervisorId: null }), { isActive: true, corpo_id: 3, puesto_id: 9 });
    });
    it("sin puesto: los de la sucursal", () => {
        assert.deepEqual(pncVisibilityWhere({ corpoId: 3, puestoId: null, empleadoId: 0, supervisorId: null }), { isActive: true, corpo_id: 3 });
    });
    it("un ejecutivo ve además los que tiene asignados (por su id o el de su supervisor)", () => {
        assert.deepEqual(pncVisibilityWhere({ corpoId: 3, puestoId: 9, empleadoId: 50, supervisorId: 7 }), {
            isActive: true,
            OR: [{ corpo_id: 3, puesto_id: 9 }, { ejecutivo_cuenta: { in: [50, 7] } }],
        });
    });
});

describe("datosPncDeMantenimiento", () => {
    it("copia solo lo que llegó con valor", () => {
        assert.deepEqual(datosPncDeMantenimiento({ accion: "Reparación" }), { accion_implementada: "Reparación" });
        assert.deepEqual(datosPncDeMantenimiento({ fecha_solucion: "2026-12-05T10:00:00.000Z" }), { fecha_solucion: "2026-12-05T10:00:00.000Z" });
        assert.deepEqual(datosPncDeMantenimiento({ accion: " ", fecha_solucion: null }), {});
    });
});
