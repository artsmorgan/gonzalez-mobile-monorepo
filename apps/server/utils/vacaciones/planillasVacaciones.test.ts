import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { comprobarVacaciones, obtenerVacacionesDisponibles, registrarVacacionesEnPlanillas } from "./planillasVacaciones";

const server = path.resolve(__dirname, "../..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8").replace(/\r\n/g, "\n");

test("sin token de acceso no se comprueba nada", async () => {
  const r = await comprobarVacaciones({ token: "", empleadoCodigo: "1", fechaInicio: new Date("2026-12-20"), fechaFin: new Date("2026-12-22") });
  assert.equal(r.ok, false);
  assert.equal(r.mensaje, "Token de acceso no encontrado");
  assert.deepEqual(r.turnos, []);
});

test("obtener y registrar en Planillas no inventan datos mientras no exista la API", async () => {
  const d = await obtenerVacacionesDisponibles({ token: "t", empleadoCodigo: "1" });
  assert.equal(d.disponible, false);
  assert.equal(d.dias, null);
  const g = await registrarVacacionesEnPlanillas({ token: "t", empleadoId: 1, tipo: "Disfrute", fechaInicio: "2026-12-20", fechaFin: "2026-12-22" });
  assert.equal(g.registrada, false);
});

test("las rutas de vacaciones usan sus propias tablas, el token de acceso y los tipos Disfrute o Pago", () => {
  for (const rel of ["app/api/vacation-request/route.ts", "app/api/vacation-request/[id]/route.ts", "utils/vacaciones/solicitudVacaciones.ts"]) {
    const src = leer(rel);
    assert.doesNotMatch(src, /c_solicitud_permiso|c_archivos_solicitud_permiso/, `${rel} no debe tocar las tablas de permisos`);
    assert.doesNotMatch(src, /Planillas-Token/, `${rel} usa el token de acceso, no el de Planillas`);
  }
  const post = leer("app/api/vacation-request/route.ts");
  assert.match(post, /Vacaciones-Token/);
  assert.match(post, /tipo !== "Disfrute" && tipo !== "Pago"/);
  assert.doesNotMatch(post, /Con goce|Sin goce/);
});

test("el servidor, la app y el esquema registran el módulo con el mismo nombre", () => {
  const evidencia = leer("utils/evidencia.ts");
  assert.match(evidencia, /"c_solicitud_vacaciones"/);
  // Las solicitudes viven solo en la base del API dinámico: el esquema del servidor no las declara.
  assert.doesNotMatch(leer("app/prisma/schema.prisma"), /c_solicitud_vacaciones|c_archivos_solicitud_vacaciones/);
  const dinamico = fs.readFileSync(path.resolve(server, "../../../gonzalez-mobile-dynamic-api/app/prisma/schema.prisma"), "utf8");
  assert.match(dinamico, /model c_solicitud_vacaciones \{/);
  assert.match(dinamico, /model c_archivos_solicitud_vacaciones \{/);
  const menu = fs.readFileSync(path.resolve(server, "../mobile/components/SlideMenu.tsx"), "utf8");
  assert.match(menu, /canSee\('vacation-request', releaseAction\('vacation-request'\)\)/);
  assert.doesNotMatch(menu.slice(menu.indexOf("canSee('vacation-request'"), menu.indexOf("canSee('vacation-request'") + 120), /hasCurrentMarca|hasActiveCurrentMarca/, "sin turno activo también se ve");
});
