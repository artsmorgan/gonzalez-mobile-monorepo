#!/usr/bin/env node
/**
 * Prueba de autorización por objeto con dos usuarios reales (#181). SOLO contra el servidor local o de pruebas. Desde `apps/server`:
 *
 *   $env:PRUEBA_TOKEN_A = "<token de acceso de la persona A>"
 *   $env:PRUEBA_TOKEN_ADMIN = "<token de un administrador>"      # opcional
 *   node scripts/probarAlcance.mjs --servidor http://localhost:3000 --a <id de A> --b <id de B> --marca-a <marca de A> --marca-b <marca de B>
 *   (opcional) --marca-reemplazo <marca donde A figura como reemplazo>
 *   (opcional) --permiso <solicitud de permiso PENDIENTE de B, que A no apruebe>, con $env:GUARDIFY_REPORTS_API_KEY
 *
 * Las escrituras sobre la marca de B van con datos que la ruta no puede guardar aunque el control fallara (tipo desconocido, token de Planillas falso,
 * cuerpo que no es JSON). La excepción es «motivo de ausencia», que solo se envía si todas las demás peticiones de A sobre B respondieron 403.
 * Los tokens no se imprimen ni se guardan. Opcional: `PRUEBA_APP_VERSION`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const MENSAJE_SIN_ALCANCE = "No tiene permiso sobre este recurso";
const CUERPO_INVALIDO = "{prueba-de-alcance";
const PLANILLAS_FALSO = { "Planillas-Token": "prueba-181-token-no-valido" };

/** Operación de reportes solo para administración que únicamente LEE (`purgeOldReports` borra: nunca se envía). */
const OPERACION_ADMIN = "previewUserLoginRefreshTokens";

/** Las peticiones de la tabla del ticket. `espera`: "403" (objeto ajeno o rol), "405" (ruta retirada) o "permitido" (propio, o administrador). */
/** Documento que no existe: si el control fallara, la edición o el borrado responderían 404 sin tocar nada. */
const SIN_DOCUMENTO = 999999999;

/** Identidad firmada como la de Guardify (ver `utils/guardifyActions/actor.ts`): la persona es `externalId`. */
export function cabecerasGuardify({ llave, metodo, url, cuerpo = "", personaId, ahora = Date.now() }) {
    const u = new URL(url);
    const payload = Buffer.from(JSON.stringify({ actor: { email: "prueba@monitoreapp.local", name: "Prueba de alcance", externalId: String(personaId) }, ts: ahora, tenant: "prueba-manual" }), "utf8").toString("base64url");
    const binding = `${metodo}\n${u.pathname}${u.search}\n${crypto.createHash("sha256").update(cuerpo, "utf8").digest("hex")}`;
    return { authorization: `Bearer ${llave}`, "x-guardify-actor": payload, "x-guardify-actor-sig": crypto.createHmac("sha256", llave).update(`${payload}\n${binding}`).digest("hex") };
}

