import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { crearEjecutorSegundoPlano } from "./ejecutorSegundoPlano";

const diferida = <T>() => {
    let resolver!: (v: T) => void;
    let rechazar!: (e: unknown) => void;
    const promesa = new Promise<T>((res, rej) => { resolver = res; rechazar = rej; });
    return { promesa, resolver, rechazar };
};

describe("ejecutor en segundo plano (revisión del PNC, límite de 5 minutos del proxy)", () => {
    it("iniciar responde de inmediato aunque la tarea no haya terminado, y el estado queda disponible al acabar", async () => {
        let t = 1_000;
        const ej = crearEjecutorSegundoPlano<string>({ ahora: () => t });
        const d = diferida<string>();
        const r = ej.iniciar(() => d.promesa);
        assert.deepEqual(r, { iniciada: true });
        assert.equal(ej.estado().corriendo, true);
        assert.equal(ej.estado().resultado, null);
        t = 8_000;
        d.resolver("listo");
        const fin = await ej.esperar();
        assert.deepEqual([fin.corriendo, fin.resultado, fin.error, fin.duracion_ms, fin.ejecuciones], [false, "listo", null, 7_000, 1]);
    });

    it("una sola ejecución a la vez: la segunda llamada no arranca otra tarea", async () => {
        const ej = crearEjecutorSegundoPlano<number>();
        const d = diferida<number>();
        let arranques = 0;
        ej.iniciar(() => { arranques++; return d.promesa; });
        const segunda = ej.iniciar(() => { arranques++; return Promise.resolve(2); });
        assert.deepEqual(segunda, { iniciada: false, motivo: "en_curso" });
        assert.equal(arranques, 1);
        d.resolver(1);
        await ej.esperar();
        // Terminada la primera, una nueva sí arranca.
        assert.equal(ej.iniciar(() => Promise.resolve(3)).iniciada, true);
        assert.equal((await ej.esperar()).resultado, 3);
        assert.equal(ej.estado().ejecuciones, 2);
    });

    it("un error de la tarea no se propaga: queda en el estado y libera para la siguiente", async () => {
        const ej = crearEjecutorSegundoPlano<number>();
        ej.iniciar(() => Promise.reject(new Error("falló la API dinámica")));
        const fin = await ej.esperar();
        assert.deepEqual([fin.corriendo, fin.resultado, fin.error], [false, null, "falló la API dinámica"]);
        assert.equal(ej.iniciar(() => Promise.resolve(1)).iniciada, true);
    });

    it("una ejecución colgada (más de maxMs) se da por perdida y permite arrancar otra, sin que la vieja pise el estado", async () => {
        let t = 0;
        const ej = crearEjecutorSegundoPlano<string>({ ahora: () => t, maxMs: 30 * 60_000 });
        const vieja = diferida<string>();
        ej.iniciar(() => vieja.promesa);
        t = 10 * 60_000;
        assert.equal(ej.iniciar(() => Promise.resolve("x")).iniciada, false); // todavía dentro del límite
        t = 31 * 60_000;
        assert.equal(ej.iniciar(() => Promise.resolve("nueva")).iniciada, true);
        assert.equal((await ej.esperar()).resultado, "nueva");
        vieja.resolver("vieja"); // termina tarde: no debe sobrescribir
        await new Promise((r) => setImmediate(r));
        assert.equal(ej.estado().resultado, "nueva");
    });
});

describe("la ruta de revisión no espera a la revisión (documentación del contrato)", () => {
    it("responde 202 por defecto, ofrece GET de estado y ?esperar=1", async () => {
        const fs = await import("node:fs");
        const path = await import("node:path");
        const ruta = fs.readFileSync(path.resolve(__dirname, "../../app/api/pnc-automatico/revision/route.ts"), "utf8");
        assert.match(ruta, /status: 202/);
        assert.match(ruta, /export async function GET/);
        assert.match(ruta, /esperar/);
        const docs = fs.readFileSync(path.resolve(__dirname, "../../docs/guardify-reports-api.md"), "utf8");
        assert.ok(docs.includes("202"), "la documentación explica la respuesta 202");
    });
});
