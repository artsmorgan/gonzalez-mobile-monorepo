import { test } from "node:test";
import assert from "node:assert/strict";
import { entregaYaEnviada } from "./entregaPuestoExistente";

test("el reenvío de la misma persona se reconoce como ya enviado", () => {
    const registro = { id: 3, created_by: 10 };
    assert.equal(entregaYaEnviada([registro], 10), registro);
});

test("el registro de otra persona en el mismo turno sigue siendo conflicto", () => {
    assert.equal(entregaYaEnviada([{ id: 3, created_by: 11 }], 10), null);
    assert.equal(entregaYaEnviada([], 10), null);
});
