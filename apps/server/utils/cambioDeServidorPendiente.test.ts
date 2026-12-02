import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { WIPE_MAX_WAIT_MS, countPendingActions } from "../../mobile/hooks/guardifyWipe";
import { SERVER_SWITCH_PENDING_KEY, decideServerSwitch, parseServerSwitchPending } from "../../mobile/hooks/serverSwitchPending";

const mobile = path.resolve(__dirname, "..", "..", "mobile");
const leer = (rel: string) => fs.readFileSync(path.join(mobile, rel), "utf8").replace(/\r\n/g, "\n");
const H = 3_600_000;
const DESDE = Date.UTC(2026, 10, 25, 8, 0);

describe("#214 · el cambio de servidor espera a que se sincronice lo pendiente", () => {
    it("sin acciones pendientes se cambia de inmediato", () => {
        assert.deepEqual(decideServerSwitch({ pending: 0, since: DESDE, now: DESDE }), { action: "switch", cause: "synced" });
        assert.deepEqual(decideServerSwitch({ pending: 0, since: DESDE, now: DESDE + 10 * H }), { action: "switch", cause: "synced" });
    });

    it("con acciones pendientes se espera, con el plazo de 72 horas contado desde el primer aviso", () => {
        const d = decideServerSwitch({ pending: 3, since: DESDE, now: DESDE + 5 * H });
        assert.equal(d.action, "wait");
        if (d.action !== "wait") return;
        assert.equal(d.deadlineAt, DESDE + WIPE_MAX_WAIT_MS);
        assert.equal(d.remainingMs, 67 * H);
        assert.equal(WIPE_MAX_WAIT_MS, 72 * H);
    });

    it("pasadas las 72 horas se cambia aunque quede algo (el equipo no vuelve a conectarse o el servidor anterior ya no responde)", () => {
        assert.deepEqual(decideServerSwitch({ pending: 3, since: DESDE, now: DESDE + 72 * H - 1 }).action, "wait");
        assert.deepEqual(decideServerSwitch({ pending: 3, since: DESDE, now: DESDE + 72 * H }), { action: "switch", cause: "deadline" });
        assert.deepEqual(decideServerSwitch({ pending: 3, since: DESDE, now: DESDE + 200 * H }), { action: "switch", cause: "deadline" });
    });

    it("un reloj que retrocede no alarga la espera más allá del plazo completo", () => {
        const d = decideServerSwitch({ pending: 1, since: DESDE, now: DESDE - 10 * H });
        assert.equal(d.action, "wait");
        if (d.action === "wait") assert.equal(d.remainingMs, 72 * H);
    });

    it("se pueden cambiar los plazos (solo para probar)", () => {
        assert.deepEqual(decideServerSwitch({ pending: 1, since: DESDE, now: DESDE + 2 * H, maxWaitMs: 2 * H }), { action: "switch", cause: "deadline" });
    });

    it("las acciones pendientes se cuentan como en el borrado remoto: las colas `*_actions`, sin el desregistro de notificaciones", () => {
        assert.equal(countPendingActions([["incidents_actions", JSON.stringify([{}, {}])], ["visitors_actions", JSON.stringify([{}])], ["push_device_actions", JSON.stringify([{}, {}, {}])], ["activities_cache", JSON.stringify([{}, {}])]]), 3);
        assert.equal(countPendingActions([["incidents_actions", "no es json"], ["visitors_actions", null]]), 0);
    });
});

