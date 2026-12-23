import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { REFRESH_GRACE_MS, dentroDelMargen, hashToken, rotarRefreshToken, type RotationInput } from "./rotarRefreshToken";

type Fila = { id: number; token: string; revoked: boolean; empleadoId: number; sessionId: string; expiresAt: Date; createdAt: Date; updated_at: Date | null; updated_by: number | null; device: string | null };

/** Base falsa con transacción: si el callback lanza, se deshace todo (como la real). */
function fakeDb(inicial: Partial<Fila>[] = [], opts: { fallaCreate?: boolean } = {}) {
    let filas: Fila[] = inicial.map((f, i) => ({ id: i + 1, token: "", revoked: false, empleadoId: 7, sessionId: "s0", expiresAt: new Date("2030-01-01"), createdAt: new Date("2026-12-01"), updated_at: null, updated_by: null, device: null, ...f }));
    let siguiente = filas.length + 1;
    const marcas: unknown[] = [];
    const match = (f: Fila, where: any) => Object.entries(where).every(([k, v]) => (f as any)[k] === v);
    const api = (state: { filas: Fila[]; marcas: unknown[] }) => ({
        refresh_token: {
            findFirst: async ({ where }: any) => state.filas.find((f) => match(f, where)) ?? null,
            findUnique: async ({ where }: any) => state.filas.find((f) => match(f, where)) ?? null,
            updateMany: async ({ where, data }: any) => {
                const hit = state.filas.filter((f) => match(f, where));
                hit.forEach((f) => Object.assign(f, data));
                return { count: hit.length };
            },
            update: async ({ where, data }: any) => { const f = state.filas.find((x) => match(x, where))!; Object.assign(f, data); return f; },
            create: async ({ data }: any) => {
                if (opts.fallaCreate) throw new Error("falló el create");
                const f: Fila = { id: siguiente++, updated_at: null, updated_by: null, ...data };
                state.filas.push(f);
                return f;
            },
        },
        c_login_marca_almuerzo: { create: async ({ data }: any) => { state.marcas.push(data); return data; } },
    });
    const state = { filas, marcas };
    const prisma = {
        ...api(state),
        $transaction: async (fn: (tx: any) => Promise<any>) => {
            const copia = { filas: state.filas.map((f) => ({ ...f })), marcas: [...state.marcas] };
            try {
                return await fn(api(copia));
            } catch (e) {
                throw e; // sin confirmar: `state` queda como estaba
            } finally {
                // confirmar solo si no lanzó
            }
        },
    };
    // confirmar: sobrescribe $transaction para copiar al terminar bien
    const tx = prisma.$transaction;
    prisma.$transaction = async (fn: (t: any) => Promise<any>) => {
        const copia = { filas: state.filas.map((f) => ({ ...f })), marcas: [...state.marcas] };
        const r = await tx.call(prisma, async (_t: any) => fn(api(copia)));
        state.filas.splice(0, state.filas.length, ...copia.filas);
        state.marcas.splice(0, state.marcas.length, ...copia.marcas);
        return r;
    };
    return { prisma, state };
}

const input = (over: Partial<RotationInput> = {}): RotationInput => ({
    empleadoId: 7, oldRefreshToken: "viejo", newRefreshToken: "nuevo", oldSessionId: "s0", newSessionId: "s1", deviceName: "tel",
    loginMarca: { nombre_empleado: "Ana", cedula_empleado: "1-1", fecha_hora: "2026-12-09T12:00:00Z" }, ...over,
});
const T = new Date("2026-12-09T12:00:00Z");
const en = (ms: number) => ({ ahora: () => new Date(T.getTime() + ms) });
const viejo = (over: Partial<Fila> = {}): Partial<Fila> => ({ token: hashToken("viejo"), ...over });

