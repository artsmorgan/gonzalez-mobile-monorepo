import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";

// Script de la prueba de sesión (#181) contra un servidor falso con las reglas documentadas. Solo tokens de relleno.
const script = async () => import(pathToFileURL(path.resolve(__dirname, "..", "scripts", "probarSesion.mjs")).href) as Promise<any>;

function servidor(opts: { aceptaViejo?: boolean } = {}) {
    let actual = "r1";
    let n = 1;
    let cerrada = false;
    return async (p: { ruta: string; cuerpo?: any; token?: string }) => {
        if (p.ruta.startsWith("/api/auth/refresh-token")) {
            const t = p.cuerpo.refreshToken;
            if (!cerrada && (t === actual || (opts.aceptaViejo && t === "r1" && n > 1))) { n++; actual = "r" + n; return { status: 200, body: { status: true, newAccessToken: "a" + n, newRefreshToken: actual } }; }
            return { status: 401, body: { status: false } };
        }
        if (p.ruta === "/api/auth/logout") { cerrada = true; return { status: 200, body: { status: true } }; }
        return { status: p.token?.endsWith("x") ? 403 : 400, body: {} };
    };
}

describe("#181 · prueba de sesión", () => {
    const correr = async (enviar: any) => (await script()).probarSesion({ refresh: "r1", personaId: 1, enviar, esperar: async () => undefined });

    it("con las reglas correctas todo pasa y el acceso tras cerrar sesión solo se observa", async () => {
        const filas = await correr(servidor());
        assert.deepEqual(filas.filter((f: any) => f.resultado === "FALLA"), []);
        assert.equal(filas.at(-1).resultado, "observado");
    });

    it("si el refresh ya usado se sigue aceptando pasado el margen, falla", async () => {
        const filas = await correr(servidor({ aceptaViejo: true }));
        assert.ok(filas.some((f: any) => f.resultado === "FALLA"));
    });

    it("si el refresh inicial no sirve, se detiene sin cerrar sesiones", async () => {
        const rutas: string[] = [];
        const filas = await correr(async (p: any) => { rutas.push(p.ruta); return { status: 401, body: {} }; });
        assert.equal(filas.length, 1);
        assert.ok(!rutas.includes("/api/auth/logout"));
    });
});
