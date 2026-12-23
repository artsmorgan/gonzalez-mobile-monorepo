import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { OBJECT_FORBIDDEN_MESSAGE } from "./objectAccess";

// Script de la prueba con dos usuarios (#181). Solo entradas estructurales: ids y respuestas HTTP.
const raiz = path.resolve(__dirname, "..");
const script = async () => import(pathToFileURL(path.join(raiz, "scripts", "probarAlcance.mjs")).href) as Promise<any>;
const IDS = { a: 1, b: 2, marcaA: 10, marcaB: 20, conAdmin: true, ahora: 0 };
const SIN_ALCANCE = { status: 403, body: { code: "permission_denied", message: OBJECT_FORBIDDEN_MESSAGE } };

describe("#181 · prueba con dos usuarios", () => {
    it("usa el mismo mensaje de rechazo que el servidor y cada ruta apunta a un archivo que existe", async () => {
        const { MENSAJE_SIN_ALCANCE, construirPruebas } = await script();
        assert.equal(MENSAJE_SIN_ALCANCE, OBJECT_FORBIDDEN_MESSAGE);
        for (const t of construirPruebas({ ...IDS, permiso: 40 })) {
            const archivo = t.ruta.split("?")[0].replace("files/999999999", "files/[fileId]").replace("999999999", "[id]").replace(/\/permisos\/40$/, "/[tipo]/[id]").replace(/\/permisos\/40\/rechazar$/, "/[tipo]/[id]/[accion]").replace(/\/(1|2|10|20)(?=\/|$)/g, "/[id]");
            assert.ok(fs.existsSync(path.join(raiz, "app", archivo, "route.ts")), t.ruta);
        }
    });

    it("lo que escribe sobre B no puede guardar nada, salvo «motivo de ausencia», marcado como tal", async () => {
        const { construirPruebas } = await script();
        const escrituras = construirPruebas(IDS).filter((t: any) => t.metodo !== "GET" && !t.soloLectura);
        assert.deepEqual(escrituras.filter((t: any) => t.escribeSiFalla).map((t: any) => t.ruta), ["/api/attendance/20/absent-reason"]);
        for (const t of escrituras.filter((t: any) => !t.escribeSiFalla)) assert.match(t.ruta + t.cuerpo + JSON.stringify(t.headers ?? {}), /prueba-de-alcance|no-valido|999999999/);
    });

    it("un 403 por otra causa, un token vencido o un 404 no cuentan como aprobado", async () => {
        const { evaluar } = await script();
        const ajeno = { espera: "403" };
        assert.equal(evaluar(ajeno, SIN_ALCANCE.status, SIN_ALCANCE.body).resultado, "pasa");
        assert.equal(evaluar(ajeno, 403, { message: "Token inválido" }).resultado, "sin evaluar");
        assert.equal(evaluar(ajeno, 401, {}).resultado, "sin evaluar");
        assert.equal(evaluar(ajeno, 404, { message: "No se encontró la marca" }).resultado, "sin evaluar");
        assert.equal(evaluar(ajeno, 200, {}).resultado, "FALLA");
        assert.equal(evaluar({ espera: "403", soloPruebas: true }, 404, { message: "No encontrado" }).resultado, "no aplica");
        assert.equal(evaluar({ espera: "permitido" }, 500, {}).resultado, "pasa");
        assert.equal(evaluar({ espera: "permitido" }, 403, SIN_ALCANCE.body).resultado, "FALLA");
    });

    it("si algo ajeno no dio 403, «motivo de ausencia» no se envía", async () => {
        const { construirPruebas, ejecutar } = await script();
        const enviadas: string[] = [];
        const filas = await ejecutar(construirPruebas(IDS), async (t: any) => {
            enviadas.push(t.ruta);
            return t.ruta.startsWith("/api/check-permissions") ? { status: 200, body: {} } : SIN_ALCANCE;
        });
        assert.ok(!enviadas.includes("/api/attendance/20/absent-reason"));
        assert.equal(filas.find((f: any) => f.ruta.endsWith("/absent-reason")).resultado, "no enviada");
    });

    it("no corre si el token no es de la persona A", async () => {
        const { main, idDelToken } = await script();
        const token = `x.${Buffer.from(JSON.stringify({ id: 9 })).toString("base64url")}.y`;
        assert.equal(idDelToken(token), 9);
        assert.equal(await main(["--servidor", "http://localhost:1", "--a", "1", "--b", "2", "--marca-a", "10", "--marca-b", "20"], { PRUEBA_TOKEN_A: token }), 2);
    });
});

