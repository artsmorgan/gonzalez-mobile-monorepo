import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { aPared, dePared, desfaseMs, fechaDeTextoPared, fechaHoraPared, hoyEnZona, ZONA_HORARIA } from "./zonaHoraria";

const REAL = new Date("2026-12-01T18:30:00.000Z"); // 1796149800: 12:30 en Costa Rica

describe("desfase de 6 horas: la hora de pared no depende de la zona del servidor", () => {
    it("convierte un instante real a la hora de pared de Costa Rica", () => {
        assert.equal(Math.floor(REAL.getTime() / 1000), 1796149800);
        assert.equal(aPared(REAL).toISOString(), "2026-12-01T12:30:00.000Z");
        assert.equal(desfaseMs(REAL), -6 * 3600_000);
        assert.equal(hoyEnZona(new Date("2026-12-02T03:00:00.000Z")), "2026-12-01"); // 21:00 del 1 en Costa Rica
        assert.equal(aPared(new Date("2026-11-24T17:30:51.000Z")).toISOString(), "2026-11-24T11:30:51.000Z"); // el caso del issue #218
    });

    it("dePared es lo inverso de aPared, también con milisegundos y medianoche", () => {
        for (const iso of ["2026-12-01T18:30:00.000Z", "2026-12-02T06:00:00.123Z", "2026-03-01T00:00:00.000Z", "2026-12-31T23:59:59.999Z"]) {
            const t = new Date(iso);
            assert.equal(dePared(aPared(t)).toISOString(), iso);
        }
        assert.equal(dePared(new Date("2026-12-01T12:30:00.000Z")).toISOString(), "2026-12-01T18:30:00.000Z");
    });

    it("una zona con horario de verano también convierte bien (la de la empresa podrá ser otra)", () => {
        const verano = new Date("2026-07-01T12:00:00.000Z"); // Nueva York en EDT (UTC-4)
        const invierno = new Date("2026-12-01T12:00:00.000Z"); // EST (UTC-5)
        assert.equal(aPared(verano, "America/New_York").toISOString(), "2026-07-01T08:00:00.000Z");
        assert.equal(aPared(invierno, "America/New_York").toISOString(), "2026-12-01T07:00:00.000Z");
        assert.equal(dePared(aPared(verano, "America/New_York"), "America/New_York").toISOString(), verano.toISOString());
    });

    it("un instante inválido da una fecha inválida y no lanza", () => {
        assert.equal(Number.isNaN(aPared(new Date("no")).getTime()), true);
        assert.equal(Number.isNaN(dePared(new Date("no")).getTime()), true);
        assert.equal(ZONA_HORARIA, "America/Costa_Rica");
    });

    it("da lo MISMO con cualquier TZ del servidor (UTC, Costa Rica, Tokio, Nueva York)", () => {
        const codigo = `const { aPared, dePared } = require("./utils/zonaHoraria.ts"); const t = new Date(1796149800000); console.log(aPared(t).toISOString() + "|" + dePared(aPared(t)).toISOString());`;
        const resultados = ["UTC", "America/Costa_Rica", "Asia/Tokyo", "America/New_York"].map((tz) => {
            const r = spawnSync(process.execPath, ["--import", "tsx", "-e", codigo], { cwd: process.cwd(), env: { ...process.env, TZ: tz }, encoding: "utf8" });
            assert.equal(r.status, 0, `${tz}: ${r.stderr}`);
            return r.stdout.trim();
        });
        assert.deepEqual(new Set(resultados).size, 1, resultados.join(" / "));
        assert.equal(resultados[0], "2026-12-01T12:30:00.000Z|2026-12-01T18:30:00.000Z");
    });
});

