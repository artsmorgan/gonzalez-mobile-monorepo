import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
    GrantsCache,
    PERM_UBICACION_PUESTO,
    guardifyAdmin,
    guardifyRouteGate,
    permissionForRoute,
    type PermissionDeps,
    type UserAccess,
} from "./guardifyPermissions";
import { PERM_REPORTES, REPORTES_OPERATIONS, authorizeReportesOperation } from "./reportesAccess";

const server = path.resolve(__dirname, "..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8").replace(/\r\n/g, "\n");

const operativo: UserAccess = { governed: true, externalId: "111", status: "ACTIVE", role: "Operativo", grants: ["bitacora.registro-de-personas"], conditions: {} };
const supervisor: UserAccess = { ...operativo, externalId: "222", role: "Supervisor", grants: [PERM_UBICACION_PUESTO, PERM_REPORTES] };
const people: Record<string, UserAccess> = { "111": operativo, "222": supervisor, "555": { governed: false, externalId: "555" } };
const cedulas: Record<number, string> = { 1: "111", 2: "222", 5: "555" };

function deps(mode: string | undefined, opts: { fail?: boolean } = {}) {
    const calls: string[] = [];
    const cache = new GrantsCache(async (id) => {
        calls.push(id);
        if (opts.fail) throw new Error("caído");
        return people[id] ?? { governed: false, externalId: id };
    }, 60_000, () => 0);
    const d: PermissionDeps = { env: { GUARDIFY_PERMISSIONS: mode }, cache, cedulaOf: async (id) => cedulas[id] ?? null, log: () => undefined };
    return { d, calls };
}

/** Como en `reportes/create.ts`: el permiso de Reportes sale de Guardify y, sin Guardify, cualquier empleado con sesión. */
const actor = (empleadoId: number, d: PermissionDeps) => ({
    empleadoId,
    isAdmin: async () => false,
    hasPermission: () => guardifyAdmin({ empleadoId, permission: PERM_REPORTES, legacy: async () => true }, d),
});

describe("#248 · Ubicación del puesto en el mapa de permisos", () => {
    it("solo la escritura de la ubicación exige su permiso; el resto de `puestos` y las lecturas no", () => {
        for (const m of ["PUT", "POST", "PATCH", "DELETE", "put"]) assert.equal(permissionForRoute("/api/puestos/5/ubicacion", m), PERM_UBICACION_PUESTO, m);
        assert.equal(permissionForRoute("/api/puestos/5/ubicacion?x=1", "PUT"), PERM_UBICACION_PUESTO);
        assert.equal(permissionForRoute("/api/puestos/5/ubicacion", "GET"), null, "las lecturas no se tocan");
        for (const r of ["/api/puestos/5/notas", "/api/puestos/5/notas/7", "/api/puestos/notas/send-email", "/api/puestos/mis-puestos", "/api/puestos/corpo/3", "/api/puestos/5/ubicacion-otra", "/api/puestos/5/notas/ubicacion", "/api/puestos"]) {
            assert.equal(permissionForRoute(r, "POST"), null, r);
        }
    });

    it("con `on`: un Operativo sin el permiso recibe el 403 de permisos; con el permiso, o sin Guardify, pasa", async () => {
        const on = deps("on");
        const gate = (id: number, d = on.d, method = "PUT") => guardifyRouteGate({ payload: { id }, route: "/api/puestos/9/ubicacion", method }, d);
        assert.equal(await gate(1), `permission_denied|${PERM_UBICACION_PUESTO}`);
        assert.equal(await gate(2), null);
        assert.equal(await gate(5), null, "una persona que Guardify no tiene sigue con la regla de siempre");
        assert.equal(await gate(1, on.d, "GET"), null);
        assert.equal(await gate(1, deps("off").d), null);
        assert.equal(await gate(1, deps("on", { fail: true }).d), null, "Guardify caído: nadie se queda sin servicio");
    });

    it("la pantalla de Ubicación del puesto es la única que la escribe", () => {
        const doc = leer("docs/guardify-permisos.md");
        assert.match(doc, /cambio-de-puesto\.ubicacion-del-puesto/);
    });
});

