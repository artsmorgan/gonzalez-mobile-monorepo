#!/usr/bin/env node
/**
 * Prueba guiada de la carga masiva de actividades de puesto (#213): manda un archivo de filas a
 * `POST /api/guardify/actions/imports/actividades-puesto` firmando la petición como lo hace Guardify (llave + identidad del actor, ver `utils/guardifyActions/actor.ts`).
 *
 *   node scripts/probarCargaActividades.mjs --servidor https://<servidor-de-pruebas> --archivo ../../docs/guardify/ejemplos/actividades-puesto-ejemplo.json \
 *        --puesto-a <CODIGO_DE_UN_PUESTO> --puesto-b <CODIGO_DE_OTRO_PUESTO> --cedula <CEDULA_DE_UN_EMPLEADO>
 *
 * La llave se toma de la variable de entorno `GUARDIFY_REPORTS_API_KEY` (la misma del servidor; no se escribe en la línea de comandos).
 * `--repetir` (solo con `aplicar`) reenvía el archivo mientras queden filas sin procesar por tiempo.
 * Por defecto usa `--modo validar`, que NO escribe nada. `--modo aplicar` crea las actividades de verdad y exige además `--confirmar`
 * (úsalo SOLO en el servidor de pruebas). En el archivo, `{{PUESTO_A}}` y `{{PUESTO_B}}` se reemplazan por los códigos de puesto dados.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const RUTA = "/api/guardify/actions/imports/actividades-puesto";

/** Reemplaza `{{PUESTO_A}}` y `{{PUESTO_B}}` por los códigos de puesto reales. */
export function llenarPlaceholders(texto, { puestoA, puestoB } = {}) {
    let out = String(texto);
    if (puestoA) out = out.replaceAll("{{PUESTO_A}}", puestoA);
    if (puestoB) out = out.replaceAll("{{PUESTO_B}}", puestoB);
    return out;
}

/** Las filas del archivo (una lista, o un objeto con `filas`), con los placeholders ya reemplazados. */
export function leerFilas(texto, codigos) {
    const json = JSON.parse(llenarPlaceholders(texto, codigos));
    const filas = Array.isArray(json) ? json : json?.filas;
    if (!Array.isArray(filas)) throw new Error("El archivo debe ser una lista de filas (o un objeto con `filas`).");
    const sinLlenar = JSON.stringify(filas).match(/\{\{[A-Z_]+\}\}/g);
    if (sinLlenar) throw new Error(`Faltan códigos de puesto para ${[...new Set(sinLlenar)].join(", ")} (usa --puesto-a y --puesto-b).`);
    return filas;
}

/**
 * La petición firmada. La firma liga método, ruta con consulta y huella del cuerpo (igual que `bindingOf` y `verifyActorHeaders` del servidor):
 *   x-guardify-actor     = base64url(JSON { actor, ts, tenant })
 *   x-guardify-actor-sig = hex(HMAC-SHA256(llave, `${x-guardify-actor}\n${MÉTODO}\n${ruta con consulta}\n${sha256 hex del cuerpo}`))
 */
export function construirPeticion({ servidor, modo, filas, llave, actor, ahora = Date.now(), claveIdempotencia = crypto.randomUUID() }) {
    const url = new URL(RUTA, servidor);
    const cuerpo = JSON.stringify({ modo, filas });
    const payload = Buffer.from(JSON.stringify({ actor, ts: ahora, tenant: "prueba-manual" }), "utf8").toString("base64url");
    const binding = `POST\n${url.pathname}${url.search}\n${crypto.createHash("sha256").update(cuerpo, "utf8").digest("hex")}`;
    const firma = crypto.createHmac("sha256", llave).update(`${payload}\n${binding}`).digest("hex");
    const headers = {
        "content-type": "application/json",
        authorization: `Bearer ${llave}`,
        "x-guardify-actor": payload,
        "x-guardify-actor-sig": firma,
        ...(modo === "aplicar" ? { "idempotency-key": claveIdempotencia } : {}),
    };
    return { url: url.toString(), headers, cuerpo };
}

/** Resumen legible de la respuesta (estado HTTP, mensaje, conteos y cada fila). */
export function resumirRespuesta(status, body) {
    const l = [`HTTP ${status}${body?.code ? ` · ${body.code}` : ""}`];
    if (body?.message || body?.mensaje) l.push(String(body.message ?? body.mensaje));
    if (body?.resumen) l.push(`Resumen: recibidas ${body.resumen.recibidas} · creadas ${body.resumen.creadas} · omitidas ${body.resumen.omitidas} · errores ${body.resumen.errores}`);
    if (body?.creadas) l.push(`Se crearían/crearon ${body.creadas.actividades} actividad(es) en ${body.creadas.puestos} puesto(s).`);
    for (const e of body?.errores ?? []) l.push(`  ERROR ${e}`);
    for (const f of body?.filas ?? []) l.push(`  Fila ${f.fila}: ${f.estado}${f.motivo ? ` — ${f.motivo}` : ""}`);
    return l.join("\n");
}

