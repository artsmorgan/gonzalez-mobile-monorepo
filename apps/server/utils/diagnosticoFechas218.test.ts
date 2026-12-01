import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

// Diagnóstico de #218 (docs/diagnosticos/fechas-218.sql): debe ser de SOLO LECTURA y usar tablas y columnas que existen.
const raiz = path.resolve(__dirname, "..", "..", "..");
const sql = fs.readFileSync(path.join(raiz, "docs", "diagnosticos", "fechas-218.sql"), "utf8").replace(/\r\n/g, "\n");
const sinComentarios = sql.replace(/^\s*--.*$/gm, "");
const sentencias = sinComentarios.split(";").map((s) => s.trim()).filter(Boolean);
const sinTextos = (s: string) => s.replace(/'[^']*'/g, "''");

describe("#218 · el diagnóstico de fechas es de solo lectura", () => {
    it("tiene cinco consultas y todas empiezan con SELECT", () => {
        assert.equal(sentencias.length, 5);
        for (const s of sentencias) assert.match(s, /^SELECT\b/i, s.slice(0, 60));
    });

    it("no contiene ninguna instrucción que escriba o cambie la base", () => {
        for (const s of sentencias) assert.doesNotMatch(sinTextos(s), /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|GRANT|REVOKE|RENAME|CALL|LOAD|SET)\b/i, s.slice(0, 60));
        assert.doesNotMatch(sinTextos(sinComentarios), /\bINTO\s+(OUTFILE|DUMPFILE)\b/i);
    });

    it("usa el umbral de 5 a 7 horas (300 a 420 minutos) en las consultas de sospechosos, y compara contra la evidencia de ALTA", () => {
        const conUmbral = sentencias.filter((s) => /BETWEEN 300 AND 420/.test(s));
        assert.equal(conUmbral.length, 3, "el resumen, el detalle y el historial");
        for (const s of sentencias.filter((x) => /c_evidencia_registro/.test(x))) assert.match(s, /accion = 'CREATE'/);
    });

    it("las tablas y columnas existen en el esquema de dynamic-api (si el repositorio está al lado)", { skip: !fs.existsSync(path.join(raiz, "..", "gonzalez-mobile-dynamic-api", "app", "prisma", "schema.prisma")) }, () => {
        const schema = fs.readFileSync(path.join(raiz, "..", "gonzalez-mobile-dynamic-api", "app", "prisma", "schema.prisma"), "utf8").replace(/\r\n/g, "\n");
        const modelo = (n: string) => {
            const i = schema.indexOf(`model ${n} {`);
            assert.ok(i >= 0, `falta el modelo ${n}`);
            return schema.slice(i, schema.indexOf("\n}\n", i));
        };
        const columnas = (n: string, cols: string[]) => { const m = modelo(n); for (const c of cols) assert.match(m, new RegExp(`\\n\\s+${c}\\s`), `${n}.${c}`); };
        columnas("c_evidencia_registro", ["tabla", "registro_id", "accion", "capturado_en", "ubicacion_origen", "dispositivo_id"]);
        columnas("c_solicitud_permiso", ["id", "created_at", "created_by"]);
        columnas("e_mutuos_acuerdos", ["id", "created_at", "created_by"]);
        columnas("c_cambios_apps_modules", ["nombre_tabla", "registro_id"]);
    });

    it("la guía lo enlaza y avisa que primero se prueba en el servidor de pruebas", () => {
        const md = fs.readFileSync(path.join(raiz, "docs", "diagnosticos", "fechas-218.md"), "utf8");
        assert.match(md, /\[fechas-218\.sql\]\(fechas-218\.sql\)/);
        assert.match(md, /primero en el servidor de pruebas/);
        assert.match(md, /solo `SELECT`/);
    });
});
