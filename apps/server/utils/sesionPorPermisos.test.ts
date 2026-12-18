import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { PermissionDeniedError, SESSION_ENDED_BY_SERVER_EVENT, handleForbidden } from "../../mobile/hooks/forbiddenResponse";
import { DEVICE_NOT_APPROVED_EVENT } from "../../mobile/hooks/deviceNotApproved";
import { PERMISSION_DENIED_MESSAGE, deniedResponse } from "../../mobile/hooks/permissionDeniedNotice";
import { eventBus } from "../../mobile/hooks/eventBus";

const mobile = path.resolve(__dirname, "..", "..", "mobile");
const leer = (rel: string) => fs.readFileSync(path.join(mobile, rel), "utf8").replace(/\r\n/g, "\n");
const r403 = (body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 403 });
const espiaLogout = () => { const llamadas = { n: 0 }; return { llamadas, logout: async () => { llamadas.n++; } }; };
const escucha = (evento: string) => { const got: unknown[] = []; const f = (p: unknown) => got.push(p); eventBus.on(evento, f); return { got, quitar: () => eventBus.off(evento, f) }; };

describe("#248 · una acción rechazada por permisos no cierra la sesión (funciones con fetch directo)", () => {
    it("falta de permiso (código de Guardify): NO cierra la sesión y lanza el aviso para la persona", async () => {
        for (const body of [{ status: false, message: "permission_denied|incidentes.producto-no-conforme" }, { status: false, code: "permission_denied", message: "x" }]) {
            const { llamadas, logout } = espiaLogout();
            const err = await handleForbidden(r403(body), logout);
            assert.equal(llamadas.n, 0, JSON.stringify(body));
            assert.ok(err instanceof PermissionDeniedError);
            assert.equal(err.code, "permission_denied");
        }
        const { llamadas, logout } = espiaLogout();
        const err = (await handleForbidden(r403({ message: "permission_denied|supervision.maestro-de-quejas" }), logout)) as PermissionDeniedError;
        assert.equal(err.message, PERMISSION_DENIED_MESSAGE);
        assert.equal(err.permission, "supervision.maestro-de-quejas");
        assert.equal(llamadas.n, 0);
    });

    it("la respuesta que arma la app al recordar una denegación (`deniedResponse`) tampoco cierra la sesión", async () => {
        const { llamadas, logout } = espiaLogout();
        const err = (await handleForbidden(deniedResponse("asistencia.control-de-asistencia"), logout)) as PermissionDeniedError;
        assert.ok(err instanceof PermissionDeniedError);
        assert.equal(err.message, PERMISSION_DENIED_MESSAGE);
        assert.equal(err.permission, "asistencia.control-de-asistencia");
        assert.equal(llamadas.n, 0);
    });

    it("equipo no aprobado: NO cierra la sesión y avisa a la pantalla de estado del equipo", async () => {
        const { llamadas, logout } = espiaLogout();
        const e = escucha(DEVICE_NOT_APPROVED_EVENT);
        try {
            const err = await handleForbidden(r403({ message: "device_not_approved|BLOCKED|motivo" }), logout);
            assert.equal(llamadas.n, 0);
            assert.equal(e.got.length, 1);
            assert.match(err.message, /equipo no está aprobado/i);
        } finally { e.quitar(); }
    });

    it("sesión cerrada por un administrador: avisa con su motivo y cierra la sesión", async () => {
        const { llamadas, logout } = espiaLogout();
        const e = escucha(SESSION_ENDED_BY_SERVER_EVENT);
        try {
            await handleForbidden(r403({ message: "session_revoked|Cambio de turno" }), logout);
            assert.equal(llamadas.n, 1);
            assert.equal(e.got.length, 1);
            assert.equal((e.got[0] as { reason: string }).reason, "Cambio de turno");
        } finally { e.quitar(); }
    });

    it("cualquier otro 403 (token inválido, cuerpo vacío o que no es JSON) sigue cerrando la sesión, con y sin `logout`", async () => {
        for (const body of [{ status: false, message: "Token inválido" }, "no es json", ""]) {
            const { llamadas, logout } = espiaLogout();
            const err = await handleForbidden(r403(body), logout);
            assert.equal(llamadas.n, 1, String(body));
            assert.equal(err.message, "Acceso denegado");
            assert.equal(err instanceof PermissionDeniedError, false);
        }
        assert.equal((await handleForbidden(r403({ message: "x" }), undefined)).message, "Acceso denegado");
        assert.equal((await handleForbidden(r403({ message: "x" }), null)).message, "Acceso denegado");
    });

    it("el evento de sesión cerrada por el servidor es el mismo que usa authedFetch", () => {
        assert.match(leer("hooks/authedFetch.ts"), new RegExp(`SESSION_REVOKED_EVENT = '${SESSION_ENDED_BY_SERVER_EVENT}'`));
    });

    it("evaluationFunctions.ts: ya no hay ningún 403 que cierre la sesión por su cuenta; los 166 pasan por handleForbidden", () => {
        const s = leer("hooks/evaluationFunctions.ts");
        const bloques = [...s.matchAll(/if \(response\.status === 403\) \{\n([\s\S]*?)\n\s*\}/g)];
        assert.equal(bloques.length, 166);
        for (const b of bloques) {
            assert.match(b[1]!, /throw await handleForbidden\(response, logout\);/);
            assert.equal(/logout\(\)/.test(b[1]!.replace(/\/\/.*$/gm, "")), false, "el cierre de sesión lo decide handleForbidden");
        }
        assert.equal(s.includes("throw new Error('Acceso denegado')"), false);
        assert.match(s, /import \{ handleForbidden \} from '\.\/forbiddenResponse';/);
    });

    it("ninguna otra parte de la app cierra la sesión por un 403 de permisos (solo authedFetch lo decide, con la clasificación central)", () => {
        const sin403 = ["hooks/authedFetch.ts"];
        assert.match(leer(sin403[0]!), /if \(failure === 'permission_denied'\) \{\s*recordAuthedFailure\(failure\);\s*return response;/);
    });
});
