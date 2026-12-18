import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { aPared, desfaseMs } from "./zonaHoraria";

const server = path.resolve(__dirname, "..");
const mobile = path.resolve(server, "../mobile");
const leer = (base: string, rel: string) => fs.readFileSync(path.join(base, rel), "utf8");

describe("contrato de la hora entre la app y el servidor (desfase de 6 horas)", () => {
    it("la app y el servidor convierten igual el instante real a hora de pared", async () => {
        const app = await import("../../mobile/utils/zonaHoraria");
        for (const iso of ["2026-12-01T18:30:00.000Z", "2026-12-02T03:00:00.123Z", "2026-03-01T00:00:00.000Z", "2026-12-31T23:59:59.999Z"]) {
            const t = new Date(iso);
            assert.equal(app.aPared(t).toISOString(), aPared(t).toISOString(), iso);
            assert.equal(app.desfaseMs(t), desfaseMs(t), iso);
        }
        assert.equal(app.aPared(new Date(1796149800 * 1000)).toISOString(), "2026-12-01T12:30:00.000Z");
        assert.equal(Number.isNaN(app.aPared(new Date("x")).getTime()), true);
    });

    it("/api/server-time entrega la hora de pared (current_time), el instante real (epoch) y la zona, sin depender de la zona del servidor", () => {
        const ruta = leer(server, "app/api/server-time/route.ts");
        assert.match(ruta, /current_time: aPared\(ahora\)\.getTime\(\)/);
        assert.match(ruta, /epoch: ahora\.getTime\(\)/);
        assert.match(ruta, /zona: ZONA_HORARIA, desfase_ms: desfaseMs\(ahora\)/);
        assert.doesNotMatch(ruta.split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n"), /toZonedTime/);
    });

    it("la app trabaja con la hora de pared: el respaldo ya no es el instante real ni depende de la zona del dispositivo", () => {
        const hora = leer(mobile, "hooks/getHoraAccion.ts");
        assert.match(hora, /ahoraParedMs\(\)/);
        assert.doesNotMatch(hora, /toZonedTime/);
        const upd = leer(mobile, "hooks/updateServerTime.ts");
        assert.match(upd, /server_time: String\(ahoraParedMs\(\)\)/);
        assert.match(upd, /data\.epoch != null/);
        assert.match(leer(mobile, "screens/ActivitiesScreen.tsx"), /horaAccionValue \?\? ahoraParedMs\(\)/);
    });

    it("el servidor guarda la hora_accion en hora de pared en TODAS las rutas que la leen (también articulo-mantenimiento)", () => {
        for (const rel of ["app/api/articulo-mantenimiento/route.ts", "app/api/articulo-mantenimiento/[id]/route.ts"]) {
            assert.match(leer(server, rel), /actionTime = horaDePared\(parsed\)/, rel);
        }
    });
});
