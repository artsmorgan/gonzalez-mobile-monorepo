import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const leer = (rel: string) => fs.readFileSync(path.join(__dirname, "../..", rel), "utf8").replace(/\r\n/g, "\n");

test("«ya registraste la entrega» no es un error para la pantalla de entrega de puestos", () => {
  assert.match(leer("server/app/api/entrega-puestos/route.ts"), /message: "Ya has registrado la entrega de puesto para este turno" \}, \{ status: 200 \}/);
  const pantalla = leer("mobile/screens/EntregaPuestosScreen.tsx");
  assert.match(pantalla, /const data = await response\.json\(\)\.catch\(\(\) => null\);\n      if \(!data\) \{/);
});

test("crear un mantenimiento con el mismo estado que el último lo actualiza sin tocar la fecha de creación", () => {
  const ruta = leer("server/app/api/articulo-mantenimiento/route.ts");
  const bloque = ruta.slice(ruta.indexOf("last_estado === estado_actual) {"), ruta.indexOf('if (estado_actual === "Bueno") {'));
  assert.match(bloque, /action: "UPDATE"/);
  assert.doesNotMatch(bloque, /created_at|action: "POST"/);
  assert.match(ruta, /if \(overrides\?\.estado !== undefined\) data\.estado = overrides\.estado;/);
});
