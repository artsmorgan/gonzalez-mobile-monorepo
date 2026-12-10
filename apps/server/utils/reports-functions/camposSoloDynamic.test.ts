import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { filtroPuestoIngresoOSalida } from "./camposSoloDynamic";

describe("filtro de puesto de ingreso o salida (campo que vive en dynamic-prisma)", () => {
  it("incluye el puesto de ingreso y el de salida con los mismos ids", () => {
    assert.deepEqual(filtroPuestoIngresoOSalida([3, 7]), [{ puesto_id: { in: [3, 7] } }, { puesto_salida_id: { in: [3, 7] } }]);
  });
  it("no comparte el arreglo de entrada (copias independientes)", () => {
    const ids = [1];
    const f = filtroPuestoIngresoOSalida(ids);
    ids.push(2);
    assert.deepEqual(f[0].puesto_id.in, [1]);
  });
  it("los reportes usan el ayudante y no escriben `puesto_salida_id` en un `where` tipado", () => {
    for (const f of ["utils/reports-functions/registroVisitasReport.ts", "utils/reports-functions/visitasVehiculosReport.ts"]) {
      const src = fs.readFileSync(f, "utf8");
      assert.match(src, /filtroPuestoIngresoOSalida\(filters\.puestoIds\)/, f);
      assert.doesNotMatch(src, /\{\s*puesto_salida_id:\s*\{\s*in:/, `${f} no debe escribir el filtro a mano`);
    }
  });
  it("el esquema local no declara el campo (se regenera desde la base real)", () => {
    const schema = fs.readFileSync("app/prisma/schema.prisma", "utf8");
    assert.doesNotMatch(schema, /puesto_salida_id/);
  });
});
