import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { verifyGuardifyApiKey } from "../guardifyReports/auth";
import { bindingOf, verifyActorHeaders } from "./actor";
import { construirFrecuencia, parseFilaActividad, planificarCargaActividades } from "./actividades";

// Prueba guiada de la carga masiva de actividades (#213): los archivos de ejemplo y el script que los manda (docs/guardify/prueba-carga-actividades.md).
const server = path.resolve(__dirname, "..", "..");
const raiz = path.resolve(server, "..", "..");
const ejemplos = path.join(raiz, "docs", "guardify", "ejemplos");
const leer = (f: string) => fs.readFileSync(path.join(ejemplos, f), "utf8");
const CODIGOS = { puestoA: "PA", puestoB: "PB" };

async function script() {
    return (await import(pathToFileURL(path.join(server, "scripts", "probarCargaActividades.mjs")).href)) as {
        leerFilas: (t: string, c?: { puestoA?: string; puestoB?: string }) => any[];
        construirPeticion: (a: any) => { url: string; headers: Record<string, string>; cuerpo: string };
        resumirRespuesta: (s: number, b: any) => string;
        main: (argv: string[], env?: Record<string, string>) => Promise<number>;
        repetirHastaCompletar: (enviar: () => Promise<any>, log?: (m: string) => void, maximo?: number) => Promise<number>;
    };
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
/** Prisma falso: dos puestos (PA y PB) y, si se pide, actividades que ya existen en ellos. */
const entorno = (existentes: { puesto: number; nombre: string }[] = []) => ({
    call: async () => existentes.map((e) => ({ puesto_id: e.puesto, e_actividades: { nombre_actividad: e.nombre } })),
    prisma: {
    e_estructura_puesto: { findMany: async (a: any) => [{ id: 1, codigo: "PA" }, { id: 2, codigo: "PB" }].filter((p) => a.where.codigo.in.includes(p.codigo)) },
    },
});

describe("#213 · archivo de ejemplo de la prueba guiada", () => {
    it("trae las 7 filas válidas y cada una se lee bien", async () => {
        const { leerFilas } = await script();
        const filas = leerFilas(leer("actividades-puesto-ejemplo.json"), CODIGOS);
        assert.equal(filas.length, 7);
        for (const [i, f] of filas.entries()) assert.equal(parseFilaActividad(f).ok, true, `fila ${i + 1}`);
    });

    it("validar: 6 filas se crearían en 5 actividades; la repetida en el archivo se omite (mismo puesto y mismo nombre, aunque cambien tildes o mayúsculas)", async () => {
        const { leerFilas } = await script();
        const plan = await planificarCargaActividades(entorno(), leerFilas(leer("actividades-puesto-ejemplo.json"), CODIGOS));
        assert.equal(plan.kind, "ok");
        if (plan.kind !== "ok") return;
        assert.deepEqual(plan.filas.map((f) => f.estado), ["creada", "creada", "creada", "creada", "creada", "creada", "omitida"]);
        assert.match(plan.filas[6]!.motivo!, /^Repetida en el archivo: ya se incluyó «REVISIÓN DE EXTINTORES» para el puesto PA\.$/);
        assert.equal(plan.actividades.length, 5);
        const banos = plan.actividades.find((a) => norm(a.nombre) === "ronda de limpieza de banos")!;
        assert.deepEqual(banos.puestoIds, [1, 2], "una actividad en dos puestos: se crea UNA con los dos puestos");
        assert.equal(plan.actividades.reduce((n, a) => n + a.puestoIds.length, 0), 6);
    });

    it("cada frecuencia del ejemplo se convierte en el JSON de la pantalla de Actividades, incluida «cuando aplica»", async () => {
        const { leerFilas } = await script();
        const tipos = leerFilas(leer("actividades-puesto-ejemplo.json"), CODIGOS).map((f) => {
            const r = parseFilaActividad(f);
            assert.ok(r.ok);
            return r.ok ? JSON.parse(construirFrecuencia(r.fila)) : null;
        });
        assert.deepEqual(tipos.map((t) => t.type), ["daily", "daily", "monthly-weekday", "weekly", "on-demand", "weekdays", "monthly-weekday"]);
        assert.equal(tipos[4].title, "Cuando aplica");
        assert.deepEqual(tipos[0].schedule, ["08:00", "14:00"]);
        assert.equal(tipos[3].endDate, "2027-12-31");
    });

    it("repetir la carga no crea nada: todas las filas salen omitidas porque el puesto ya tiene una actividad con ese nombre", async () => {
        const { leerFilas } = await script();
        const ya = [{ puesto: 1, nombre: "Ronda de limpieza de baños" }, { puesto: 2, nombre: "Ronda de limpieza de baños" }, { puesto: 1, nombre: "Revisión de extintores" }, { puesto: 1, nombre: "Informe semanal de novedades" }, { puesto: 1, nombre: "Registro de incidentes" }, { puesto: 2, nombre: "Control nocturno de accesos" }];
        const plan = await planificarCargaActividades(entorno(ya), leerFilas(leer("actividades-puesto-ejemplo.json"), CODIGOS));
        assert.equal(plan.kind, "ok");
        if (plan.kind !== "ok") return;
        assert.deepEqual([...new Set(plan.filas.map((f) => f.estado))], ["omitida"]);
        assert.equal(plan.actividades.length, 0);
        assert.match(plan.filas[0]!.motivo!, /^Ya existe una actividad «Ronda de limpieza de baños» en el puesto PA\./);
        assert.match(plan.filas[6]!.motivo!, /^Ya existe una actividad «REVISIÓN DE EXTINTORES»/, "con otras mayúsculas y tildes también es la misma actividad");
    });

    it("una actividad que ya existe en otro puesto no impide crearla en un puesto nuevo (se crea solo para ese puesto)", async () => {
        const { leerFilas } = await script();
        const plan = await planificarCargaActividades(entorno([{ puesto: 1, nombre: "Ronda de limpieza de baños" }]), leerFilas(leer("actividades-puesto-ejemplo.json"), CODIGOS));
        assert.equal(plan.kind, "ok");
        if (plan.kind !== "ok") return;
        assert.equal(plan.filas[0]!.estado, "omitida");
        assert.equal(plan.filas[1]!.estado, "creada");
        assert.deepEqual(plan.actividades.find((a) => norm(a.nombre) === "ronda de limpieza de banos")!.puestoIds, [2]);
    });
});

describe("#213 · archivo de ejemplo con errores", () => {
    it("rechaza TODA la carga y dice qué pasó en cada fila (no se crea nada)", async () => {
        const { leerFilas } = await script();
        const plan = await planificarCargaActividades(entorno(), leerFilas(leer("actividades-puesto-errores.json"), CODIGOS));
        assert.equal(plan.kind, "invalid");
        if (plan.kind !== "invalid") return;
        assert.match(plan.message, /no se creó nada/);
        assert.equal(plan.errors.length, 6);
        const estado = plan.filas.map((f) => f.estado);
        assert.deepEqual(estado, ["error", "error", "error", "error", "error", "omitida", "error"]);
        assert.match(plan.filas[0]!.motivo!, /frecuencia inválida; use diaria, semanal, laborables, mensual, anual, cuando aplica\./);
        assert.match(plan.filas[1]!.motivo!, /fecha de inicio obligatoria/);
        assert.match(plan.filas[2]!.motivo!, /descripción de la actividad obligatoria/);
        assert.match(plan.filas[3]!.motivo!, /tipos de turno inválidos/);
        assert.match(plan.filas[4]!.motivo!, /El código de puesto «PUESTO-QUE-NO-EXISTE» no existe\./);
        assert.match(plan.filas[6]!.motivo!, /tiene datos distintos a los de la fila 6/);
    });
});

describe("#213 · el script de la prueba guiada", () => {
    const LLAVE = "k".repeat(32);

    it("firma la petición como Guardify: el servidor la acepta (llave, vigencia, método, ruta y cuerpo) y reconoce al actor", async () => {
        const { construirPeticion, leerFilas } = await script();
        const filas = leerFilas(leer("actividades-puesto-ejemplo.json"), CODIGOS);
        const ahora = Date.now();
        const p = construirPeticion({ servidor: "https://pruebas.example.com", modo: "validar", filas, llave: LLAVE, actor: { email: "prueba@monitoreapp.local", name: "Prueba", cedula: "1-0234-0567" }, ahora });
        const headers = { get: (k: string) => p.headers[k.toLowerCase()] ?? null };
        assert.equal(p.url, "https://pruebas.example.com/api/guardify/actions/imports/actividades-puesto");
        assert.equal(verifyGuardifyApiKey(headers, { GUARDIFY_REPORTS_API_KEY: LLAVE }).ok, true);
        const claims = verifyActorHeaders(headers, LLAVE, ahora, bindingOf("POST", p.url, p.cuerpo));
        assert.equal(claims?.actor.cedula, "1-0234-0567");
        // la firma queda ligada al cuerpo: otro cuerpo, otra ruta, otra llave o una petición vieja no valen
        assert.equal(verifyActorHeaders(headers, LLAVE, ahora, bindingOf("POST", p.url, p.cuerpo + " ")), null);
        assert.equal(verifyActorHeaders(headers, LLAVE, ahora, bindingOf("POST", `${p.url}x`, p.cuerpo)), null);
        assert.equal(verifyActorHeaders(headers, "otra".repeat(8), ahora, bindingOf("POST", p.url, p.cuerpo)), null);
        assert.equal(verifyActorHeaders(headers, LLAVE, ahora + 6 * 60_000, bindingOf("POST", p.url, p.cuerpo)), null);
    });

    it("`validar` no manda clave de idempotencia; `aplicar` sí (el servidor la exige)", async () => {
        const { construirPeticion } = await script();
        const base = { servidor: "https://pruebas.example.com", filas: [], llave: LLAVE, actor: { email: "a@b.c", name: "x", cedula: "1" } };
        assert.equal(construirPeticion({ ...base, modo: "validar" }).headers["idempotency-key"], undefined);
        const a = construirPeticion({ ...base, modo: "aplicar" }).headers["idempotency-key"];
        const b = construirPeticion({ ...base, modo: "aplicar" }).headers["idempotency-key"];
        assert.ok(a && b && a !== b);
        assert.equal(construirPeticion({ ...base, modo: "aplicar", claveIdempotencia: "fija" }).headers["idempotency-key"], "fija");
    });

    it("faltan los códigos de puesto: lo dice en lugar de mandar «{{PUESTO_A}}» al servidor", async () => {
        const { leerFilas } = await script();
        assert.throws(() => leerFilas(leer("actividades-puesto-ejemplo.json"), { puestoA: "PA" }), /Faltan códigos de puesto para \{\{PUESTO_B\}\}/);
        assert.equal(leerFilas(JSON.stringify({ filas: [{ codigo_puesto: "X" }] })).length, 1);
        assert.throws(() => leerFilas("{}"), /lista de filas/);
    });

    it("`aplicar` no corre sin --confirmar, la llave no se pide por la línea de comandos y sin argumentos sale con 2", async () => {
        const { main } = await script();
        const silencio = console.error;
        console.error = () => undefined;
        try {
            const arg = ["--servidor", "https://x.example", "--archivo", path.join(ejemplos, "actividades-puesto-ejemplo.json"), "--cedula", "1", "--puesto-a", "PA", "--puesto-b", "PB"];
            assert.equal(await main([], { GUARDIFY_REPORTS_API_KEY: LLAVE }), 2);
            assert.equal(await main(arg, {}), 2, "sin llave");
            assert.equal(await main([...arg, "--modo", "aplicar"], { GUARDIFY_REPORTS_API_KEY: LLAVE }), 2, "aplicar sin confirmar");
            assert.equal(await main([...arg, "--modo", "otro"], { GUARDIFY_REPORTS_API_KEY: LLAVE }), 2);
            assert.equal(await main(["--servidor", "https://x.example", "--archivo", "no-existe.json", "--cedula", "1"], { GUARDIFY_REPORTS_API_KEY: LLAVE }), 2);
        } finally {
            console.error = silencio;
        }
    });

    it("resume la respuesta: estado, mensaje, conteos y cada fila con su motivo", async () => {
        const { resumirRespuesta } = await script();
        const t = resumirRespuesta(200, { modo: "validar", mensaje: "Se crearían 5 actividad(es) en 2 puesto(s)", resumen: { recibidas: 7, creadas: 6, omitidas: 1, errores: 0 }, creadas: { actividades: 5, puestos: 2 }, filas: [{ fila: 1, estado: "creada", motivo: null }, { fila: 7, estado: "omitida", motivo: "Repetida" }] });
        assert.match(t, /^HTTP 200/);
        assert.match(t, /Resumen: recibidas 7 · creadas 6 · omitidas 1 · errores 0/);
        assert.match(t, /Fila 7: omitida — Repetida/);
        assert.match(resumirRespuesta(400, { code: "invalid_payload", errores: ["Fila 1: frecuencia inválida"] }), /HTTP 400 · invalid_payload[\s\S]*ERROR Fila 1/);
    });
});

describe("#213 · --repetir", () => {
    const respuesta = (creadas: number, pendientes: number) => ({ status: 200, ok: true, body: { creadas: { actividades: creadas, puestos: 1 }, filas: Array.from({ length: pendientes }, (_, i) => ({ fila: i + 1, estado: "omitida", motivo: "No se procesó por el tiempo de la carga: vuelva a enviar el mismo archivo para continuar." })) } });
    const correr = async (respuestas: any[], maximo?: number) => {
        const { repetirHastaCompletar } = await script();
        let envios = 0;
        const codigo = await repetirHastaCompletar(async () => respuestas[Math.min(envios++, respuestas.length - 1)], () => undefined, maximo);
        return { codigo, envios };
    };

    it("repite hasta que no queden filas pendientes por tiempo", async () => {
        assert.deepEqual(await correr([respuesta(4, 8), respuesta(4, 4), respuesta(4, 0)]), { codigo: 0, envios: 3 });
    });

    it("se detiene ante un rechazo, un envío que no avanza o el máximo de envíos", async () => {
        assert.deepEqual(await correr([respuesta(4, 8), { status: 409, ok: false, body: { message: "ocupado" } }]), { codigo: 1, envios: 2 });
        assert.deepEqual(await correr([respuesta(0, 8)]), { codigo: 1, envios: 1 });
        assert.deepEqual(await correr([respuesta(4, 8)], 3), { codigo: 1, envios: 3 });
    });
});
