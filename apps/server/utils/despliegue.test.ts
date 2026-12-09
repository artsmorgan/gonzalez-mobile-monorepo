import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { datosDeDespliegue } from "./despliegue";

describe("versión del servidor: rama y commit del despliegue", () => {
  it("con las variables de Railway devuelve rama, commit completo y corto, ambiente y despliegue", () => {
    const d = datosDeDespliegue({
      RAILWAY_GIT_BRANCH: "production-branch",
      RAILWAY_GIT_COMMIT_SHA: "4f3eae6b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f",
      RAILWAY_ENVIRONMENT_NAME: "production",
      RAILWAY_DEPLOYMENT_ID: "abc-123",
    });
    assert.deepEqual(d, {
      rama: "production-branch",
      commit: "4f3eae6b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f",
      commit_corto: "4f3eae6",
      ambiente: "production",
      despliegue: "abc-123",
      desde_repositorio: true,
    });
  });
  it("sin variables (despliegue que no salió de GitHub) todo queda vacío y desde_repositorio es falso", () => {
    const d = datosDeDespliegue({});
    assert.deepEqual([d.rama, d.commit, d.commit_corto, d.ambiente, d.despliegue, d.desde_repositorio], [null, null, null, null, null, false]);
  });
  it("los valores en blanco cuentan como ausentes; con rama pero sin commit no se considera desde repositorio", () => {
    const d = datosDeDespliegue({ RAILWAY_GIT_BRANCH: "  ", RAILWAY_GIT_COMMIT_SHA: "abcdef1234" });
    assert.equal(d.rama, null);
    assert.equal(d.desde_repositorio, false);
    assert.equal(datosDeDespliegue({ RAILWAY_GIT_BRANCH: "x" }).desde_repositorio, false);
  });
  it("la ruta pide sesión y solo lee", () => {
    const r = fs.readFileSync("app/api/version-servidor/route.ts", "utf8");
    assert.match(r, /verifyAccessTokenByApi\(/);
    assert.match(r, /export async function GET/);
    assert.doesNotMatch(r, /export async function (POST|PUT|DELETE|PATCH)/);
  });
});
