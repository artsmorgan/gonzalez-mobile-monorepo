import fs from "node:fs";
import path from "node:path";

/**
 * Lecturas directas de personas, estructura y marcas por Prisma (#244, F3). El objetivo del desacople es que esas lecturas salgan de la base de Planillas y pasen por
 * Guardify; para eso TODO debe pasar por `utils/proveedorDatos/`. Esta cuenta, por archivo, cuántas veces se lee `prisma.c_empleado`, `prisma.e_estructura_*` o
 * `prisma.c_marca_dia` fuera de esa capa. `lecturasDirectas.baseline.json` guarda el punto de partida y `lecturasDirectas.test.ts` falla si un archivo AUMENTA
 * (o aparece uno nuevo con lecturas): lo nuevo debe usar la capa. Al migrar un archivo, la cuenta baja y se actualiza el baseline.
 */
const LECTURA = /\bprisma\.(c_empleado|e_estructura_\w+|c_marca_dia)\./g;
const RAIZ_SERVIDOR = path.resolve(__dirname, "../..");

function archivos(dir: string, acumulado: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (["node_modules", ".next"].includes(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) archivos(p, acumulado);
        else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts")) acumulado.push(p);
    }
    return acumulado;
}

export function contarLecturasDirectas(raiz: string = RAIZ_SERVIDOR): Record<string, number> {
    const out: Record<string, number> = {};
    for (const sub of ["app", "utils"]) {
        for (const f of archivos(path.join(raiz, sub))) {
            const rel = path.relative(raiz, f).split(path.sep).join("/");
            if (rel.startsWith("utils/proveedorDatos/")) continue;
            const n = (fs.readFileSync(f, "utf8").match(LECTURA) ?? []).length;
            if (n > 0) out[rel] = n;
        }
    }
    return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export const ARCHIVO_BASELINE = path.join(RAIZ_SERVIDOR, "utils/proveedorDatos/lecturasDirectas.baseline.json");
