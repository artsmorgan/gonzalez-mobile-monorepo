import assert from "node:assert/strict";
import test from "node:test";
import { appVersionDeLaPeticion } from "./verifyAccessTokenByApi";
import { versionInsuficiente } from "./guardifyDevices";

const req = (header: string | null, query: string | null) => ({
    headers: { get: (n: string) => (n.toLowerCase() === "x-app-version" ? header : null) },
    nextUrl: { searchParams: { get: (n: string) => (n === "app_version" ? query : null) } },
});

test("la versión sale de la cabecera o, si no hay, del parámetro app_version de la URL", () => {
    assert.equal(appVersionDeLaPeticion(req("1.0.10", null)), "1.0.10");
    assert.equal(appVersionDeLaPeticion(req(null, "1.0.10")), "1.0.10");
    assert.equal(appVersionDeLaPeticion(req("1.0.9", "1.0.1")), "1.0.9");
    assert.equal(appVersionDeLaPeticion(req("  ", " 1.0.10 ")), "1.0.10");
    assert.equal(appVersionDeLaPeticion(req(null, null)), null);
});

test("un archivo pedido con ?token=&app_version= ya no se corta por «falta versión»", () => {
    assert.equal(versionInsuficiente(null, "1.0.9"), true); // antes: la URL sin cabecera cortaba con 403
    assert.equal(versionInsuficiente(appVersionDeLaPeticion(req(null, "1.0.10")), "1.0.9"), false);
    assert.equal(versionInsuficiente(appVersionDeLaPeticion(req(null, "1.0.8")), "1.0.9"), true); // una versión vieja sigue cortándose
});
