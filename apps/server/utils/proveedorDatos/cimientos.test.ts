import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { rolBaseDeCategoria } from "./rolBase";
import { ZONA_HORARIA } from "../zonaHoraria";

const server = path.resolve(__dirname, "../..");
const fuente = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8");

describe("#243/#247 cimientos del desacople", () => {
    it("el rol base sale de una sola función (la misma regla de siempre)", () => {
        assert.deepEqual(["ADM", "COO", "SUP", "OFI", "MIS", "OFC", null, "adm"].map(rolBaseDeCategoria), ["ADMINISTRATIVO", "SUPERVISOR", "SUPERVISOR", "OPERATIVO", "OPERATIVO", "OPERATIVO", "OPERATIVO", "ADMINISTRATIVO"]);
        for (const rel of ["app/api/auth/login/route.ts", "app/api/check-permissions/route.ts", "utils/getRoleDivision.ts", "utils/sendNotification.ts", "utils/guardifyReports/peopleRoles.ts"]) {
            assert.match(fuente(rel), /rolBaseDeCategoria\(/, rel);
            assert.doesNotMatch(fuente(rel), /case "COO":/, `${rel} no debe copiar la regla`);
        }
    });

    it("la zona horaria vive en un solo archivo del servidor y de la app", () => {
        assert.equal(ZONA_HORARIA, "America/Costa_Rica");
        const disperso: string[] = [];
        const recorrer = (dir: string) => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                if (["node_modules", ".next"].includes(e.name)) continue;
                const p = path.join(dir, e.name);
                if (e.isDirectory()) recorrer(p);
                else if (e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") && e.name !== "zonaHoraria.ts" && /["']America\/Costa_Rica["']/.test(fs.readFileSync(p, "utf8"))) disperso.push(path.relative(server, p));
            }
        };
        recorrer(path.join(server, "app"));
        recorrer(path.join(server, "utils"));
        assert.deepEqual(disperso, [], "Usa ZONA_HORARIA de utils/zonaHoraria.ts");
        const app = (rel: string) => fs.readFileSync(path.resolve(server, `../mobile/${rel}`), "utf8");
        assert.match(app("utils/zonaHoraria.ts"), /export const ZONA_HORARIA/);
        assert.match(app("hooks/getHoraAccion.ts"), /ahoraParedMs/);
        assert.match(app("screens/MarcarIngresoSalidaScreen.tsx"), /ZONA_HORARIA/);
        assert.doesNotMatch(app("hooks/getHoraAccion.ts") + app("screens/MarcarIngresoSalidaScreen.tsx"), /["']America\/Costa_Rica["']/);
    });

    it("las lecturas simples de personas y estructura pasan por la capa de datos", () => {
        assert.match(fuente("utils/proveedorDatos/personas.ts"), /export const empleadoPorId/);
        for (const f of ["empresaPorId", "clientePorId", "contratoPorId", "sucursalPorId", "puestoPorId", "plazaPorId"]) assert.match(fuente("utils/proveedorDatos/estructura.ts"), new RegExp(`export const ${f}`));
    });
});
