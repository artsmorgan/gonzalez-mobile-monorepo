import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { ARCHIVO_BASELINE, contarLecturasDirectas } from "./lecturasDirectas";

describe("#244 las lecturas directas de personas, estructura y marcas no crecen", () => {
    const base: Record<string, number> = JSON.parse(fs.readFileSync(ARCHIVO_BASELINE, "utf8"));
    const ahora = contarLecturasDirectas();

    it("ningún archivo lee más directo de lo que leía, y los nuevos usan la capa `proveedorDatos`", () => {
        const sube = Object.entries(ahora).filter(([f, n]) => n > (base[f] ?? 0)).map(([f, n]) => `${f}: ${base[f] ?? 0} → ${n}`);
        assert.deepEqual(sube, [], "Lee la persona o la estructura por `utils/proveedorDatos/` (personas.ts, estructura.ts, marcas.ts) en vez de `prisma.c_empleado` / `prisma.e_estructura_*` / `prisma.c_marca_dia`.");
    });

    it("si bajó, el baseline se actualiza (node --import tsx scripts/lecturasDirectas.mjs)", () => {
        const baja = Object.entries(base).filter(([f, n]) => (ahora[f] ?? 0) < n).map(([f, n]) => `${f}: ${n} → ${ahora[f] ?? 0}`);
        assert.deepEqual(baja, [], "Migraste lecturas: corre `node --import tsx scripts/lecturasDirectas.mjs` para bajar el baseline y que no se pueda volver atrás.");
    });
});
