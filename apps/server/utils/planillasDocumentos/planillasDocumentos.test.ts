import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aplicarCambiosDocumentos, esUsuarioSistema, interpretarLoginSistema, validarCambio } from "./planillasDocumentos";
import { aplicarDocumentosPlanillas } from "./aplicarEnChecklist";

const ok = (type: string) => ({ success: true, data: { token: "t", token_type: "Bearer", expires_in: 3600, refresh_token: "r", user: { username: "u", type } } });

describe("login de Planillas para documentos", () => {
    it("solo acepta usuarios de tipo «sistema» (sin importar mayúsculas)", () => {
        assert.equal(esUsuarioSistema(ok("sistema")), true);
        assert.equal(esUsuarioSistema(ok("Sistema")), true);
        assert.equal(esUsuarioSistema(ok("empleado")), false);
        assert.equal(esUsuarioSistema({ success: true, data: { token: "t" } }), false);
    });
    it("rechaza otro tipo con un mensaje claro y calcula el vencimiento en hora de pared", () => {
        const mal = interpretarLoginSistema(ok("empleado"), 1000);
        assert.deepEqual([mal.ok, (mal as any).message], [false, "Las credenciales no corresponden a un usuario de planillas válido"]);
        const bien = interpretarLoginSistema(ok("sistema"), 1000);
        assert.deepEqual(bien.ok && [bien.token, bien.expiresAtMs], ["t", 1000 + 3600 * 1000]);
        assert.equal(interpretarLoginSistema({ success: false }, 0).ok, false);
    });
});

describe("validarCambio", () => {
    it("acepta lo válido y explica lo que no", () => {
        assert.equal(validarCambio({ tipo: "editar", documentoId: 5, emision: "2026-12-01", vence: "2027-01-31" }), null);
        assert.match(String(validarCambio({ tipo: "editar", documentoId: 5, vence: "31/01/2027" })), /AAAA-MM-DD/);
        assert.equal(validarCambio({ tipo: "validar", documentoId: 5 }), null);
        assert.match(String(validarCambio({ tipo: "rechazar", documentoId: 5, motivo: "  " })), /motivo/);
        assert.equal(validarCambio({ tipo: "anular", documentoId: 5, motivo: "duplicado" }), null);
        assert.match(String(validarCambio({ tipo: "borrar", documentoId: 5 })), /desconocida/);
        assert.match(String(validarCambio({ tipo: "validar", documentoId: 0 })), /inválido/);
    });
});

describe("aplicarCambiosDocumentos", () => {
    it("un cambio que falla no detiene los demás", async () => {
        const vistos: number[] = [];
        const r = await aplicarCambiosDocumentos(
            [{ tipo: "validar", documentoId: 1 }, { tipo: "fijar", documentoId: 2 }, { tipo: "rechazar", documentoId: 3 }, { tipo: "liberar", documentoId: 4 }],
            async (c) => { vistos.push(c.documentoId); if (c.documentoId === 2) throw new Error("Planillas dijo no"); },
        );
        assert.deepEqual(r.map((x) => x.ok), [true, false, false, true]); // el 3 es inválido (sin motivo) y ni se intenta
        assert.deepEqual(vistos, [1, 2, 4]);
    });
    it("sin lista no hace nada", async () => {
        assert.deepEqual(await aplicarCambiosDocumentos(undefined, async () => {}), []);
    });
});

describe("aplicarDocumentosPlanillas (al crear el checklist)", () => {
    it("sin cambios devuelve null; sin token informa cada cambio sin lanzar", async () => {
        assert.equal(await aplicarDocumentosPlanillas(undefined), null);
        assert.equal(await aplicarDocumentosPlanillas({ cambios: [] }), null);
        const r = await aplicarDocumentosPlanillas({ empleado_id: 9, cambios: [{ tipo: "validar", documentoId: 1 }] });
        assert.deepEqual([r?.aplicados, r?.fallidos], [0, 1]);
    });
});