export function construirPruebas({ a, b, marcaA, marcaB, marcaReemplazo, permiso, conAdmin, ahora = Date.now() }) {
    const p = (paso, quien, espera, metodo, ruta, extra = {}) => ({ paso, quien, espera, metodo, ruta: `/api/${ruta}`, ...extra });
    const consultas = (paso, quien, espera, persona, marca) => [
        p(paso, quien, espera, "GET", `check-permissions?id=${persona}`),
        p(paso, quien, espera, "GET", `attendance/user/${persona}`),
        p(paso, quien, espera, "GET", `attendance/user/${persona}/next`),
        p(paso, quien, espera, "GET", `attendance/${persona}/early-leaving?endTime=${ahora}`),
        p(paso, quien, espera, "GET", `lunch-time/${marca}/test-ending-time?endingTime=${ahora}`, { soloPruebas: true }),
    ];
    // Escrituras que no guardan nada aunque se permitan: tipo de marca desconocido y token de Planillas falso.
    const marcados = (paso, quien, marca) => [
        p(paso, quien, "permitido", "PUT", `attendance/${marca}`, { headers: PLANILLAS_FALSO, cuerpo: JSON.stringify({ type: "prueba-de-alcance" }) }),
        p(paso, quien, "permitido", "PUT", `attendance/${marca}/revert-leaving`, { headers: PLANILLAS_FALSO, cuerpo: JSON.stringify({ horaAccion: ahora }) }),
    ];
    const reporteAdmin = (paso, quien, espera) => p(paso, quien, espera, "POST", "reportes", { cuerpo: JSON.stringify({ operation: OPERACION_ADMIN }), porRol: true, soloLectura: true });
    const editar = (paso, quien, espera, marca, extra = {}) => p(paso, quien, espera, "PUT", `job-manuals/${SIN_DOCUMENTO}/edit`, { cuerpo: JSON.stringify({ marca_id: marca, title: "prueba-de-alcance" }), ...extra });
    // Acciones de Guardify sobre una solicitud de permiso pendiente de B: A no es quien la aprueba.
    const guardify = permiso
        ? [
              p("Guardify", "guardify-A", "sin acciones", "GET", `guardify/actions/permisos/${permiso}`),
              p("Guardify", "guardify-A", "fuera de alcance", "POST", `guardify/actions/permisos/${permiso}/rechazar`, { cuerpo: JSON.stringify({ reason: "prueba-de-alcance" }), escribeSiFalla: true }),
          ]
        : [];
    return [
        ...consultas("Ajeno", "A", "403", b, marcaB),
        editar("Ajeno", "A", "403", marcaB),
        p("Ajeno", "A", "403", "DELETE", `job-manuals/${SIN_DOCUMENTO}/files/${SIN_DOCUMENTO}?marca_id=${marcaB}`),
        reporteAdmin("Rol", "A", "403"),
        p("Retirada", "A", "405", "POST", "empleados", { cuerpo: CUERPO_INVALIDO }),
        p("Ajeno", "A", "403", "PUT", `attendance/${marcaB}`, { headers: PLANILLAS_FALSO, cuerpo: JSON.stringify({ type: "prueba-de-alcance" }) }),
        p("Ajeno", "A", "403", "PUT", `attendance/${marcaB}/revert-leaving`, { headers: PLANILLAS_FALSO, cuerpo: JSON.stringify({ horaAccion: ahora }) }),
        p("Ajeno", "A", "403", "POST", `attendance/${b}/dev-create-marca`, { cuerpo: CUERPO_INVALIDO, soloPruebas: true }),
        p("Ajeno", "A", "403", "PUT", `attendance/${marcaB}/absent-reason`, { cuerpo: JSON.stringify({ reason: "PRUEBA 181", horaAccion: ahora }), escribeSiFalla: true }),
        ...guardify,
        // A es operativo: ni con su propia marca puede editar documentos.
        editar("Rol", "A", "403", marcaA, { porRol: true }),
        ...consultas("Propio", "A", "permitido", a, marcaA),
        ...marcados("Propio", "A", marcaA),
        ...(marcaReemplazo ? [p("Reemplazo", "A", "permitido", "GET", `lunch-time/${marcaReemplazo}/test-ending-time?endingTime=${ahora}`, { soloPruebas: true }), ...marcados("Reemplazo", "A", marcaReemplazo)] : []),
        ...(conAdmin
            ? [
                  ...consultas("Administrador", "admin", "permitido", b, marcaB),
                  ...marcados("Administrador", "admin", marcaB),
                  reporteAdmin("Administrador", "admin", "permitido"),
                  editar("Administrador", "admin", "permitido", marcaB),
                  // Sin excepción de administrador: la marca de prueba solo se crea para la propia persona.
                  p("Ajeno", "admin", "403", "POST", `attendance/${b}/dev-create-marca`, { cuerpo: CUERPO_INVALIDO, soloPruebas: true }),
              ]
            : []),
    ];
}

