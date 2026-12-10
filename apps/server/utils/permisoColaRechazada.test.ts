import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { headersFromStamp, isStampId, newStampId, stampAtOf, stampFromHeaders, stampIdOf, stampQueueJson } from "../../mobile/hooks/evidenceQueue";
import { isPermissionDeniedMessage, isPermissionDeniedPayload } from "../../mobile/hooks/permissionDenied";
import { eventBus } from "../../mobile/hooks/eventBus";
import { PERMISSION_DENIED_EVENT, PERMISSION_DENIED_MESSAGE, denialKey, friendlyPermissionResponse, notifyIfPermissionDenied, permissionFromBody, recentDenial, resetPermissionDenials } from "../../mobile/hooks/permissionDeniedNotice";
import {
    DENIED_STAMP_MAX_AGE_MS,
    MAX_DENIED_STAMPS,
    addDeniedStamp,
    markNotified,
    parseDeniedStamps,
    queueRejectedMessage,
    splitRejected,
    toNotify,
} from "../../mobile/hooks/permissionRejectedQueue";

const mobile = path.resolve(__dirname, "..", "..", "mobile");
const leer = (rel: string) => fs.readFileSync(path.join(mobile, rel), "utf8").replace(/\r\n/g, "\n");

const ID_A = "11111111-aaaa-4aaa-8aaa-111111111111";
const ID_B = "22222222-bbbb-4bbb-8bbb-222222222222";
const ID_C = "33333333-cccc-4ccc-8ccc-333333333333";
/** Acción con sello: hora `at` e identificador `id` (los de un mismo guardado comparten la hora, no el id). */
const accion = (n: number, at: string | null, id: string | null = null) => ({ type: "create", id: n, requestData: { nombre: `n${n}`, ...(at ? { __evidencia: { at, lat: "9.9", lng: "-84.0", ...(id ? { id } : {}) } } : {}) } });
const T0 = 1_800_000_000_000;

