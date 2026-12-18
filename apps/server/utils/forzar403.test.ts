import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { cuerpo403DePrueba, debeForzar403 } from "./forzar403";

const ON = { FORZAR_403_PRUEBA: "on", APP_MODE: "dev" };

test("sin la variable, o en off, no fuerza nada", () => {
  assert.equal(debeForzar403("POST", "/api/incidents", {}), false);
  assert.equal(debeForzar403("POST", "/api/incidents", { FORZAR_403_PRUEBA: "off" }), false);
  assert.equal(debeForzar403("POST", "/api/incidents", { FORZAR_403_PRUEBA: "true" }), false);
});
test("en on fuerza solo la ruta y el método elegidos (por defecto, el alta de incidentes)", () => {
  assert.equal(debeForzar403("POST", "/api/incidents", ON), true);
  assert.equal(debeForzar403("POST", "/api/incidents/", ON), true);
  assert.equal(debeForzar403("GET", "/api/incidents", ON), false);
  assert.equal(debeForzar403("POST", "/api/incidents/5/contributions", ON), false);
  const otras = { ...ON, FORZAR_403_RUTAS: "PUT:/api/visitors, POST:/api/voice-notes" };
  assert.equal(debeForzar403("POST", "/api/voice-notes", otras), true);
  assert.equal(debeForzar403("POST", "/api/incidents", otras), false);
});
test("en producción nunca actúa, aunque esté en on", () => {
  assert.equal(debeForzar403("POST", "/api/incidents", { FORZAR_403_PRUEBA: "on", APP_MODE: " Production " }), false);
});
test("el mensaje no es el de Guardify: la app no debe quitar la acción de la cola", () => {
  assert.equal(cuerpo403DePrueba().code, "permission_denied");
  assert.equal(cuerpo403DePrueba().message.startsWith("permission_denied|"), false);
});
test("el middleware lo aplica", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../middleware.ts"), "utf8");
  assert.match(src, /debeForzar403\(request\.method, request\.nextUrl\.pathname\)/);
  assert.match(src, /status: 403/);
});
