import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { beforeEach } from "node:test";
import { limpiarSesionesAntiguas, reiniciarLimpiezaDeSesiones } from "./limpiarSesionesAntiguas";

const AHORA = new Date("2026-12-23T12:00:00Z");
const dias = (n: number) => new Date(AHORA.getTime() + n * 86_400_000);

const cumple = (fila: any, where: any) =>
    Object.entries(where).every(([k, v]: [string, any]) => (v === null ? (fila[k] ?? null) === null : v.lt ? fila[k] < v.lt : v.in.has ? v.in.has(fila[k]) : v.in.includes(fila[k])));

function tabla(filas: any[]) {
    return {
        filas,
        findMany: async ({ where, take }: any) => filas.filter((f) => cumple(f, where)).slice(0, take),
        deleteMany: async ({ where }: any) => {
            const w = { ...where, id: { in: new Set(where.id.in) } };
            const antes = filas.length;
            for (let i = filas.length - 1; i >= 0; i--) if (cumple(filas[i], w)) filas.splice(i, 1);
            return { count: antes - filas.length };
        },
    };
}
const base = (tokens: any[] = [], logins: any[] = [], variables: Record<string, string> = {}) => ({
    refresh_token: tabla(tokens),
    c_login_marca_almuerzo: tabla(logins),
    n_mobile_variables: { findMany: async () => Object.entries(variables).map(([variable_name, variable_value]) => ({ variable_name, variable_value })) },
});
const vieja = (id: number) => ({ id, createdAt: dias(-91), expiresAt: dias(-84) });
const login = (id: number, extra: Record<string, unknown> = {}) => ({ id, fecha_hora: dias(-91), marca_id: null, ...extra });
const ids = (t: { filas: any[] }) => t.filas.map((f) => f.id);

beforeEach(() => reiniciarLimpiezaDeSesiones());

test("refresh_token: borra lo de más de 90 días y conserva el resto, también lo que aún no venció", async () => {
    const db = base([vieja(1), { id: 2, createdAt: dias(-89), expiresAt: dias(-82) }, { id: 3, createdAt: dias(-91), expiresAt: dias(1) }]);
    assert.deepEqual(await limpiarSesionesAntiguas(db, AHORA), { tokens: 1, logins: 0 });
    assert.deepEqual(ids(db.refresh_token), [2, 3]);
});

test("c_login_marca_almuerzo: conserva lo ligado a un turno o a un almuerzo y lo reciente", async () => {
    const db = base([], [login(1), login(2, { marca_id: 50 }), login(3, { hora_inicio_almuerzo: dias(-91) }), login(4, { hora_fin_almuerzo: dias(-91) }), login(5, { fecha_hora: dias(-89) })]);
    assert.deepEqual(await limpiarSesionesAntiguas(db, AHORA), { tokens: 0, logins: 1 });
    assert.deepEqual(ids(db.c_login_marca_almuerzo), [2, 3, 4, 5]);
});

test("como mucho una vez al día; con atraso continúa a los 5 minutos", async () => {
    const db = base(Array.from({ length: 20_500 }, (_, i) => vieja(i + 1)));
    assert.equal((await limpiarSesionesAntiguas(db, AHORA)).tokens, 20_000);
    assert.equal((await limpiarSesionesAntiguas(db, dias(0.001))).tokens, 0);
    assert.equal((await limpiarSesionesAntiguas(db, dias(0.01))).tokens, 500);
    db.refresh_token.filas.push(vieja(30_000));
    assert.equal((await limpiarSesionesAntiguas(db, dias(0.5))).tokens, 0);
    assert.equal((await limpiarSesionesAntiguas(db, dias(1.1))).tokens, 1);
});

test("un fallo en una tabla no impide limpiar la otra ni llega a la sesión", async () => {
    const db: any = base([], [login(1)]);
    db.refresh_token.findMany = async () => { throw new Error("sin base"); };
    assert.deepEqual(await limpiarSesionesAntiguas(db, AHORA), { tokens: 0, logins: 1 });
});

test("cada tabla usa los días de su variable", async () => {
    const db = base([vieja(1)], [login(1)], { limpieza_refresh_token_dias: "120", limpieza_login_marca_dias: "30" });
    assert.deepEqual(await limpiarSesionesAntiguas(db, AHORA), { tokens: 0, logins: 1 });
});

test("un valor que no sirve no borra nada de esa tabla", async () => {
    for (const valor of ["", "0", "6", "-90", "9.5", "noventa"]) {
        reiniciarLimpiezaDeSesiones();
        const db = base([vieja(1)], [login(1)], { limpieza_refresh_token_dias: valor });
        assert.deepEqual(await limpiarSesionesAntiguas(db, AHORA), { tokens: 0, logins: 1 }, valor);
    }
});

test("si no se puede leer la configuración no se borra nada", async () => {
    const db: any = base([vieja(1)], [login(1)]);
    db.n_mobile_variables.findMany = async () => { throw new Error("sin base"); };
    assert.deepEqual(await limpiarSesionesAntiguas(db, AHORA), { tokens: 0, logins: 0 });
});

test("la consulta SQL crea las variables que lee el código", () => {
    const sql = fs.readFileSync(path.join(__dirname, "../docs/sql/variables-limpieza-sesiones.sql"), "utf8");
    for (const nombre of ["limpieza_refresh_token_dias", "limpieza_login_marca_dias"]) assert.ok(sql.includes(`'${nombre}'`), nombre);
});

test("el inicio y la renovación de sesión la disparan sin esperarla", () => {
    for (const r of ["login", "refresh-token"]) {
        const ruta = fs.readFileSync(path.join(__dirname, "../app/api/dynamic-prisma/auth", r, "route.ts"), "utf8");
        assert.match(ruta, /void limpiarSesionesAntiguas\(prisma\);/, r);
    }
});
