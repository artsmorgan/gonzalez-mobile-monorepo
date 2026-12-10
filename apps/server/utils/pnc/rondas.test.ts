import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { CONFIG_PNC_DEFECTO } from "./reglas";
import type { PncAutoDeps } from "./crearPncAutomatico";
import { MAX_RONDAS_POR_ENVIO, pncDeRondas } from "./rondas";

function deps(o: { abierto?: boolean } = {}) {
    const creados: Record<string, unknown>[] = [];
    const d: PncAutoDeps = {
        hoy: () => "2026-12-02",
        ubicacionDePuesto: async () => ({ cliente: 1, corpo: 2, empresa: 3, division: 4, contrato: 5 }),
        buscarAbierto: async () => (o.abierto ? { id: 99 } : null),
        buscarPorClave: async () => null,
        crear: async (data) => { creados.push(data); return { id: creados.length }; },
        config: async () => CONFIG_PNC_DEFECTO,
        notificar: async () => {},
        registrarError: () => {},
    };
    return { d, creados };
}

describe("#241 PNC de rondas omitidas, incompletas o fuera de frecuencia (Vigicontrol)", () => {
    it("crea un PNC «Ronda omitida o incompleta» por ronda, con el motivo y la ronda como registro", async () => {
        const { d, creados } = deps();
        const r = await pncDeRondas(d, [
            { ronda_id: 12, puesto_id: 40, estado: "omitida", programada_para: "2026-12-01T22:00:00", nombre: "Ronda perimetral" },
            { ronda_id: 13, puesto_id: 40, estado: "incompleta", programada_para: "2026-12-01T23:00:00", detalle: "Faltaron 2 de 6 puntos" },
            { ronda_id: 14, puesto_id: 41, estado: "fuera_de_frecuencia" },
        ]);
        assert.deepEqual([r.recibidas, r.creados, r.duplicados, r.invalidos.length, r.errores], [3, 3, 0, 0, 0]);
        const texto = JSON.stringify(creados[0]);
        assert.match(texto, /Ronda perimetral/);
        assert.match(JSON.stringify(creados[0]), /omitida/);
        assert.match(JSON.stringify(creados[1]), /Faltaron 2 de 6 puntos/);
        assert.match(JSON.stringify(creados[2]), /fuera de la frecuencia establecida/);
        assert.match(JSON.stringify(creados[0]), /vigicontrol_ronda/);
    });

    it("no duplica si ya hay un PNC abierto de esa ronda, y rechaza lo inválido sin tumbar el resto", async () => {
        const dup = deps({ abierto: true });
        assert.deepEqual((await pncDeRondas(dup.d, [{ ronda_id: 12, puesto_id: 40, estado: "omitida" }])).duplicados, 1);
        const { d, creados } = deps();
        const r = await pncDeRondas(d, [{ ronda_id: 0, puesto_id: 40, estado: "omitida" }, { ronda_id: 1, puesto_id: 0, estado: "omitida" }, { ronda_id: 2, puesto_id: 40, estado: "rara" }, { ronda_id: 3, puesto_id: 40, estado: "omitida" }]);
        assert.deepEqual([r.creados, r.invalidos.map((i) => i.indice)], [1, [0, 1, 2]]);
        assert.equal(creados.length, 1);
        assert.deepEqual((await pncDeRondas(d, "no es lista")).recibidas, 0);
    });

    it("la ruta exige la llave, limita el envío y está documentada", () => {
        const server = path.resolve(__dirname, "../..");
        const ruta = fs.readFileSync(path.join(server, "app/api/pnc-automatico/rondas/route.ts"), "utf8");
        assert.match(ruta, /verifyPncRevisionKey\(req\.headers\)/);
        assert.match(ruta, /MAX_RONDAS_POR_ENVIO/);
        assert.equal(MAX_RONDAS_POR_ENVIO, 500);
        assert.match(fs.readFileSync(path.join(server, "docs/guardify-reports-api.md"), "utf8"), /\/api\/pnc-automatico\/rondas/);
    });
});