describe("#248 · Reportes: crear y las vistas previas piden el permiso de Reportes", () => {
    const conPermiso = Object.entries(REPORTES_OPERATIONS).filter(([, v]) => v === "permission").map(([k]) => k);

    it("`createReportJob` y todos los `preview*` (menos la vista previa de administración) llevan el permiso", () => {
        const esperadas = Object.keys(REPORTES_OPERATIONS).filter((o) => o === "createReportJob" || (o.startsWith("preview") && o !== "previewUserLoginRefreshTokens"));
        assert.deepEqual([...conPermiso].sort(), [...esperadas].sort());
        assert.ok(conPermiso.length >= 30, `hay ${conPermiso.length}`);
        assert.equal(REPORTES_OPERATIONS.previewUserLoginRefreshTokens, "admin");
        assert.equal(REPORTES_OPERATIONS.purgeOldReports, "admin");
        for (const o of ["searchEmployees", "listReports", "mobileReportUploadsPath", "createReportePuesto", "listReportesPuesto"]) assert.equal(REPORTES_OPERATIONS[o], "authenticated", o);
    });

    it("con `on`: sin el permiso se deniega con 403 `permission_denied|administracion.reportes`; con el permiso pasa", async () => {
        const { d } = deps("on");
        for (const op of ["createReportJob", "previewActividades", "previewIncidentes"]) {
            const sin = await authorizeReportesOperation(op, actor(1, d));
            assert.deepEqual([sin.ok, !sin.ok && sin.httpStatus, !sin.ok && sin.message], [false, 403, `permission_denied|${PERM_REPORTES}`], op);
            assert.equal((await authorizeReportesOperation(op, actor(2, d))).ok, true, op);
        }
    });

    it("sin Guardify, o si Guardify no tiene a la persona o no responde, siguen como siempre (cualquier empleado con sesión)", async () => {
        for (const [etiqueta, { d }, id] of [["off", deps("off"), 1], ["no gobernada", deps("on"), 5], ["Guardify caído", deps("on", { fail: true }), 1], ["sin variable", deps(undefined), 1]] as const) {
            assert.equal((await authorizeReportesOperation("createReportJob", actor(id, d))).ok, true, etiqueta);
            assert.equal((await authorizeReportesOperation("previewActividades", actor(id, d))).ok, true, etiqueta);
        }
    });

    it("las búsquedas y utilidades no consultan el permiso; las de administración siguen pidiendo rol de administración", async () => {
        const { d, calls } = deps("on");
        for (const op of ["searchEmployees", "listReports", "createReportePuesto"]) assert.equal((await authorizeReportesOperation(op, actor(1, d))).ok, true, op);
        assert.deepEqual(calls, []);
        assert.equal((await authorizeReportesOperation("purgeOldReports", actor(2, d))).ok, false);
    });

    it("si no se puede comprobar el permiso (sin comprobación o con error), se deniega", async () => {
        assert.equal((await authorizeReportesOperation("createReportJob", { empleadoId: 2, isAdmin: async () => true })).ok, false);
        assert.equal((await authorizeReportesOperation("previewActividades", { empleadoId: 2, isAdmin: async () => true, hasPermission: async () => { throw new Error("x"); } })).ok, false);
        assert.equal((await authorizeReportesOperation("previewActividades", { empleadoId: 0, isAdmin: async () => true, hasPermission: async () => true })).ok, false);
    });

    it("`reportes/create.ts` pasa la comprobación del permiso a la autorización, con el mismo permiso", () => {
        const create = leer("app/api/reportes/create.ts");
        assert.match(create, /hasPermission: \(\) => guardifyAdmin\(\{ empleadoId: auth\.empleadoId, permission: PERM_REPORTES, legacy: async \(\) => true, route: "api\/reportes" \}, serverPermissionDeps\),/);
        assert.equal(PERM_REPORTES, "administracion.reportes");
    });

    it("el 403 de Reportes lleva el código de permisos (la app no cierra la sesión)", () => {
        assert.match(leer("app/api/reportes/route.ts"), /status === 403 \? \{ code: "permission_denied" \} : \{\}/);
    });
});
