import assert from "node:assert/strict";
import test from "node:test";
import { debeExigirUbicacion, decidirUbicacion, puedeAvisarAhora } from "../../mobile/hooks/ubicacionAccionCore";

test("ubicación apagada → avisar; encendida y con permiso → continuar", () => {
  assert.equal(decidirUbicacion({ serviciosActivos: false, permisoConcedido: true, puedePreguntar: true }), "avisar");
  assert.equal(decidirUbicacion({ serviciosActivos: true, permisoConcedido: true, puedePreguntar: true }), "continuar");
});
test("sin permiso: se pide si se puede preguntar; si no, se lleva a los ajustes", () => {
  assert.equal(decidirUbicacion({ serviciosActivos: true, permisoConcedido: false, puedePreguntar: true }), "pedir_permiso");
  assert.equal(decidirUbicacion({ serviciosActivos: true, permisoConcedido: false, puedePreguntar: false }), "avisar");
});
const base = { url: "https://api.x/api/attendance/1", apiBase: "https://api.x", method: "PUT", esReenvioDeCola: false, appActiva: true };
test("solo se exige en escrituras a la API hechas con la app abierta", () => {
  assert.equal(debeExigirUbicacion(base), true);
  assert.equal(debeExigirUbicacion({ ...base, method: "GET" }), false);
  assert.equal(debeExigirUbicacion({ ...base, url: "https://otro.com/x" }), false);
  assert.equal(debeExigirUbicacion({ ...base, appActiva: false }), false);
});
test("los reenvíos de la cola sin conexión y las rutas de sesión no se frenan", () => {
  assert.equal(debeExigirUbicacion({ ...base, esReenvioDeCola: true }), false);
  for (const r of ["login", "refresh", "logout", "error-log", "device-status"]) assert.equal(debeExigirUbicacion({ ...base, url: `https://api.x/api/${r}` }), false, r);
});
test("el aviso no se repite dentro de la ventana", () => {
  assert.equal(puedeAvisarAhora(null, 1000), true);
  assert.equal(puedeAvisarAhora(1000, 5000), false);
  assert.equal(puedeAvisarAhora(1000, 22000), true);
});