describe("#181 · casos añadidos a la prueba", () => {
    const de = async (extra: Record<string, unknown> = {}) => (await script()).construirPruebas({ ...IDS, ...extra });
    const tiene = (l: any[], quien: string, espera: string, metodo: string, ruta: string) => l.some((t) => t.quien === quien && t.espera === espera && t.metodo === metodo && t.ruta === ruta);

    it("la operación de reportes de administración: 403 para A, permitida al administrador, y solo lee", async () => {
        const l = await de();
        assert.ok(tiene(l, "A", "403", "POST", "/api/reportes"));
        assert.ok(tiene(l, "admin", "permitido", "POST", "/api/reportes"));
        for (const t of l.filter((t: any) => t.ruta === "/api/reportes")) assert.deepEqual(JSON.parse(t.cuerpo), { operation: "previewUserLoginRefreshTokens" });
    });

    it("alta de empleados retirada (405) y marca de prueba sin excepción para el administrador", async () => {
        const l = await de();
        assert.ok(tiene(l, "A", "405", "POST", "/api/empleados"));
        assert.ok(tiene(l, "admin", "403", "POST", "/api/attendance/2/dev-create-marca"));
    });

    it("escrituras permitidas sobre la marca propia, la de B como administrador y la de un reemplazo", async () => {
        const l = await de({ marcaReemplazo: 30 });
        assert.ok(tiene(l, "A", "permitido", "PUT", "/api/attendance/10"));
        assert.ok(tiene(l, "admin", "permitido", "PUT", "/api/attendance/20"));
        assert.ok(tiene(l, "A", "permitido", "PUT", "/api/attendance/30"));
        assert.ok(!(await de()).some((t: any) => t.ruta.endsWith("/30")), "sin --marca-reemplazo no se envía");
    });

    it("evalúa el 405 y el rechazo por rol", async () => {
        const { evaluar } = await script();
        assert.equal(evaluar({ espera: "405" }, 405, null).resultado, "pasa");
        assert.equal(evaluar({ espera: "405" }, 200, {}).resultado, "FALLA");
        assert.equal(evaluar({ espera: "403", porRol: true }, 403, { code: "permission_denied", message: "x" }).resultado, "pasa");
        assert.equal(evaluar({ espera: "403", porRol: true }, 403, { message: "Token inválido" }).resultado, "sin evaluar");
        assert.equal(evaluar({ espera: "permitido", porRol: true }, 403, { code: "permission_denied", message: "x" }).resultado, "FALLA");
    });
});

describe("#181 · documentos y acciones de Guardify", () => {
    it("documentos: 403 sobre la marca de B y por rol en la propia; el administrador pasa; el documento no existe", async () => {
        const l = (await script()).construirPruebas(IDS);
        const doc = l.filter((t: any) => t.ruta.startsWith("/api/job-manuals/"));
        assert.ok(doc.every((t: any) => t.ruta.includes("999999999")));
        assert.deepEqual(doc.map((t: any) => [t.quien, t.espera, t.metodo]), [["A", "403", "PUT"], ["A", "403", "DELETE"], ["A", "403", "PUT"], ["admin", "permitido", "PUT"]]);
    });

    it("Guardify: solo con --permiso; el detalle no muestra nada y «rechazar» solo se envía si todo lo anterior pasó", async () => {
        const { construirPruebas, evaluar } = await script();
        assert.ok(!construirPruebas(IDS).some((t: any) => t.quien === "guardify-A"));
        const g = construirPruebas({ ...IDS, permiso: 40 }).filter((t: any) => t.quien === "guardify-A");
        assert.deepEqual(g.map((t: any) => [t.metodo, t.espera, Boolean(t.escribeSiFalla)]), [["GET", "sin acciones", false], ["POST", "fuera de alcance", true]]);
        assert.equal(evaluar(g[0], 200, { acciones: [], historial: [] }).resultado, "pasa");
        assert.equal(evaluar(g[0], 200, { acciones: ["rechazar"], historial: [] }).resultado, "FALLA");
        assert.equal(evaluar(g[1], 403, { code: "out_of_scope" }).resultado, "pasa");
        assert.equal(evaluar(g[1], 409, { code: "already_resolved" }).resultado, "sin evaluar");
        assert.equal(evaluar(g[1], 200, {}).resultado, "FALLA");
    });

    it("la firma de Guardify la acepta el propio servidor", async () => {
        const { cabecerasGuardify } = await script();
        const { bindingOf, verifyActorHeaders } = await import("./guardifyActions/actor");
        const url = "http://localhost/api/guardify/actions/permisos/40/rechazar";
        const h = cabecerasGuardify({ llave: "k".repeat(32), metodo: "POST", url, cuerpo: "{}", personaId: 1, ahora: 1000 });
        const claims = verifyActorHeaders(new Headers(h), "k".repeat(32), 1000, bindingOf("POST", url, "{}"));
        assert.equal(claims?.actor.externalId, "1");
    });
});
