import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import {
    SESSION_CLOSE_LOG_KEY,
    SESSION_CLOSE_LOG_MAX,
    TRANSIENT_WINDOW_MS,
    classifyRefreshResponse,
    clearRefreshTransient,
    markRefreshTransient,
    noteCredentialReadFailure,
    recordSessionClose,
    resetSessionGuard,
    resolveStoredSession,
    runRefreshWithRetry,
    shouldSkipLogout,
    type RefreshAttempt,
} from "../../mobile/hooks/sessionGuard";
import { classifyHttpFailure, shouldCloseSession } from "../../mobile/hooks/apiFailure";

const mobile = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", "..", "mobile", p), "utf8");
const sinEspera = async () => undefined;

beforeEach(() => resetSessionGuard());

describe("rebote al login: la renovación del token separa fallo pasajero de rechazo", () => {
    it("clasifica la respuesta: 5xx, 408, 425 y 429 son pasajeros; 401, 403, 400 y 404 son rechazo; 2xx sigue", () => {
        for (const s of [500, 502, 503, 504, 408, 425, 429]) assert.equal(classifyRefreshResponse(s), "transient", String(s));
        for (const s of [401, 403, 400, 404, 422]) assert.equal(classifyRefreshResponse(s), "rejected", String(s));
        assert.equal(classifyRefreshResponse(200), null);
    });

    it("red caída o 5xx dos veces y luego bien: se renueva sin cerrar nada", async () => {
        const seq: RefreshAttempt[] = [{ outcome: "transient" }, { outcome: "transient" }, { outcome: "ok" }];
        let n = 0;
        assert.equal(await runRefreshWithRetry(async () => seq[n++]!, { sleep: sinEspera }), "ok");
        assert.equal(n, 3);
    });

    it("siempre pasajero: agota los reintentos y devuelve `transient` (no `rejected`)", async () => {
        let n = 0;
        assert.equal(await runRefreshWithRetry(async () => (n++, { outcome: "transient" as const }), { sleep: sinEspera }), "transient");
        assert.equal(n, 3, "1 intento + 2 reintentos");
    });

    it("un rechazo del servidor no se reintenta", async () => {
        let n = 0;
        assert.equal(await runRefreshWithRetry(async () => (n++, { outcome: "rejected" as const }), { sleep: sinEspera }), "rejected");
        assert.equal(n, 1);
    });

    it("si el token nuevo no se pudo guardar no se repite (gastaría otro token)", async () => {
        let n = 0;
        assert.equal(await runRefreshWithRetry(async () => (n++, { outcome: "transient" as const, retryable: false }), { sleep: sinEspera }), "transient");
        assert.equal(n, 1);
    });

    it("una excepción durante el intento cuenta como pasajera", async () => {
        let n = 0;
        const r = await runRefreshWithRetry(async () => { n++; if (n < 3) throw new Error("red"); return { outcome: "ok" as const }; }, { sleep: sinEspera });
        assert.equal(r, "ok");
    });

    it("espera entre intentos con los plazos indicados", async () => {
        const esperas: number[] = [];
        await runRefreshWithRetry(async () => ({ outcome: "transient" as const }), { delaysMs: [10, 20], sleep: async (ms) => { esperas.push(ms); } });
        assert.deepEqual(esperas, [10, 20]);
    });
});

describe("rebote al login: los cierres de sesión tras un fallo pasajero se omiten, los confirmados no", () => {
    it("sin fallo pasajero reciente, todo cierre se hace", () => {
        assert.equal(shouldSkipLogout(undefined), false);
        assert.equal(shouldSkipLogout({ reason: "x" }), false);
    });
    it("con fallo pasajero reciente: se omite el cierre sin `force`; el forzado se hace siempre", () => {
        markRefreshTransient(1_000);
        assert.equal(shouldSkipLogout({ reason: "renovación_fallida" }, 5_000), true);
        assert.equal(shouldSkipLogout(undefined, 5_000), true);
        assert.equal(shouldSkipLogout({ force: true, reason: "la persona cerró sesión" }, 5_000), false);
        assert.equal(shouldSkipLogout({ force: true, reason: "sesión_revocada" }, 5_000), false);
    });
    it("el fallo pasajero caduca, y un rechazo o un éxito posterior lo limpian", () => {
        markRefreshTransient(1_000);
        assert.equal(shouldSkipLogout({}, 1_000 + TRANSIENT_WINDOW_MS + 1), false);
        markRefreshTransient(1_000);
        clearRefreshTransient();
        assert.equal(shouldSkipLogout({}, 2_000), false);
    });
});