describe("desfase de 6 horas: lo que se lee y se compara es hora de pared, sin depender de la zona del servidor", () => {
    it("fechaHoraPared y fechaDeTextoPared leen la hora como UTC (la hora de reloj guardada)", () => {
        assert.equal(fechaHoraPared("2026-12-01", "14:30:00").toISOString(), "2026-12-01T14:30:00.000Z");
        assert.equal(fechaHoraPared("2026-12-01", "7:05").toISOString(), "2026-12-01T07:05:00.000Z");
        assert.equal(fechaHoraPared("2026-12-01", "14:30:00.000Z").toISOString(), "2026-12-01T14:30:00.000Z");
        assert.equal(fechaHoraPared(new Date("2026-12-01T00:00:00.000Z"), new Date("1970-01-01T08:15:30.000Z")).toISOString(), "2026-12-01T08:15:30.000Z");
        assert.equal(fechaDeTextoPared("2026-12-01").toISOString(), "2026-12-01T00:00:00.000Z");
        assert.equal(fechaDeTextoPared("2026-12-01 08:30:00").toISOString(), "2026-12-01T08:30:00.000Z");
        assert.equal(fechaDeTextoPared("2026-12-01T08:30").toISOString(), "2026-12-01T08:30:00.000Z");
        assert.equal(fechaDeTextoPared("2026-12-01T08:30:00-06:00").toISOString(), "2026-12-01T14:30:00.000Z");
    });

    it("con cualquier TZ el filtro de notas, el rango de asistencia y la fecha de texto dan lo mismo", () => {
        const codigo = `const f = require("./utils/notesUpdatedAtDateFilter.ts"); const z = require("./utils/zonaHoraria.ts");
            const w = f.buildUpdatedAtRangeWhere("2026-12-01", "2026-12-03").updated_at;
            console.log([w.gte.toISOString(), w.lte.toISOString(), z.fechaDeTextoPared("2026-12-01 08:30:00").toISOString(), z.fechaHoraPared("2026-12-01", "14:30:00").toISOString()].join("|"));`;
        const resultados = ["UTC", "America/Costa_Rica", "Asia/Tokyo", "America/New_York"].map((tz) => {
            const r = spawnSync(process.execPath, ["--import", "tsx", "-e", codigo], { cwd: process.cwd(), env: { ...process.env, TZ: tz }, encoding: "utf8" });
            assert.equal(r.status, 0, `${tz}: ${r.stderr}`);
            return r.stdout.trim();
        });
        assert.equal(new Set(resultados).size, 1, resultados.join(" / "));
        assert.equal(resultados[0], "2026-12-01T00:00:00.000Z|2026-12-03T23:59:59.999Z|2026-12-01T08:30:00.000Z|2026-12-01T14:30:00.000Z");
    });

    it("el código no vuelve a depender de la zona del servidor ni a escribir el desfase a mano", () => {
        const server = path.resolve(__dirname, "..");
        const prohibido: [RegExp, string][] = [
            [/(?<![\w.])toZonedTime\(/, "toZonedTime (usa aPared de utils/zonaHoraria.ts)"],
            [/\.toTimeString\(/, "toTimeString (usa toISOString().slice(11, 19))"],
            [/6 \* 60 \* 60( \* 1000|_000)/, "el desfase de 6 horas escrito a mano (usa aPared / hoyEnZona)"],
            [/new Date\(`\$\{[^`]*\}T\$\{[^}`]+\}`\)/, "new Date(`${fecha}T${hora}`) sin Z (usa fechaHoraPared)"],
            [/new Date\("1970-01-01 "/, 'new Date("1970-01-01 " + …) sin Z (usa "1970-01-01T…Z")'],
        ];
        const permitidos = new Set(["utils/zonaHoraria.ts", "utils/lunchManualLegacy.ts", "utils/evidencia.ts"]);
        const fallos: string[] = [];
        const recorrer = (dir: string) => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                if (["node_modules", ".next"].includes(e.name)) continue;
                const p = path.join(dir, e.name);
                if (e.isDirectory()) { recorrer(p); continue; }
                const rel = path.relative(server, p).split(path.sep).join("/");
                if (!e.name.endsWith(".ts") || e.name.endsWith(".test.ts") || permitidos.has(rel)) continue;
                const texto = fs.readFileSync(p, "utf8").split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
                for (const [re, queja] of prohibido) if (re.test(texto)) fallos.push(`${rel}: ${queja}`);
            }
        };
        recorrer(path.join(server, "app"));
        recorrer(path.join(server, "utils"));
        assert.deepEqual(fallos, []);
    });
});
