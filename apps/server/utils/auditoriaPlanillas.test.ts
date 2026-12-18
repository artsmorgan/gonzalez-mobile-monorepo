import assert from "node:assert/strict";
import test from "node:test";
import { cabecerasAuditoriaPlanillas, cabecerasDeAccion, conAuditoriaPlanillas, esErrorCabecerasAuditoria } from "./auditoriaPlanillas";
import { makeActionEnv, type EnvDeps } from "./guardifyActions/envFactory";
import { construirEvidencia } from "./evidencia";

const ok = { dispositivo: "dev_8f3a21", latitud: "9.9341", longitud: "-84.0877", cedula: "1-2345-6789", firma: "a".repeat(64), timestamp: "2026-12-13T10:15:00-06:00" };
const ON = { PLANILLAS_AUDIT_HEADERS: "on" };
const actor = { id: 7, cedula: "1-2345-6789", sessionId: "ses_1", gdev: "" };
const CAB = ["X-Audit-Device-Id", "X-Audit-Latitude", "X-Audit-Longitude", "X-Audit-Cedula", "X-Audit-Signature", "X-Audit-Timestamp"];

test("seis datos válidos → las seis cabeceras", () => {
  assert.deepEqual(Object.keys(cabecerasAuditoriaPlanillas(ok)).sort(), [...CAB].sort());
});
test("falta una, latitud fuera de rango o device id con espacios → {}", () => {
  assert.deepEqual(cabecerasAuditoriaPlanillas({ ...ok, cedula: "" }), {});
  assert.deepEqual(cabecerasAuditoriaPlanillas({ ...ok, latitud: "91" }), {});
  assert.deepEqual(cabecerasAuditoriaPlanillas({ ...ok, longitud: "-181" }), {});
  assert.deepEqual(cabecerasAuditoriaPlanillas({ ...ok, dispositivo: "dev 1" }), {});
  assert.deepEqual(cabecerasAuditoriaPlanillas({ ...ok, timestamp: "2026-12-13 10:15" }), {});
  assert.deepEqual(cabecerasAuditoriaPlanillas({ ...ok, firma: "con espacio" }), {});
});
test("apagado por defecto: sin PLANILLAS_AUDIT_HEADERS=on no manda nada", () => {
  const h = { "x-device-uid": "dev1", "x-evidence-lat": "9.9", "x-evidence-lng": "-84.0", "x-evidence-at": "1781000000000" };
  assert.deepEqual(cabecerasDeAccion({ tabla: "c_marca_dia", headers: h, actor, env: {} }), {});
  assert.equal(Object.keys(cabecerasDeAccion({ tabla: "c_marca_dia", headers: h, actor, env: ON })).length, 6);
});
test("con evidencia completa manda las seis, con la hora en -06:00", () => {
  const h = { "x-device-uid": "dev1", "x-evidence-lat": "9.9341", "x-evidence-lng": "-84.0877", "x-evidence-at": String(Date.UTC(2026, 11, 13, 10, 15, 0)) };
  const c = cabecerasDeAccion({ tabla: "c_marca_dia", headers: h, actor, env: ON });
  assert.equal(c["X-Audit-Latitude"], "9.9341");
  assert.equal(c["X-Audit-Timestamp"], "2026-12-13T10:15:00-06:00");
  assert.match(c["X-Audit-Signature"], /^[0-9a-f]{64}$/);
});
test("GPS encendido sin posición → 0,0 hacia Planillas y null en la evidencia propia", () => {
  const h = { "x-device-uid": "dev1", "x-evidence-at": String(Date.UTC(2026, 11, 13, 10, 15, 0)) };
  const c = cabecerasDeAccion({ tabla: "c_marca_dia", headers: h, actor, env: ON });
  assert.equal(c["X-Audit-Latitude"], "0");
  assert.equal(c["X-Audit-Longitude"], "0");
  const ev = construirEvidencia({ tabla: "c_marca_dia", registroId: 5, accion: "UPDATE" }, { headers: h, actor, datos: null, ahoraMs: Date.now() });
  assert.equal(ev?.latitud, null);
  assert.equal(ev?.longitud, null);
  assert.equal(ev?.ubicacionOrigen, "sin_gps");
});
test("sin equipo o sin cédula (consola de Guardify) → ninguna cabecera, con el motivo", () => {
  const motivos: string[] = [];
  assert.deepEqual(cabecerasDeAccion({ tabla: "c_marca_dia", headers: {}, actor, env: ON, alOmitir: (m) => motivos.push(m) }), {});
  assert.deepEqual(cabecerasDeAccion({ tabla: "c_marca_dia", headers: { "x-device-uid": "d" }, actor: { id: 1 }, env: ON, alOmitir: (m) => motivos.push(m) }), {});
  assert.deepEqual(motivos, ["sin equipo", "sin cédula"]);
});
test("si Planillas responde 400 INVALID_AUDIT_HEADERS se repite UNA vez sin cabeceras", async () => {
  const err = { response: { status: 400, data: { code: "INVALID_AUDIT_HEADERS" } } };
  assert.equal(esErrorCabecerasAuditoria(err), true);
  assert.equal(esErrorCabecerasAuditoria({ response: { status: 400, data: { code: "OTRO" } } }), false);
  const llamadas: Array<Record<string, string>> = [];
  let avisos = 0;
  const r = await conAuditoriaPlanillas({ "X-Audit-Cedula": "1" }, async (extra) => { llamadas.push(extra); if (Object.keys(extra).length) throw err; return "ok"; }, () => { avisos++; });
  assert.equal(r, "ok");
  assert.equal(llamadas.length, 2);
  assert.deepEqual(llamadas[1], {});
  assert.equal(avisos, 1);
});
test("otro error no se reintenta, y sin cabeceras se llama una sola vez", async () => {
  let n = 0;
  await assert.rejects(conAuditoriaPlanillas({ "X-Audit-Cedula": "1" }, async () => { n++; throw { response: { status: 500 } }; }));
  assert.equal(n, 1);
  n = 0;
  await conAuditoriaPlanillas({}, async () => { n++; return 1; });
  assert.equal(n, 1);
});