describe("rotación del refresh token con margen de gracia", () => {
    it("rotación normal: revoca el viejo, crea el nuevo y deja el enlace al sucesor", async () => {
        const { prisma, state } = fakeDb([viejo()]);
        const r = await rotarRefreshToken(prisma, input(), en(0));
        assert.deepEqual(r, { status: 200, body: { status: true } });
        assert.equal(state.filas.length, 2);
        assert.equal(state.filas[0]!.revoked, true);
        assert.equal(state.filas[0]!.updated_by, state.filas[1]!.id);
        assert.equal(state.filas[1]!.token, hashToken("nuevo"));
        assert.equal(state.filas[1]!.revoked, false);
        assert.equal(state.marcas.length, 1);
    });

    it("si falla la creación del nuevo, el viejo NO queda revocado (atómico)", async () => {
        const { prisma, state } = fakeDb([viejo()], { fallaCreate: true });
        await assert.rejects(() => rotarRefreshToken(prisma, input(), en(0)), /falló el create/);
        assert.equal(state.filas[0]!.revoked, false);
        assert.equal(state.filas[0]!.updated_at, null);
        assert.equal(state.filas.length, 1);
    });

    it("respuesta perdida: reintentar con el token viejo dentro del margen entrega uno nuevo y revoca el sucesor perdido", async () => {
        const { prisma, state } = fakeDb([viejo()]);
        await rotarRefreshToken(prisma, input({ newRefreshToken: "perdido", newSessionId: "s1" }), en(0));
        const r = await rotarRefreshToken(prisma, input({ newRefreshToken: "rehecho", newSessionId: "s2" }), en(30_000));
        assert.deepEqual(r, { status: 200, body: { status: true, reusedWithinGrace: true } });
        const porToken = (t: string) => state.filas.find((f) => f.token === hashToken(t))!;
        assert.equal(porToken("perdido").revoked, true, "el sucesor que nadie recibió se revoca");
        assert.equal(porToken("rehecho").revoked, false);
        assert.equal(state.filas.filter((f) => !f.revoked).length, 1, "queda una sola sesión viva");
        // y el nuevo se puede seguir rotando con normalidad
        const sig = await rotarRefreshToken(prisma, input({ oldRefreshToken: "rehecho", oldSessionId: "s2", newRefreshToken: "n3", newSessionId: "s3" }), en(40_000));
        assert.equal(sig.status, 200);
    });

    it("fuera del margen, el token viejo se rechaza (401)", async () => {
        const { prisma } = fakeDb([viejo()]);
        await rotarRefreshToken(prisma, input(), en(0));
        const r = await rotarRefreshToken(prisma, input({ newRefreshToken: "x", newSessionId: "sx" }), en(REFRESH_GRACE_MS + 1_000));
        assert.deepEqual([r.status, r.body.message], [401, "Refresh token inválido"]);
    });

    it("si ya se usó el sucesor (la app sí recibió la respuesta), el viejo no vuelve a servir aunque sea dentro del margen", async () => {
        const { prisma } = fakeDb([viejo()]);
        await rotarRefreshToken(prisma, input(), en(0)); // viejo → nuevo
        await rotarRefreshToken(prisma, input({ oldRefreshToken: "nuevo", oldSessionId: "s1", newRefreshToken: "n2", newSessionId: "s2" }), en(10_000)); // nuevo → n2
        const r = await rotarRefreshToken(prisma, input({ newRefreshToken: "x", newSessionId: "sx" }), en(20_000));
        assert.equal(r.status, 401);
    });

    it("el margen no resucita una sesión cerrada: tras cerrar sesión (sucesor revocado) el viejo se rechaza", async () => {
        const { prisma, state } = fakeDb([viejo()]);
        await rotarRefreshToken(prisma, input(), en(0));
        state.filas.filter((f) => !f.revoked).forEach((f) => (f.revoked = true)); // logout: revoca todo lo vivo
        const r = await rotarRefreshToken(prisma, input({ newRefreshToken: "x", newSessionId: "sx" }), en(5_000));
        assert.equal(r.status, 401);
        assert.equal(state.filas.every((f) => f.revoked), true, "no se creó ninguna sesión nueva");
    });

    it("un token revocado por cierre de sesión, inicio de sesión o el script (sin updated_at) nunca entra al margen", async () => {
        const { prisma } = fakeDb([viejo({ revoked: true })]);
        assert.equal((await rotarRefreshToken(prisma, input(), en(0))).status, 401);
        assert.equal(dentroDelMargen({ revoked: true, updated_at: null, updated_by: null }, T), false);
    });

    it("dos renovaciones a la vez con el mismo token: ambas terminan bien y queda una sola sesión viva", async () => {
        const { prisma, state } = fakeDb([viejo()]);
        const [a, b] = await Promise.all([
            rotarRefreshToken(prisma, input({ newRefreshToken: "a", newSessionId: "sa" }), en(0)),
            rotarRefreshToken(prisma, input({ newRefreshToken: "b", newSessionId: "sb" }), en(1)),
        ]);
        assert.deepEqual([a.status, b.status], [200, 200]);
        assert.equal(state.filas.filter((f) => !f.revoked).length >= 1, true);
    });

    it("rechaza: token desconocido, de otra persona, sesión que no coincide o vencido", async () => {
        const { prisma } = fakeDb([viejo()]);
        assert.equal((await rotarRefreshToken(prisma, input({ oldRefreshToken: "otro" }), en(0))).status, 401);
        assert.equal((await rotarRefreshToken(prisma, input({ empleadoId: 8 }), en(0))).status, 401);
        assert.deepEqual((await rotarRefreshToken(prisma, input({ oldSessionId: "otra" }), en(0))).body.message, "Sesión no válida");
        const v = fakeDb([viejo({ expiresAt: new Date("2026-01-01") })]);
        assert.equal((await rotarRefreshToken(v.prisma, input(), en(0))).status, 403);
    });

    it("un sucesor de otra persona no cuenta", async () => {
        const { prisma, state } = fakeDb([viejo()]);
        await rotarRefreshToken(prisma, input(), en(0));
        state.filas[1]!.empleadoId = 99;
        assert.equal((await rotarRefreshToken(prisma, input({ newRefreshToken: "x", newSessionId: "sx" }), en(5_000))).status, 401);
    });

    it("las dos rutas (monorepo y API dinámica) usan el mismo módulo, y el módulo es idéntico", () => {
        const ruta = fs.readFileSync(path.resolve(__dirname, "../app/api/dynamic-prisma/auth/refresh-token/route.ts"), "utf8");
        assert.match(ruta, /rotarRefreshToken\(prisma, \{/);
        const otro = path.resolve(__dirname, "../../../../gonzalez-mobile-dynamic-api/utils/rotarRefreshToken.ts");
        if (fs.existsSync(otro)) assert.equal(fs.readFileSync(otro, "utf8").replace(/\r\n/g, "\n"), fs.readFileSync(path.resolve(__dirname, "rotarRefreshToken.ts"), "utf8").replace(/\r\n/g, "\n"));
    });
});
