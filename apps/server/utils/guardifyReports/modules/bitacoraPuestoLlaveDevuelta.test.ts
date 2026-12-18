import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBitacoraRows } from "./bitacoraPuesto";

/** #253 bloque 2: el movimiento de llave dice si la llave se devolvió (casilla opcional `llave_devuelta`). */

const d = (s: string) => new Date(`${s}Z`);
const fakeDb = (tablas: Record<string, any[]>) => new Proxy({}, { get: (_t, tabla: string) => ({ findMany: async () => tablas[tabla] ?? [] }) }) as any;
const mov = (id: number, extra: Record<string, unknown>) => ({ id, llave_id: 4, fecha: d("2026-12-01T00:00:00"), hora: d(`1970-01-01T1${id}:00:00`), nombre_persona_entrega: "Luis", nombre_persona_recibe: "Rosa", ...extra });

describe("#253 movimiento de llave: «llave devuelta»", () => {
    it("devuelta, no devuelta y sin indicar (los movimientos anteriores no se marcan como «no devuelta»)", async () => {
        const db = fakeDb({
            e_llave: [{ id: 4, puesto_id: 40, numero_llave: "L-12" }],
            e_movimiento_llave: [mov(1, { llave_devuelta: true }), mov(2, { llave_devuelta: false }), mov(3, { llave_devuelta: null }), mov(4, {})],
        });
        const rows = (await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null)).filter((r) => r.tipo_evento === "Movimiento de llave");
        const por = (id: number) => rows.find((r) => r.registro_id === id)!;
        assert.equal(por(1).estado, "Devuelta");
        assert.match(String(por(1).resumen), /Llave L-12: entrega Luis, recibe Rosa · llave devuelta$/);
        assert.equal(por(2).estado, "No devuelta");
        assert.match(String(por(2).resumen), /· llave no devuelta$/);
        for (const id of [3, 4]) {
            assert.equal(por(id).estado, null, `movimiento ${id}`);
            assert.doesNotMatch(String(por(id).resumen), /devuelta/);
        }
    });

    it("los movimientos de llavero no llevan la casilla", async () => {
        const db = fakeDb({
            e_llavero: [{ id: 7, puesto_id: 40, numero_llavero: "K-1" }],
            e_movimiento_llavero: [{ id: 1, llavero_id: 7, fecha: d("2026-12-01T00:00:00"), hora: d("1970-01-01T09:00:00"), nombre_persona_entrega: "Luis", nombre_persona_recibe: "Rosa", llave_devuelta: true }],
        });
        const r = (await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null)).find((x) => x.tipo_evento === "Uso de llavero")!;
        assert.equal(r.estado, null);
        assert.doesNotMatch(String(r.resumen), /devuelta/);
    });
});