/** Lo que el servidor escribe en las filas que dejó sin crear por tiempo (`MOTIVO_SIN_TIEMPO`). */
const SIN_TIEMPO = "No se procesó por el tiempo";
const MAX_ENVIOS = 200;

/**
 * `--repetir`: vuelve a mandar el mismo archivo mientras el servidor deje filas sin procesar por tiempo. Cada envío lleva clave de idempotencia y firma nuevas.
 * Se detiene si hay un error, si un envío no crea nada o tras `MAX_ENVIOS`. Solo muestra el resumen de cada envío y las filas con error.
 */
export async function repetirHastaCompletar(enviar, log = console.log, maximo = MAX_ENVIOS) {
    for (let n = 1; n <= maximo; n++) {
        const t0 = Date.now();
        const { status, ok, body } = await enviar();
        const filas = body?.filas ?? [];
        const pendientes = filas.filter((f) => String(f.motivo ?? "").startsWith(SIN_TIEMPO)).length;
        log(`\nEnvío ${n} (${Math.round((Date.now() - t0) / 1000)} s) · filas pendientes por tiempo: ${pendientes}`);
        log(resumirRespuesta(status, body && { ...body, filas: filas.filter((f) => f.estado === "error") }));
        if (!ok || (body?.resumen?.errores ?? 0) > 0) return 1;
        if (pendientes === 0) return 0;
        if (!(body?.creadas?.actividades > 0)) { log("El envío no creó nada y quedan filas pendientes: se detiene."); return 1; }
    }
    log(`Se alcanzó el máximo de ${maximo} envíos y quedan filas pendientes.`);
    return 1;
}

export async function main(argv, env = process.env) {
    const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
    const servidor = arg("--servidor");
    const archivo = arg("--archivo");
    const modo = arg("--modo") ?? "validar";
    const cedula = arg("--cedula");
    const llave = String(env.GUARDIFY_REPORTS_API_KEY ?? "").trim();
    if (!servidor || !archivo || !cedula) { console.error("Uso: node scripts/probarCargaActividades.mjs --servidor URL --archivo archivo.json --cedula CEDULA [--puesto-a CODIGO --puesto-b CODIGO] [--modo validar|aplicar --confirmar --repetir]"); return 2; }
    if (!llave) { console.error("Define la variable de entorno GUARDIFY_REPORTS_API_KEY (la llave de Guardify del servidor)."); return 2; }
    if (modo !== "validar" && modo !== "aplicar") { console.error("--modo debe ser validar o aplicar."); return 2; }
    if (modo === "aplicar" && !argv.includes("--confirmar")) { console.error("`aplicar` CREA actividades de verdad. Úsalo solo en el servidor de pruebas y agrega --confirmar."); return 2; }
    let filas;
    try { filas = leerFilas(fs.readFileSync(archivo, "utf8"), { puestoA: arg("--puesto-a"), puestoB: arg("--puesto-b") }); }
    catch (e) { console.error(`No se pudo leer el archivo: ${e instanceof Error ? e.message : e}`); return 2; }

    const repetir = argv.includes("--repetir");
    if (repetir && modo !== "aplicar") { console.error("--repetir solo tiene sentido con --modo aplicar."); return 2; }
    const enviar = async () => {
        const p = construirPeticion({ servidor, modo, filas, llave, actor: { email: arg("--correo") ?? "prueba@monitoreapp.local", name: "Prueba de carga", cedula } });
        const res = await fetch(p.url, { method: "POST", headers: p.headers, body: p.cuerpo });
        return { status: res.status, ok: res.ok, body: await res.json().catch(() => null) };
    };
    console.log(`${modo === "aplicar" ? "APLICANDO" : "Validando"} ${filas.length} fila(s) en ${new URL(servidor).host} …`);
    try {
        if (repetir) return await repetirHastaCompletar(enviar);
        const r = await enviar();
        console.log(resumirRespuesta(r.status, r.body));
        return r.ok ? 0 : 1;
    } catch (e) { console.error(`No se pudo conectar: ${e instanceof Error ? e.message : e}`); return 2; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) process.exit(await main(process.argv.slice(2)));
