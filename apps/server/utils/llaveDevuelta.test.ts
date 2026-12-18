import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { llaveDevueltaDeEntrada, textoLlaveDevuelta } from "./llaveDevuelta";

describe("casilla opcional «llave devuelta» de un movimiento de llave", () => {
    it("`undefined` significa que no vino en la petición (al editar se conserva lo que había)", () => {
        assert.equal(llaveDevueltaDeEntrada(undefined), undefined);
    });

    it("vacío o nulo es «sin indicar» (NULL)", () => {
        for (const v of [null, "", "  "]) assert.equal(llaveDevueltaDeEntrada(v), null, String(v));
    });

    it("acepta verdadero y falso como booleano, texto o número", () => {
        for (const v of [true, "true", "TRUE", "1", 1, "sí", "si"]) assert.equal(llaveDevueltaDeEntrada(v), true, String(v));
        for (const v of [false, "false", "FALSE", "0", 0, "no"]) assert.equal(llaveDevueltaDeEntrada(v), false, String(v));
    });

    it("un valor que no es una casilla se toma como «sin indicar», no como devuelta", () => {
        for (const v of ["quizás", {}, [], 7]) assert.equal(llaveDevueltaDeEntrada(v), null, JSON.stringify(v));
    });

    it("el texto para la bitácora distingue devuelta, no devuelta y sin indicar", () => {
        assert.equal(textoLlaveDevuelta(true), "Llave devuelta");
        assert.equal(textoLlaveDevuelta(false), "Llave no devuelta");
        assert.equal(textoLlaveDevuelta(1), "Llave devuelta");
        assert.equal(textoLlaveDevuelta(0), "Llave no devuelta");
        assert.equal(textoLlaveDevuelta(null), null);
        assert.equal(textoLlaveDevuelta(undefined), null);
    });
});