describe("#211: lo guardado sin conexión que el servidor rechaza por falta de permiso sale de la cola", () => {
    it("lee el identificador del sello; sin sello o sin id no hay identificador", () => {
        assert.equal(stampIdOf(accion(1, "1700000000123", ID_A)), ID_A);
        assert.equal(stampIdOf(accion(1, "1700000000123")), null, "sello de una versión anterior: sin id");
        assert.equal(stampIdOf(accion(1, null)), null);
        assert.equal(stampIdOf({ type: "x" }), null);
        assert.equal(stampIdOf(null), null);
        assert.equal(stampIdOf({ requestData: { __evidencia: { at: "1", id: "<script>" } } }), null, "un id con formato raro no vale");
        assert.equal(stampAtOf(accion(1, "1700000000123", ID_A)), "1700000000123", "la hora se sigue leyendo");
    });

    it("anota el id denegado, sin duplicar y descartando lo viejo", () => {
        const a = addDeniedStamp(null, ID_A, "incidentes.incidentes", T0);
        assert.deepEqual(parseDeniedStamps(a)[ID_A], { permission: "incidentes.incidentes", at: T0 });
        const b = addDeniedStamp(a, ID_A, null, T0 + 5);
        assert.equal(parseDeniedStamps(b)[ID_A]!.permission, "incidentes.incidentes", "no pierde el permiso conocido");
        assert.equal(parseDeniedStamps(b)[ID_A]!.at, T0, "conserva el momento de la primera denegación");
        const c = addDeniedStamp(b, ID_B, "x.y", T0 + DENIED_STAMP_MAX_AGE_MS + 1);
        assert.deepEqual(Object.keys(parseDeniedStamps(c)), [ID_B], "lo de hace más de 14 días se descarta");
        assert.deepEqual(parseDeniedStamps(addDeniedStamp(null, "no es un id!", "p", T0)), {});
        assert.deepEqual(parseDeniedStamps(addDeniedStamp(null, "1700000000123", "p", T0)), {}, "una hora ya no sirve como identificador");
    });

    it("limita cuántas denegaciones recuerda", () => {
        let raw: string | null = null;
        for (let i = 1; i <= MAX_DENIED_STAMPS + 20; i++) raw = addDeniedStamp(raw, `id-denegado-${String(i).padStart(4, "0")}`, "p", T0 + i);
        assert.equal(Object.keys(parseDeniedStamps(raw)).length, MAX_DENIED_STAMPS);
    });

    it("lee sin romperse un almacenamiento dañado", () => {
        assert.deepEqual(parseDeniedStamps("{no es json"), {});
        assert.deepEqual(parseDeniedStamps("[1,2]"), {});
        assert.deepEqual(parseDeniedStamps(`{"${ID_A}":{"at":"x"},"${ID_B}":{"at":9},"1700000000":{"at":5}}`), { [ID_B]: { permission: null, at: 9 } });
    });

    it("quita solo las acciones denegadas; las demás, las sin sello y el orden quedan igual", () => {
        const denied = parseDeniedStamps(addDeniedStamp(null, ID_B, "bitacora.registro-de-personas", T0));
        const cola = [accion(1, "100", ID_A), accion(2, "200", ID_B), accion(3, null), accion(4, "300", ID_C)];
        const r = splitRejected(JSON.stringify(cola), denied);
        assert.deepEqual(r.rejected, [{ stampId: ID_B, permission: "bitacora.registro-de-personas" }]);
        assert.deepEqual(JSON.parse(r.json!).map((a: { id: number }) => a.id), [1, 3, 4]);
    });

    it("dos acciones con la MISMA hora: solo se quita la denegada, no la válida (el bug de #211)", () => {
        const misma = "1700000000555";
        const cola = [accion(1, misma, ID_A), accion(2, misma, ID_B)];
        const denied = parseDeniedStamps(addDeniedStamp(null, ID_B, "incidentes.incidentes", T0));
        const r = splitRejected(JSON.stringify(cola), denied);
        assert.deepEqual(r.rejected.map((x) => x.stampId), [ID_B]);
        assert.deepEqual(JSON.parse(r.json!).map((a: { id: number }) => a.id), [1], "la acción válida con la misma hora se conserva");
    });

    it("las acciones sin identificador (anteriores a esta versión) no se quitan aunque comparten hora con una denegada", () => {
        const misma = "1700000000555";
        const cola = [accion(1, misma), accion(2, misma, ID_B)];
        const denied = parseDeniedStamps(addDeniedStamp(null, ID_B, null, T0));
        const r = splitRejected(JSON.stringify(cola), denied);
        assert.deepEqual(JSON.parse(r.json!).map((a: { id: number }) => a.id), [1]);
    });

    it("si no hay nada que quitar devuelve la misma cola; si queda vacía, null", () => {
        const denied = parseDeniedStamps(addDeniedStamp(null, ID_B, null, T0));
        const sinCambio = JSON.stringify([accion(1, "100", ID_A)]);
        assert.equal(splitRejected(sinCambio, denied).json, sinCambio);
        assert.equal(splitRejected(null, denied).json, null);
        assert.equal(splitRejected("{roto", denied).json, "{roto");
        assert.equal(splitRejected(JSON.stringify([accion(2, "200", ID_B)]), denied).json, null);
        assert.deepEqual(splitRejected(sinCambio, {}).rejected, []);
    });

    it("avisa una sola vez por denegación, aunque la acción reaparezca", () => {
        const denied = parseDeniedStamps(addDeniedStamp(addDeniedStamp(null, ID_B, "a.b", T0), ID_C, "c.d", T0));
        const rejected = [
            { stampId: ID_B, permission: "a.b" },
            { stampId: ID_C, permission: "c.d" },
        ];
        const first = toNotify(rejected, denied)!;
        assert.equal(first.payload.count, 2);
        assert.deepEqual(first.payload.permissions.sort(), ["a.b", "c.d"]);
        const after = parseDeniedStamps(markNotified(denied, first.stamps));
        assert.equal(toNotify(rejected, after), null, "ya se avisó");
        assert.equal(toNotify([{ stampId: "desconocido-123", permission: null }], after), null, "un id desconocido no avisa");
    });

    it("el mensaje para la persona es claro y no técnico", () => {
        assert.match(queueRejectedMessage(1), /^Una acción que guardaste sin conexión no se pudo enviar porque no tienes permiso/);
        assert.match(queueRejectedMessage(3), /^3 acciones que guardaste sin conexión/);
        assert.equal(/permission_denied|403|cola/i.test(queueRejectedMessage(2)), false);
    });
});

