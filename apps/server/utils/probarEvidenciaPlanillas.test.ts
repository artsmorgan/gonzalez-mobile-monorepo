import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";

// Script de la prueba de las cabeceras X-Audit (#252) contra un servidor falso. Solo datos de relleno.
const script = async () => import(pathToFileURL(path.resolve(__dirname, "..", "scripts", "probarEvidenciaPlanillas.mjs")).href) as Promise<any>;
const datos = { puesto: { id: 1, lat: "9.9", lng: "-84.1" }, horario: { id: 2, minutos: 30 }, ejecutivo: { empleadoId: 3, actual: 7, opcion: 8 } };
const correr = async (d: any, responder: (p: any) => number = () => 200) => {
    const peticiones: any[] = [];
    const filas = await (await script()).probarEvidencia({ datos: d, enviar: async (p: any) => { peticiones.push(p); return { status: responder(p), body: {} }; } });
    return { peticiones, filas };
};

describe("#252 · script de las escrituras a Planillas", () => {
    it("reescribe los mismos valores con ubicación, sin ubicación y sin equipo", async () => {
        const { peticiones } = await correr({ puesto: datos.puesto, horario: datos.horario });
        assert.deepEqual(peticiones.map((p) => [p.metodo, Boolean(p.evidencia.equipo), Boolean(p.evidencia.ubicacion)]), [
            ["PUT", true, true], ["PUT", true, false], ["PUT", false, false],
            ["PATCH", true, true], ["PATCH", true, false], ["PATCH", false, false],
        ]);
        assert.deepEqual(peticiones[0].cuerpo, { latitud: "9.9", longitud: "-84.1" });
        assert.deepEqual(peticiones[3].cuerpo, { minutos_almuerzo: 30 });
    });

    it("ejecutivo: deja a la persona como estaba, tuviera uno o no", async () => {
        const con = await correr({ ejecutivo: datos.ejecutivo });
        assert.deepEqual(con.peticiones.map((p) => [p.metodo, p.cuerpo?.ejecutivo_cuenta_id]), [["DELETE", undefined], ["PUT", 7]]);
        const sin = await correr({ ejecutivo: { ...datos.ejecutivo, actual: null } });
        assert.deepEqual(sin.peticiones.map((p) => [p.metodo, p.cuerpo?.ejecutivo_cuenta_id]), [["PUT", 8], ["DELETE", undefined]]);
    });

    it("si el primer cambio del ejecutivo falla no se intenta el segundo, y un error marca FALLA", async () => {
        const { peticiones, filas } = await correr({ ejecutivo: datos.ejecutivo }, () => 500);
        assert.equal(peticiones.length, 1);
        assert.equal(filas[0].resultado, "FALLA");
    });
});
