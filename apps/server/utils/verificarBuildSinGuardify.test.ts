import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

// Issue #227: antes de compilar un APK de producción sin Guardify se verifica la configuración (apps/mobile/scripts/verificarBuildSinGuardify.js).
const mobile = path.resolve(__dirname, "../../mobile");
const require_ = createRequire(__filename);
const { verificarExtra, SERVIDOR_PRODUCCION } = require_(path.join(mobile, "scripts", "verificarBuildSinGuardify.js")) as {
    verificarExtra: (extra: Record<string, unknown>, o?: { servidor?: string }) => { ok: boolean; errores: string[]; avisos: string[] };
    SERVIDOR_PRODUCCION: string;
};

const VARS = [
    "EXPO_PUBLIC_API_SERVER", "API_SERVER", "NEXT_PUBLIC_API_SERVER", "EXPO_PUBLIC_ALLOWED_SERVER_HOSTS", "ALLOWED_SERVER_HOSTS",
    "EXPO_PUBLIC_GUARDIFY_ENABLED", "GUARDIFY_ENABLED", "EXPO_PUBLIC_GUARDIFY_URL", "GUARDIFY_URL", "EXPO_PUBLIC_GUARDIFY_COMPANY_CODE", "GUARDIFY_COMPANY_CODE",
    "EXPO_PUBLIC_MOBILE_ACCESS_TOKEN", "MOBILE_ACCESS_TOKEN",
];
/** `extra` de app.config.js con SOLO estas variables de entorno (como lo evalúa Expo al compilar, sin `.env`). */
function extraWith(env: Record<string, string>) {
    const saved = Object.fromEntries(VARS.map((k) => [k, process.env[k]]));
    for (const k of VARS) delete process.env[k];
    Object.assign(process.env, env);
    try {
        const file = path.join(mobile, "app.config.js");
        delete require_.cache[require_.resolve(file)];
        const cfg = require_(file)({ config: {} });
        return (cfg.expo ?? cfg).extra as Record<string, unknown>;
    } finally {
        for (const k of VARS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    }
}

type Perfil = { extends?: string; env?: Record<string, string> };
/** Las variables de entorno de un perfil de EAS, con su cadena de `extends` (el hijo pisa al padre). */
function envDePerfil(nombre: string): Record<string, string> {
    const build = JSON.parse(fs.readFileSync(path.join(mobile, "eas.json"), "utf8")).build as Record<string, Perfil>;
    const cadena: Perfil[] = [];
    for (let p: Perfil | undefined = build[nombre]; p; p = p.extends ? build[p.extends] : undefined) cadena.unshift(p);
    return Object.assign({}, ...cadena.map((p) => p.env ?? {}));
}
const soloLasQueImportan = (env: Record<string, string>) => Object.fromEntries(Object.entries(env).filter(([k]) => VARS.includes(k)));

const PROD_SIN_GUARDIFY = { EXPO_PUBLIC_API_SERVER: SERVIDOR_PRODUCCION, EXPO_PUBLIC_ALLOWED_SERVER_HOSTS: "gonzalez-mobile-server-production.up.railway.app", EXPO_PUBLIC_GUARDIFY_ENABLED: "false", EXPO_PUBLIC_MOBILE_ACCESS_TOKEN: "t" };

describe("#227 · verificación de la configuración de un APK de producción sin Guardify", () => {
    it("la configuración correcta pasa", () => {
        const r = verificarExtra(extraWith(PROD_SIN_GUARDIFY));
        assert.deepEqual([r.ok, r.errores, r.avisos], [true, [], []]);
    });

    it("sin variables NO pasa: la build no trae servidor por defecto, así que olvidar EXPO_PUBLIC_API_SERVER se detecta", () => {
        const r = verificarExtra(extraWith({}));
        assert.equal(r.ok, false);
        assert.ok(r.errores.some((e) => /no trae servidor/.test(e) && /EXPO_PUBLIC_API_SERVER/.test(e)), r.errores.join(" | "));
        assert.ok(r.errores.some((e) => /dominios permitidos/i.test(e)));
        assert.equal(r.errores.some((e) => /ENCENDIDO|URL de Guardify|código de empresa de Guardify/.test(e)), false, "Guardify ya sale apagado por defecto");
    });

    it("Guardify encendido, con URL o con código de empresa: error en cada caso", () => {
        const base = PROD_SIN_GUARDIFY;
        for (const v of ["true", "1", "on", "si", "sí", "TRUE"]) assert.match(verificarExtra(extraWith({ ...base, EXPO_PUBLIC_GUARDIFY_ENABLED: v })).errores.join(" "), /ENCENDIDO/, v);
        assert.match(verificarExtra(extraWith({ ...base, EXPO_PUBLIC_GUARDIFY_URL: "https://guardifyconsole-production.up.railway.app" })).errores.join(" "), /URL de Guardify/);
        assert.match(verificarExtra(extraWith({ ...base, EXPO_PUBLIC_GUARDIFY_COMPANY_CODE: "corporacion-gonzalez" })).errores.join(" "), /código de empresa/);
        for (const v of ["", "false", "0", "no"]) assert.equal(verificarExtra(extraWith({ ...base, EXPO_PUBLIC_GUARDIFY_ENABLED: v })).ok, true, v);
    });

    it("un servidor de desarrollo (túnel o dirección local) o distinto del de producción: error", () => {
        const con = (api: string) => verificarExtra(extraWith({ ...PROD_SIN_GUARDIFY, EXPO_PUBLIC_API_SERVER: api, EXPO_PUBLIC_ALLOWED_SERVER_HOSTS: new URL(api).hostname }));
        assert.match(con("https://specify-families-massachusetts-hide.trycloudflare.com").errores.join(" "), /trycloudflare/);
        assert.match(con("https://abc123.ngrok-free.app").errores.join(" "), /ngrok/);
        for (const local of ["http://localhost:3000", "http://127.0.0.1:3000", "http://192.168.1.20:3000", "http://10.0.0.5:3000", "http://172.20.1.1"]) assert.match(con(local).errores.join(" "), /local/, local);
        assert.match(con("https://api-gonzalez-mobile-monorepo-production.up.railway.app").errores.join(" "), /no el de producción/);
        // con la barra final o en mayúsculas sigue siendo el de producción
        assert.equal(verificarExtra(extraWith({ ...PROD_SIN_GUARDIFY, EXPO_PUBLIC_API_SERVER: `${SERVIDOR_PRODUCCION}/` })).ok, true);
        assert.equal(verificarExtra(extraWith({ ...PROD_SIN_GUARDIFY, EXPO_PUBLIC_API_SERVER: SERVIDOR_PRODUCCION.toUpperCase() })).ok, true);
    });

    it("los dominios permitidos deben ser solo el de producción", () => {
        assert.match(verificarExtra(extraWith({ ...PROD_SIN_GUARDIFY, EXPO_PUBLIC_ALLOWED_SERVER_HOSTS: "otro.example.com" })).errores.join(" "), /solo «gonzalez-mobile-server-production/);
        assert.match(verificarExtra(extraWith({ ...PROD_SIN_GUARDIFY, EXPO_PUBLIC_ALLOWED_SERVER_HOSTS: "gonzalez-mobile-server-production.up.railway.app, otro.example.com" })).errores.join(" "), /solo/);
        assert.equal(verificarExtra({ ...extraWith(PROD_SIN_GUARDIFY), ALLOWED_SERVER_HOSTS: "" }).ok, false);
    });

    it("sin el token de acceso móvil es solo un aviso, no impide compilar", () => {
        const { EXPO_PUBLIC_MOBILE_ACCESS_TOKEN: _t, ...sin } = PROD_SIN_GUARDIFY;
        const r = verificarExtra(extraWith(sin));
        assert.deepEqual([r.ok, r.avisos.length], [true, 1]);
        assert.match(r.avisos[0]!, /MOBILE_ACCESS_TOKEN/);
    });

    it("otro servidor esperado (--servidor) y entradas raras no lanzan", () => {
        assert.equal(verificarExtra(extraWith({ ...PROD_SIN_GUARDIFY, EXPO_PUBLIC_API_SERVER: "https://otro.example.com", EXPO_PUBLIC_ALLOWED_SERVER_HOSTS: "otro.example.com" }), { servidor: "https://otro.example.com" }).ok, true);
        for (const v of [null, undefined, "x", 5, []]) assert.equal(verificarExtra(v as any).ok, false);
    });
});

describe("#227 · los perfiles de EAS", () => {
    it("`production-sin-guardify` compila contra el servidor de producción con Guardify apagado: pasa la verificación", () => {
        const r = verificarExtra(extraWith({ ...soloLasQueImportan(envDePerfil("production-sin-guardify")), EXPO_PUBLIC_MOBILE_ACCESS_TOKEN: "t" }));
        assert.deepEqual([r.ok, r.errores], [true, []]);
    });

    it("`production-prod` también (ya no depende del valor por defecto, que es el de pruebas)", () => {
        const env = envDePerfil("production-prod");
        assert.equal(env.EXPO_PUBLIC_API_SERVER, SERVIDOR_PRODUCCION);
        const r = verificarExtra(extraWith({ ...soloLasQueImportan(env), EXPO_PUBLIC_MOBILE_ACCESS_TOKEN: "t" }));
        assert.deepEqual([r.ok, r.errores], [true, []]);
    });

    it("`guardify-pruebas` es el ÚNICO perfil con Guardify encendido, y por eso no pasa la verificación de producción sin Guardify", () => {
        const build = JSON.parse(fs.readFileSync(path.join(mobile, "eas.json"), "utf8")).build as Record<string, Perfil>;
        const encendidos = Object.keys(build).filter((k) => envDePerfil(k).EXPO_PUBLIC_GUARDIFY_ENABLED === "true");
        assert.deepEqual(encendidos, ["guardify-pruebas"]);
        assert.equal(verificarExtra(extraWith({ ...soloLasQueImportan(envDePerfil("guardify-pruebas")) })).ok, false);
    });

    it("ningún valor por defecto de app.config.js ni de eas.json es un túnel de desarrollo", () => {
        for (const f of ["app.config.js", "eas.json"]) assert.equal(/trycloudflare|ngrok|localtunnel/.test(fs.readFileSync(path.join(mobile, f), "utf8")), false, f);
    });
});

describe("#227 · el script desde la línea de comandos", () => {
    const script = path.join(mobile, "scripts", "verificarBuildSinGuardify.js");
    const conArchivo = (extra: Record<string, unknown>, args: string[] = []) => {
        const f = path.join(os.tmpdir(), `extra-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
        fs.writeFileSync(f, JSON.stringify({ extra }));
        try {
            return spawnSync(process.execPath, [script, "--archivo", f, ...args], { encoding: "utf8" });
        } finally {
            fs.rmSync(f, { force: true });
        }
    };

    it("sale con código 0 si todo está bien y con 1 (y los motivos) si no", () => {
        const bien = conArchivo(extraWith(PROD_SIN_GUARDIFY));
        assert.equal(bien.status, 0, bien.stderr);
        assert.match(bien.stdout, /OK: la configuración es la de producción sin Guardify\./);
        const mal = conArchivo(extraWith({ ...PROD_SIN_GUARDIFY, EXPO_PUBLIC_GUARDIFY_ENABLED: "true", EXPO_PUBLIC_GUARDIFY_URL: "https://g.example" }));
        assert.equal(mal.status, 1);
        assert.match(mal.stderr, /ENCENDIDO/);
        assert.match(mal.stderr, /NO compiles el APK de producción/);
    });

    it("un archivo ilegible o inexistente sale con 2", () => {
        const r = spawnSync(process.execPath, [script, "--archivo", path.join(os.tmpdir(), "no-existe-227.json")], { encoding: "utf8" });
        assert.equal(r.status, 2);
        assert.match(r.stderr, /No se pudo leer la configuración/);
        void execFileSync;
    });
});