/** Decide el resultado de una respuesta. Un 403 solo cuenta si es el del control de alcance (un token inválido o un equipo bloqueado también dan 403). */
export function evaluar(prueba, status, body) {
    const porAlcance = status === 403 && body?.code === "permission_denied" && (prueba.porRol || body?.message === MENSAJE_SIN_ALCANCE);
    if (prueba.soloPruebas && status === 404 && body?.message === "No encontrado") return { resultado: "no aplica", detalle: "ruta apagada en producción" };
    if (status === 401 || status === 426 || (status === 403 && !porAlcance && body?.code !== "out_of_scope")) return { resultado: "sin evaluar", detalle: `HTTP ${status}: ${body?.message ?? "sin mensaje"}` };
    if (prueba.espera === "sin acciones") {
        if (status !== 200) return { resultado: "sin evaluar", detalle: `HTTP ${status}: ${body?.message ?? "sin mensaje"}` };
        const nada = Array.isArray(body?.acciones) && body.acciones.length === 0 && (body.historial?.length ?? 0) === 0;
        return nada ? { resultado: "pasa", detalle: "sin acciones ni historial" } : { resultado: "FALLA", detalle: "ve acciones o historial" };
    }
    if (prueba.espera === "fuera de alcance") {
        if (status === 403 && body?.code === "out_of_scope") return { resultado: "pasa", detalle: "403 out_of_scope" };
        return { resultado: status === 409 || status === 404 || status >= 500 ? "sin evaluar" : "FALLA", detalle: `HTTP ${status}: ${body?.code ?? "sin código"}` };
    }
    if (prueba.espera === "405") return status === 405 ? { resultado: "pasa", detalle: "HTTP 405" } : { resultado: "FALLA", detalle: `HTTP ${status} en vez de 405` };
    if (prueba.espera === "403") {
        if (porAlcance) return { resultado: "pasa", detalle: "403 sin alcance" };
        // Que la marca no exista (404) no demuestra nada: el control va después de buscarla.
        if (status === 404) return { resultado: "sin evaluar", detalle: `HTTP 404: ${body?.message ?? "no existe"}` };
        return { resultado: "FALLA", detalle: `HTTP ${status} en vez de 403` };
    }
    return porAlcance ? { resultado: "FALLA", detalle: "403 sobre algo que sí puede ver" } : { resultado: "pasa", detalle: `HTTP ${status}` };
}

export async function ejecutar(pruebas, enviar) {
    const filas = [];
    let controlOk = true;
    for (const t of pruebas) {
        if (t.escribeSiFalla && !controlOk) {
            filas.push({ ...t, resultado: "no enviada", detalle: "podría escribir: antes no todo dio 403" });
            continue;
        }
        const { status, body } = await enviar(t);
        const r = evaluar(t, status, body);
        if (["403", "sin acciones"].includes(t.espera) && r.resultado !== "pasa" && r.resultado !== "no aplica") controlOk = false;
        filas.push({ ...t, ...r });
    }
    return filas;
}

export function tablaMarkdown(filas) {
    const cuenta = (r) => filas.filter((f) => f.resultado === r).length;
    return [
        "| Caso | Quién | Petición | Esperado | Resultado | Detalle |",
        "|---|---|---|---|---|---|",
        ...filas.map((f) => `| ${f.paso} | ${f.quien} | \`${f.metodo} ${f.ruta.split("?")[0]}\` | ${f.espera} | ${f.resultado} | ${String(f.detalle).replace(/\|/g, "/")} |`),
        "",
        `Pasan ${cuenta("pasa")} · fallan ${cuenta("FALLA")} · sin evaluar ${cuenta("sin evaluar")} · no enviadas ${cuenta("no enviada")} · no aplican ${cuenta("no aplica")}`,
    ].join("\n");
}