describe("#214 · lo guardado del cambio en espera", () => {
    it("se lee lo guardado; lo dañado o incompleto es null", () => {
        assert.deepEqual(parseServerSwitchPending(JSON.stringify({ since: DESDE, from: "https://a.example", to: "https://b.example" })), { since: DESDE, from: "https://a.example", to: "https://b.example" });
        assert.deepEqual(parseServerSwitchPending({ since: DESDE, to: "https://b.example" }), { since: DESDE, from: null, to: "https://b.example" });
        for (const v of [null, undefined, "", "no es json", "{}", JSON.stringify({ since: 0, to: "x" }), JSON.stringify({ since: -5, to: "x" }), JSON.stringify({ since: "abc", to: "x" }), JSON.stringify({ since: DESDE }), JSON.stringify({ since: DESDE, to: "  " }), 5, []]) {
            assert.equal(parseServerSwitchPending(v), null, String(v));
        }
    });

    it("la llave está en el almacén de Guardify, que el borrado conserva", async () => {
        const { shouldKeepKeyOnWipe } = await import("../../mobile/hooks/guardifyWipe");
        assert.equal(SERVER_SWITCH_PENDING_KEY, "guardify.server_switch_pending");
        assert.equal(shouldKeepKeyOnWipe(SERVER_SWITCH_PENDING_KEY), true);
    });
});

describe("#214 · el cliente de Guardify", () => {
    const g = leer("hooks/guardifyClient.ts");

    it("al detectar el cambio cuenta lo pendiente y, si hay, SIGUE con el servidor anterior sin borrar ni guardar la URL nueva", () => {
        const i = g.indexOf("async function applyServerUrlOnce()");
        const cuerpo = g.slice(i, g.indexOf("function publishIdentity()", i));
        assert.match(cuerpo, /const pending = await countPendingInQueues\(\)\.catch\(\(\) => 1\);/);
        assert.match(cuerpo, /const decision = decideServerSwitch\(\{ pending, since, now \}\);/);
        assert.match(cuerpo, /if \(decision\.action === 'wait'\) \{[\s\S]*?setPolicyServerUrl\(sameServerUrl\(before, build\) \? null : before\);[\s\S]*?return;/);
        // dentro de la espera no se llama a logout, ni a wipeAllLocalData, ni se guarda la URL nueva
        const espera = cuerpo.slice(cuerpo.indexOf("if (decision.action === 'wait')"), cuerpo.indexOf("console.warn(`[guardify] el servidor de la app cambió: se cierra"));
        for (const prohibido of ["logout()", "wipeAllLocalData()", "LAST_SERVER_URL_KEY, next"]) assert.equal(espera.includes(prohibido), false, prohibido);
    });

    it("la hora de inicio de la espera sobrevive a reinicios (se guarda una sola vez) y el plazo de 72 h corre aunque no haya conexión", () => {
        assert.match(g, /if \(!saved\) \{[\s\S]*?guardifyStorage\.set\(SERVER_SWITCH_PENDING_KEY, JSON\.stringify\(\{ since, from: before, to: next \}\)\)/);
        assert.match(g, /const since = saved\?\.since \?\? now;/);
        // el ciclo de segundo plano lo vuelve a evaluar ANTES de mirar la conexión (igual que el borrado remoto)
        const tick = g.slice(g.indexOf("const tick = async () =>"));
        assert.ok(tick.indexOf("serverSwitchWaiting && due('serverSwitch'") > 0);
        assert.ok(tick.indexOf("serverSwitchWaiting && due('serverSwitch'") < tick.indexOf("const online = await isDeviceOnline()"));
        assert.match(g, /const last = \{ status: 0, commands: 0, heartbeat: 0, update: 0, wipe: 0, serverSwitch: 0 \};/);
    });

    it("si se cambia de servidor (sincronizado o vencido el plazo) la espera termina: se quita lo guardado y se aplica la URL nueva", () => {
        assert.match(g, /serverSwitchWaiting = false;\s*await guardifyStorage\.remove\(SERVER_SWITCH_PENDING_KEY\)\.catch\(\(\) => undefined\);\s*setPolicyServerUrl\(sameServerUrl\(next, build\) \? null : next\);\s*await guardifyStorage\.set\(LAST_SERVER_URL_KEY, next\)/);
        assert.match(g, /decision\.cause === 'synced' \? 'todo sincronizado' : 'venció el plazo de 72 h'/);
    });

    it("las colas se cuentan con la misma función del borrado remoto (todas las del equipo, no solo las del usuario con sesión)", () => {
        assert.match(g, /async function countPendingInQueues\(\): Promise<number> \{[\s\S]*?const keys = await queueRaw\.getAllKeys\(\);[\s\S]*?countPendingActions\(entries\);/);
    });
});
