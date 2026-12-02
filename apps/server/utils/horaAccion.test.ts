import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import { horaDePared } from "./horaAccion";

const server = path.resolve(__dirname, "..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8").replace(/\r\n/g, "\n");

describe("#218 · hora_accion se guarda como hora de Costa Rica", () => {
    // El servidor corre en UTC (la hora de pared se guarda «como si fuera UTC»): el valor exacto se comprueba en un proceso con TZ=UTC.
    const enUtc = (codigo: string) =>
        execFileSync(process.execPath, ["--import", "tsx", "-e", codigo], { cwd: server, env: { ...process.env, TZ: "UTC" }, encoding: "utf8" }).trim();

    // `ahora` es el momento en que el servidor recibe la acción (instante real). La acción ocurrió a las 11:30 de Costa Rica.
    const SINCRONIZA = new Date("2026-11-24T18:00:00.000Z"); // 12:00 de Costa Rica

    it("una hora_accion que ya es hora de pared (la que entrega /api/server-time) se guarda tal cual: el mismo valor en la app y en el servidor", () => {
        const pared = new Date("2026-11-24T11:30:51.000Z"); // 11:30:51 de Costa Rica
        assert.equal(horaDePared(pared, SINCRONIZA).toISOString(), "2026-11-24T11:30:51.000Z");
    });

    it("una hora_accion con el instante real (17:30:51Z, versión anterior de la app) se convierte a las 11:30:51 (#218)", () => {
        const real = new Date("2026-11-24T17:30:51.000Z"); // adelantada 6 horas respecto de la hora de pared de ahora (12:00)
        assert.equal(horaDePared(real, SINCRONIZA).toISOString(), "2026-11-24T11:30:51.000Z");
        assert.equal(horaDePared(new Date("2026-11-24T12:04:00.000Z"), SINCRONIZA).toISOString(), "2026-11-24T12:04:00.000Z"); // dentro de la tolerancia del reloj
    });

    it("sin hora_accion, o con una fecha inválida, usa la hora de pared de ahora; da lo mismo con cualquier TZ", () => {
        for (const vacia of [null, undefined, new Date("no es fecha")]) assert.equal(horaDePared(vacia, SINCRONIZA).toISOString(), "2026-11-24T12:00:00.000Z");
        const sal = enUtc(`{ const { horaDePared } = require("./utils/horaAccion"); console.log(horaDePared(null, new Date("2026-11-23T19:42:24.000Z")).toISOString()); }`);
        assert.equal(sal, "2026-11-23T13:42:24.000Z");
        const otra = execFileSync(process.execPath, ["--import", "tsx", "-e", `{ const { horaDePared } = require("./utils/horaAccion"); console.log(horaDePared(new Date("2026-11-24T11:30:51.000Z"), new Date("2026-11-24T18:00:00.000Z")).toISOString()); }`], { cwd: server, env: { ...process.env, TZ: "Asia/Tokyo" }, encoding: "utf8" }).trim();
        assert.equal(otra, "2026-11-24T11:30:51.000Z");
    });

    it("el entorno de las acciones de Guardify aplica la misma conversión (aprobar/rechazar con hora_accion)", () => {
        const src = leer("utils/guardifyActions/envFactory.ts");
        assert.match(src, /nowIso: \(hora\) => \(hora \? horaDePared\(hora\)\.toISOString\(\) : deps\.ahoraPared\(\)\.toISOString\(\)\),/);
    });

    it("las rutas que guardan la hora usan el helper y ninguna guarda el instante UTC tal cual", () => {
        const permiso = leer("app/api/permit-request/route.ts");
        assert.match(permiso, /const now = horaDePared\(horaAccion\)\.toISOString\(\);/);
        assert.equal(/horaAccion \? horaAccion\.toISOString\(\)/.test(permiso), false);
        assert.match(leer("app/api/mutuos-acuerdos/route.ts"), /const createdAt = horaDePared\(horaAccion\);/);
        assert.match(leer("app/api/activities/equipo/[id]/route.ts"), /const nowIso = horaDePared\(hora_accion \? new Date\(hora_accion\) : null\)\.toISOString\(\);/);
        assert.match(leer("app/api/checklist-supervision/[id]/route.ts"), /fechaNotificacion: horaDePared\(accionAt\),/);
    });
});