describe("rebote al login: las credenciales que faltan se vuelven a leer", () => {
    const completa = { access: "a", refresh: "r", createdAt: "1" };
    const vacia = { access: null, refresh: null, createdAt: null };
    it("completas a la primera: ok", async () => {
        assert.deepEqual(await resolveStoredSession(async () => completa, { sleep: sinEspera }), { kind: "ok", session: { access: "a", refresh: "r", createdAt: "1" } });
    });
    it("vacías la primera vez y presentes la segunda (almacén que tardó): ok, sin cerrar sesión", async () => {
        let n = 0;
        const r = await resolveStoredSession(async () => (n++ === 0 ? vacia : completa), { sleep: sinEspera });
        assert.equal(r.kind, "ok");
    });
    it("faltan de verdad y el almacén no dio error: `missing` (se cierra la sesión)", async () => {
        assert.equal((await resolveStoredSession(async () => vacia, { sleep: sinEspera })).kind, "missing");
        assert.equal((await resolveStoredSession(async () => ({ ...completa, refresh: null }), { sleep: sinEspera })).kind, "missing");
    });
    it("faltan y el almacén seguro dio error al leer: `unreadable` (NO se cierra la sesión)", async () => {
        noteCredentialReadFailure();
        assert.equal((await resolveStoredSession(async () => vacia, { sleep: sinEspera })).kind, "unreadable");
    });
    it("la lectura lanza: se anota como error del almacén y no se cierra", async () => {
        const r = await resolveStoredSession(async () => { throw new Error("keystore"); }, { sleep: sinEspera });
        assert.equal(r.kind, "unreadable");
    });
});

describe("rebote al login: bitácora de cierres", () => {
    const memoria = () => {
        const m = new Map<string, string>();
        return { m, getItem: async (k: string) => m.get(k) ?? null, setItem: async (k: string, v: string) => void m.set(k, v) };
    };
    it("guarda cada cierre y cada omisión con su motivo, solo los últimos 20", async () => {
        const s = memoria();
        for (let i = 0; i < SESSION_CLOSE_LOG_MAX + 5; i++) await recordSessionClose(s, { action: i % 2 ? "closed" : "skipped", reason: `m${i}` }, 1_700_000_000_000 + i);
        const lista = JSON.parse(s.m.get(SESSION_CLOSE_LOG_KEY)!);
        assert.equal(lista.length, SESSION_CLOSE_LOG_MAX);
        assert.equal(lista[lista.length - 1].reason, `m${SESSION_CLOSE_LOG_MAX + 4}`);
        assert.match(lista[0].at, /^2023-11-14T/);
    });
    it("un almacenamiento dañado o que falla no rompe el cierre", async () => {
        const s = memoria();
        s.m.set(SESSION_CLOSE_LOG_KEY, "{roto");
        await recordSessionClose(s, { action: "closed", reason: "x" });
        assert.equal(JSON.parse(s.m.get(SESSION_CLOSE_LOG_KEY)!).length, 1);
        await recordSessionClose({ getItem: async () => { throw new Error("x"); }, setItem: async () => { throw new Error("x"); } }, { action: "closed", reason: "x" });
    });
});

describe("rebote al login: el cableado y lo que NO cambia (permisos de Guardify)", () => {
    it("una falta de permiso de Guardify sigue sin cerrar la sesión", () => {
        assert.equal(classifyHttpFailure(403, { message: "permission_denied|incidentes.incidentes" }), "permission_denied");
        assert.equal(classifyHttpFailure(403, { code: "permission_denied" }), "permission_denied");
        assert.equal(shouldCloseSession("permission_denied"), false);
        assert.equal(shouldCloseSession("server_error"), false);
        assert.equal(shouldCloseSession("network"), false);
        // authedFetch devuelve la respuesta antes de cualquier cierre cuando es permission_denied
        const a = mobile("hooks/authedFetch.ts");
        assert.match(a, /if \(failure === 'permission_denied'\) \{\s*recordAuthedFailure\(failure\);\s*return response;\s*\}/);
        const f = mobile("hooks/forbiddenResponse.ts");
        assert.match(f, /if \(kind === 'permission_denied'\) \{[\s\S]{0,400}return new PermissionDeniedError/);
    });
    it("los cierres confirmados por el servidor o pedidos por la persona van con `force`", () => {
        assert.match(mobile("hooks/authedFetch.ts"), /await logout\(\{ force: true, reason: `servidor_\$\{failure\}` \}\)/);
        assert.match(mobile("hooks/forbiddenResponse.ts"), /logout\(\{ force: true, reason: 'sesión_revocada' \}\)/);
        assert.match(mobile("hooks/forbiddenResponse.ts"), /logout\(\{ force: true, reason: 'servidor_403_token_invalido' \}\)/);
        assert.match(mobile("components/SlideMenu.tsx"), /logout\(\{ force: true, reason: 'la persona cerró sesión' \}\)/);
        assert.match(mobile("components/DeviceStatusModal.tsx"), /logout\(\{ force: true, reason:/);
    });
    it("la renovación fallida de la verificación previa NO es forzada; la del contexto reintenta y marca el fallo pasajero", () => {
        const g = mobile("hooks/getValidAccessTokenOrLogout.ts");
        assert.match(g, /await logout\(\{ reason: 'renovación_fallida' \}\)/);
        assert.match(g, /resolveStoredSession\(readSession\)/);
        const c = mobile("contexts/AuthContext.tsx");
        assert.match(c, /runRefreshWithRetry\(attemptRefresh\)/);
        assert.match(c, /if \(outcome === 'transient'\) markRefreshTransient\(\);\s*else clearRefreshTransient\(\);/);
        assert.match(c, /if \(shouldSkipLogout\(opts\)\)/);
        assert.match(c, /'session_close_log_v1'/, "la bitácora sobrevive al barrido del inicio de sesión");
    });
    it("el almacén seguro anota sus errores de lectura", () => {
        assert.match(mobile("hooks/secureStorageRouter.ts"), /noteCredentialReadFailure\(\);/);
    });
});