test("acciones: las cabeceras solo existen en peticiones de la app, no en las de Guardify", () => {
  const deps = { markInternalRequest: () => {}, cabecerasAuditoria: () => ({ "X-Audit-Cedula": "1" }) } as unknown as EnvDeps;
  assert.deepEqual(makeActionEnv(deps, {}, "r", "PUT", { verifyUser: true }).cabecerasAuditoria?.("c_solicitud_permiso", "UPDATE"), { "X-Audit-Cedula": "1" });
  assert.equal(makeActionEnv(deps, {}, "r", "PUT", { verifyUser: false }).cabecerasAuditoria, undefined);
});

test("acciones: aprobar permiso, aprobar mutuo y la carga masiva mandan las cabeceras a Planillas", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  for (const f of ["aprobar-permiso", "aprobar-mutuo", "inventario"]) {
    assert.match(fs.readFileSync(path.join(__dirname, "guardifyActions", `${f}.ts`), "utf8"), /env\.cabecerasAuditoria\?\.\(/, f);
  }
  for (const r of ["permit-request/[id]", "mutuos-acuerdos/[id]/firma-ejecutivo", "mantenimiento-equipo/bulk-articulos"]) {
    assert.match(fs.readFileSync(path.join(__dirname, "..", "app", "api", r, "route.ts"), "utf8"), /verifyUser: true, payload \}/, r);
  }
});

test("log: avisa cuando Planillas acepta las cabeceras, sin sus valores; calla si no se mandaron o se rechazaron", async (t) => {
  const lineas: string[] = [];
  t.mock.method(console, "log", (...a: unknown[]) => void lineas.push(a.join(" ")));
  await conAuditoriaPlanillas({ "X-Audit-Cedula": "999999999", "X-Audit-Latitude": "9.5" }, async () => 1);
  assert.equal(lineas.length, 1);
  assert.match(lineas[0]!, /cabeceras X-Audit enviadas y aceptadas/);
  assert.doesNotMatch(lineas[0]!, /999999999|9\.5/);
  await conAuditoriaPlanillas({}, async () => 1);
  const rechazo = { response: { status: 400, data: { code: "INVALID_AUDIT_HEADERS" } } };
  await conAuditoriaPlanillas({ "X-Audit-Cedula": "1" }, async (extra) => { if (Object.keys(extra).length) throw rechazo; return 1; });
  await assert.rejects(conAuditoriaPlanillas({ "X-Audit-Cedula": "1" }, async () => { throw new Error("caída"); }));
  assert.equal(lineas.length, 1);
});