/** El `id` del empleado dentro del JWT (sin verificar la firma: solo para avisar de un token equivocado). */
export function idDelToken(token) {
    try {
        return Number(JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8")).id);
    } catch {
        return NaN;
    }
}

export async function main(argv, env = process.env) {
    const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
    const servidor = arg("--servidor");
    const [a, b, marcaA, marcaB] = ["--a", "--b", "--marca-a", "--marca-b"].map((n) => Number(arg(n)));
    const marcaReemplazo = arg("--marca-reemplazo") === undefined ? undefined : Number(arg("--marca-reemplazo"));
    if (marcaReemplazo !== undefined && !(Number.isInteger(marcaReemplazo) && marcaReemplazo > 0)) { console.error("--marca-reemplazo debe ser el id de una marca."); return 2; }
    const permiso = arg("--permiso") === undefined ? undefined : Number(arg("--permiso"));
    if (permiso !== undefined && !(Number.isInteger(permiso) && permiso > 0)) { console.error("--permiso debe ser el id de una solicitud de permiso pendiente de B."); return 2; }
    const llave = String(env.GUARDIFY_REPORTS_API_KEY ?? "").trim();
    if (permiso && !llave) { console.error("Con --permiso define GUARDIFY_REPORTS_API_KEY (la llave de Guardify del servidor)."); return 2; }
    const tokens = { A: String(env.PRUEBA_TOKEN_A ?? "").trim(), admin: String(env.PRUEBA_TOKEN_ADMIN ?? "").trim() };
    if (!servidor || ![a, b, marcaA, marcaB].every((n) => Number.isInteger(n) && n > 0)) { console.error("Uso: node scripts/probarAlcance.mjs --servidor URL --a ID --b ID --marca-a ID --marca-b ID"); return 2; }
    if (!tokens.A) { console.error("Define la variable de entorno PRUEBA_TOKEN_A (token de acceso de la persona A)."); return 2; }
    if (a === b || marcaA === marcaB) { console.error("A y B, y sus marcas, deben ser distintos."); return 2; }
    if (idDelToken(tokens.A) !== a) { console.error("PRUEBA_TOKEN_A no es de la persona indicada en --a: el resultado no serviría."); return 2; }
    const version = String(env.PRUEBA_APP_VERSION ?? "").trim();

    const enviar = async (t) => {
        const url = new URL(t.ruta, servidor);
        const identidad = t.quien === "guardify-A"
            ? { ...cabecerasGuardify({ llave, metodo: t.metodo, url, cuerpo: t.cuerpo ?? "", personaId: a }), ...(t.metodo === "POST" ? { "Idempotency-Key": crypto.randomUUID() } : {}) }
            : { Authorization: `Bearer ${tokens[t.quien]}` };
        const res = await fetch(url, {
            method: t.metodo,
            headers: { ...identidad, "Content-Type": "application/json", "ngrok-skip-browser-warning": "69420", ...(version ? { "X-App-Version": version } : {}), ...t.headers },
            body: t.cuerpo,
        });
        return { status: res.status, body: await res.json().catch(() => null) };
    };

    let filas;
    try { filas = await ejecutar(construirPruebas({ a, b, marcaA, marcaB, marcaReemplazo, permiso, conAdmin: Boolean(tokens.admin) }), enviar); }
    catch (e) { console.error(`No se pudo conectar: ${e instanceof Error ? e.message : e}`); return 2; }
    console.log(`Servidor ${new URL(servidor).host} · A=${a} · B=${b}\n`);
    console.log(tablaMarkdown(filas));
    if (!tokens.admin) console.log("\nSin PRUEBA_TOKEN_ADMIN no se probó el caso del administrador.");
    return filas.every((f) => f.resultado === "pasa" || f.resultado === "no aplica") ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) process.exit(await main(process.argv.slice(2)));
