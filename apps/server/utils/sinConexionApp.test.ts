import assert from "node:assert/strict";
import test from "node:test";
import { debeAvisarSinConexion, sinInternet } from "../../mobile/hooks/sinConexionLogica";

test("solo un «no» explícito cuenta como falta de internet", () => {
  assert.equal(sinInternet({ isConnected: false }), true);
  assert.equal(sinInternet({ isConnected: true, isInternetReachable: false }), true);
  assert.equal(sinInternet({ isConnected: true, isInternetReachable: null }), false);
  assert.equal(sinInternet({}), false);
});

test("se avisa solo sin sesión, sin internet y con la sesión ya leída", () => {
  const base = { cargandoSesion: false, conSesion: false, sinInternet: true };
  assert.equal(debeAvisarSinConexion(base), true);
  assert.equal(debeAvisarSinConexion({ ...base, conSesion: true }), false);
  assert.equal(debeAvisarSinConexion({ ...base, cargandoSesion: true }), false);
  assert.equal(debeAvisarSinConexion({ ...base, sinInternet: false }), false);
});