describe("#211: cada acción encolada recibe su propio identificador", () => {
    const fresh = async () => ({ at: "1700000000555", lat: "9.9", lng: "-84.0" });
    let n = 0;
    const idsPrueba = () => `id-de-prueba-${String(++n).padStart(4, "0")}`;
    const parse = (s: string) => JSON.parse(s) as { requestData: { __evidencia?: { at: string; id?: string } } }[];

    it("las acciones de un mismo guardado comparten hora pero no identificador", async () => {
        const out = parse(await stampQueueJson(JSON.stringify([accion(1, null), accion(2, null)]), async () => null, fresh, idsPrueba));
        const [a, b] = out.map((x) => x.requestData.__evidencia!);
        assert.equal(a!.at, b!.at);
        assert.notEqual(a!.id, b!.id);
        assert.ok(isStampId(a!.id) && isStampId(b!.id));
    });

    it("dos acciones idénticas conservan cada una SU identificador al volver a guardarse la cola", async () => {
        const dup = [accion(1, null), accion(1, null)];
        const guardado = await stampQueueJson(JSON.stringify(dup), async () => null, fresh, idsPrueba);
        const ids = parse(guardado).map((x) => x.requestData.__evidencia!.id);
        assert.notEqual(ids[0], ids[1]);
        // Se vuelve a guardar la cola quitando el sello de la copia en memoria (como hacen las pantallas) y agregando una acción nueva.
        const sinSello = JSON.stringify([...dup, accion(2, null)]);
        const otra = parse(await stampQueueJson(sinSello, async () => guardado, fresh, idsPrueba));
        assert.deepEqual(otra.slice(0, 2).map((x) => x.requestData.__evidencia!.id), ids);
        assert.ok(otra[2]!.requestData.__evidencia!.id && !ids.includes(otra[2]!.requestData.__evidencia!.id));
    });

    it("el id viaja en la cabecera X-Evidence-Id y vuelve a leerse de ella; el generador de reserva produce UUID válidos y distintos", () => {
        const h = headersFromStamp({ at: "10", id: ID_A })!;
        assert.equal(h["X-Evidence-Id"], ID_A);
        assert.equal(stampFromHeaders(h)?.id, ID_A);
        assert.equal(headersFromStamp({ at: "10", id: "<mal>" })!["X-Evidence-Id"], undefined);
        const u = newStampId();
        assert.match(u, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        assert.notEqual(u, newStampId());
    });
});

describe("#211: solo el mensaje permission_denied|… autoriza a quitar una acción de la cola", () => {
    it("distingue el mensaje exacto del simple código", () => {
        assert.equal(isPermissionDeniedMessage({ message: "permission_denied|incidentes.incidentes" }), true);
        assert.equal(isPermissionDeniedMessage({ code: "permission_denied", message: "otra cosa" }), false);
        assert.equal(isPermissionDeniedMessage({ code: "permission_denied" }), false);
        assert.equal(isPermissionDeniedMessage({ message: "Token inválido" }), false);
        assert.equal(isPermissionDeniedMessage(null), false);
        assert.equal(isPermissionDeniedPayload({ code: "permission_denied" }), true, "el aviso a la persona sigue funcionando con solo el código");
    });

    it("el fetch global anota el id solo cuando el mensaje lo permite", () => {
        const f = leer("hooks/installEvidenceFetch.ts");
        assert.match(f, /if \(denial\.removable\) void rememberDeniedQueueAction\(queueActionId, denial\.permission\);/);
        const n = leer("hooks/permissionDeniedNotice.ts");
        assert.match(n, /const removable = isPermissionDeniedMessage\(body\);/);
    });
});

describe("#211: un solo aviso por una acción rechazada que venía de la cola", () => {
    const respuesta = (body: object) => new Response(JSON.stringify(body), { status: 403, headers: { "content-type": "application/json" } });
    const req = (fromQueue?: boolean) => ({ method: "POST", url: "https://api.test/api/incidents", body: "{}", ...(fromQueue === undefined ? {} : { fromQueue }) });
    const avisos = async (body: object, fromQueue?: boolean): Promise<number> => {
        resetPermissionDenials();
        let n = 0;
        const on = () => { n++; };
        eventBus.on(PERMISSION_DENIED_EVENT, on);
        try {
            await notifyIfPermissionDenied(respuesta(body), req(fromQueue));
        } finally {
            eventBus.off(PERMISSION_DENIED_EVENT, on);
        }
        return n;
    };

    it("de la cola y con el mensaje permission_denied|…: no avisa aquí (avisa la limpieza de la cola)", async () => {
        assert.equal(await avisos({ message: "permission_denied|incidentes.incidentes" }, true), 0);
    });
    it("una escritura normal (no viene de la cola) sí avisa", async () => {
        assert.equal(await avisos({ message: "permission_denied|incidentes.incidentes" }, false), 1);
        assert.equal(await avisos({ message: "permission_denied|incidentes.incidentes" }), 1);
    });
    it("de la cola pero con 403 que no se puede quitar de la cola (solo el código): sí avisa, porque nadie más lo hará", async () => {
        assert.equal(await avisos({ code: "permission_denied", message: "otro texto" }, true), 1);
    });
    it("sigue recordando la acción y devolviendo si se puede quitar", async () => {
        resetPermissionDenials();
        const r = await notifyIfPermissionDenied(respuesta({ message: "permission_denied|a.b" }), req(true));
        assert.deepEqual(r, { permission: "a.b", removable: true });
        assert.ok(recentDenial(denialKey("POST", "https://api.test/api/incidents", "{}")), "la misma petición no se reenvía durante un rato");
    });
    it("el fetch global le dice a notifyIfPermissionDenied si la acción viene de la cola", () => {
        const f = leer("hooks/installEvidenceFetch.ts");
        assert.match(f, /fromQueue: isStampId\(queueActionId\)/);
    });
});

describe("#211: las pantallas muestran «No tienes permiso» y no el mensaje técnico", () => {
    it("reescribe el mensaje, conserva el código y pone el permiso aparte", async () => {
        const original = new Response(JSON.stringify({ status: false, expired: false, message: "permission_denied|incidentes.incidentes" }), { status: 403, headers: { "content-type": "application/json" } });
        const r = await friendlyPermissionResponse(original, "incidentes.incidentes");
        assert.equal(r.status, 403);
        const body = await r.json();
        assert.equal(body.message, PERMISSION_DENIED_MESSAGE);
        assert.equal(body.code, "permission_denied");
        assert.equal(body.permission, "incidentes.incidentes");
        assert.equal(body.status, false);
        assert.equal(isPermissionDeniedPayload(body), true, "la app lo sigue reconociendo como falta de permiso (no cierra la sesión)");
        assert.equal(permissionFromBody(body), "incidentes.incidentes");
    });

    it("otro 403 (sesión) y las respuestas que no son JSON no se tocan", async () => {
        const sesion = new Response(JSON.stringify({ message: "Token inválido" }), { status: 403 });
        assert.equal(await friendlyPermissionResponse(sesion, null), sesion);
        const texto = new Response("no json", { status: 403 });
        assert.equal(await friendlyPermissionResponse(texto, null), texto);
    });

    it("el fetch global entrega la respuesta con el texto amable y anota el identificador de la acción denegada", () => {
        const f = leer("hooks/installEvidenceFetch.ts");
        assert.match(f, /const denial = await notifyIfPermissionDenied\(response,/);
        assert.match(f, /rememberDeniedQueueAction\(queueActionId, denial\.permission\)/);
        assert.match(f, /return friendlyPermissionResponse\(response, denial\.permission\);/);
    });
});

describe("#211: en la app, la limpieza ocurre al empezar la sincronización y se avisa", () => {
    it("antes de recorrer las colas, no durante (cada ciclo reescribe su cola completa)", () => {
        const app = leer("App.tsx");
        assert.match(app, /await runQueueRetention\(\);[\s\S]{0,300}await purgePermissionRejectedActions\(\);/);
        assert.match(app, /Alert\.alert\('Sin permiso', queueRejectedMessage\(payload\?\.count \?\? 1\)\)/);
        assert.match(app, /eventBus\.on\(QUEUE_PERMISSION_REJECTED_EVENT, onQueueRejected\);/);
        assert.match(app, /eventBus\.off\(QUEUE_PERMISSION_REJECTED_EVENT, onQueueRejected\);/);
    });

    it("la limpieza recorre solo las colas `*_actions` bajo el mismo bloqueo que las demás escrituras", () => {
        const i = leer("hooks/installQueueOwnership.ts");
        assert.match(i, /\.filter\(isQueueKey\)/);
        assert.match(i, /await layer\.mutateQueue\(key, \(current\) => \{\s*const r = splitRejected\(current, denied\);/);
    });
});
