import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { clasificarTablas, documentoDeTablas, nombresDeModelos } from "./tablasPorOrigen";

const raiz = path.resolve(__dirname, "..");
const leer = (rel: string) => fs.readFileSync(path.join(raiz, rel), "utf8");

test("clasifica por el esquema original", () => {
    const o = "model a {\n id Int\n}\nmodel b {\n id Int\n}\n";
    const s = "model a {\n id Int\n}\nmodel c {\n id Int\n}\n";
    assert.deepEqual(nombresDeModelos(s), ["a", "c"]);
    assert.deepEqual(clasificarTablas(o, s), { planillas: ["a"], app: ["c"], planillasAusentes: ["b"] });
});

test("la lista versionada coincide con el esquema (255 de Planillas, el resto de la app)", () => {
    const c = clasificarTablas(leer("docs/schema-original.txt"), leer("app/prisma/schema.prisma"));
    assert.equal(c.planillas.length, 255);
    assert.deepEqual(c.planillasAusentes, []);
    assert.equal(leer("docs/tablas-planillas-vs-app.md").replace(/\r\n/g, "\n"), documentoDeTablas(c), "Regenera con: node --import tsx scripts/tablasPlanillasVsApp.mjs");
});
