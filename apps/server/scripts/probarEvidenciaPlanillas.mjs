#!/usr/bin/env node
/**
 * Prueba de las cabeceras de evidencia hacia Planillas (#252) en las escrituras que no son marcas. SOLO servidor local contra Planillas TESTING.
 * Desde `apps/server`, con el servidor en marcha:
 *
 *   node --env-file=.env scripts/probarEvidenciaPlanillas.mjs --puesto <id> [--empleado <id>] [--horario <id>] [--traslado <id>] [--servidor URL]
 *
 * Pide cédula y contraseña (de un administrador) sin mostrarlas ni guardarlas. Coordenadas y minutos de almuerzo se reescriben con el valor que ya
 * tienen en la base del servidor; el ejecutivo de cuenta se quita o asigna y se deja como estaba. `--traslado` sube un archivo y NO se puede deshacer.
 * La app no puede ver la consola del servidor: cada fila dice qué línea buscar allí.
 */
import fs from "node:fs";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const ACEPTADAS = "enviadas y aceptadas";
const VARIANTES = [
    { nombre: "con ubicación", equipo: true, ubicacion: true, buscar: ACEPTADAS },
    { nombre: "sin ubicación (0,0)", equipo: true, ubicacion: false, buscar: ACEPTADAS },
    { nombre: "sin equipo", equipo: false, ubicacion: false, buscar: "sin cabeceras X-Audit: sin equipo" },
];

export async function probarEvidencia({ datos, enviar }) {
    const filas = [];
    const llamar = async (caso, buscar, metodo, ruta, cuerpo, evidencia) => {
        const r = await enviar({ metodo, ruta, cuerpo, evidencia });
        const ok = r.status >= 200 && r.status < 300;
        filas.push({ caso, resultado: ok ? "pasa" : "FALLA", detalle: `HTTP ${r.status}${ok ? "" : `: ${r.body?.message ?? "sin mensaje"}`}`, buscar });
        return ok;
    };
    const { puesto, horario, ejecutivo, traslado } = datos;
    const lugar = puesto ? { lat: puesto.lat, lng: puesto.lng } : { lat: "9.9", lng: "-84.1" };
    const evidencia = (v) => ({ equipo: v.equipo, ubicacion: v.ubicacion ? lugar : null });
    const completa = VARIANTES[0];
    if (puesto) for (const v of VARIANTES) await llamar(`Coordenadas del puesto, ${v.nombre}`, v.buscar, "PUT", `/api/puestos/${puesto.id}/ubicacion`, { latitud: puesto.lat, longitud: puesto.lng }, evidencia(v));
    if (horario) for (const v of VARIANTES) await llamar(`Minutos de almuerzo, ${v.nombre}`, v.buscar, "PATCH", `/api/lunch-time/horario/${horario.id}/minutos-almuerzo`, { minutos_almuerzo: horario.minutos }, evidencia(v));
    if (ejecutivo) {
        const ruta = `/api/nomenclators/empleados-ejecutivos/${ejecutivo.empleadoId}`;
        const asignar = (id) => ["Asignar ejecutivo", "PUT", { ejecutivo_cuenta_id: id }];
        const quitar = ["Quitar ejecutivo", "DELETE", undefined];
        const pasos = ejecutivo.actual ? [quitar, asignar(ejecutivo.actual)] : [asignar(ejecutivo.opcion), quitar];
        for (const [caso, metodo, cuerpo] of pasos) if (!(await llamar(caso, completa.buscar, metodo, ruta, cuerpo, evidencia(completa)))) break;
    }
    if (traslado) await llamar("Archivo de traslado de plaza", completa.buscar, "PUT", `/api/traslado-plaza/${traslado.id}/upload-file`, { file_base64: Buffer.from("prueba 252").toString("base64"), extension: "txt", original_name: "prueba-252.txt", type: "file" }, evidencia(completa));
    return filas;
}

const preguntar = (texto, oculto = false) =>
    new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        rl.question(texto, (r) => { rl.close(); if (oculto) process.stdout.write("\n"); resolve(r.trim()); });
        if (oculto) rl._writeToOutput = () => {};
    });

export async function main(argv, env = process.env) {
    const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
    const id = (n) => { const v = Number(arg(n)); return Number.isInteger(v) && v > 0 ? v : null; };
    const servidor = arg("--servidor") ?? "http://localhost:3000";
    if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(servidor)) { console.error("Solo contra el servidor local."); return 2; }
    if (!/\/testing\//.test(String(env.PLANILLAS_URL ?? ""))) { console.error("PLANILLAS_URL no es la de testing: no se escribe nada. Usa --env-file=.env."); return 2; }
    if (String(env.PLANILLAS_AUDIT_HEADERS ?? "").toLowerCase() !== "on") { console.error("PLANILLAS_AUDIT_HEADERS no está en «on»."); return 2; }
    const [puestoId, empleadoId, trasladoId] = [id("--puesto"), id("--empleado"), id("--traslado")];
    if (!puestoId && !empleadoId && !trasladoId && !id("--horario")) { console.error("Indica al menos --puesto, --horario, --empleado o --traslado."); return 2; }

    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const datos = {};
    try {
        if (puestoId) {
            const p = await prisma.e_estructura_puesto.findUnique({ where: { id: puestoId }, select: { coordenadas_gpslat: true, coordenadas_gpslng: true } });
            if (!p?.coordenadas_gpslat || !p?.coordenadas_gpslng) { console.error("Ese puesto no existe o no tiene coordenadas; elige otro."); return 2; }
            datos.puesto = { id: puestoId, lat: p.coordenadas_gpslat, lng: p.coordenadas_gpslng };
        }
        const h = await prisma.c_horario.findFirst({ where: id("--horario") ? { id: id("--horario") } : { minutos_almuerzo: { gt: 0 } }, select: { id: true, minutos_almuerzo: true } });
        if (h?.minutos_almuerzo > 0) datos.horario = { id: h.id, minutos: h.minutos_almuerzo };
        if (empleadoId) {
            const e = await prisma.c_empleado.findUnique({ where: { id: empleadoId }, select: { supervisor_id: true } });
            const opcion = await prisma.n_ejecutivo_cuenta.findFirst({ select: { id: true } });
            if (!e || !opcion) { console.error("No se encontró el empleado o no hay ejecutivos de cuenta."); return 2; }
            datos.ejecutivo = { empleadoId, actual: e.supervisor_id > 0 ? e.supervisor_id : null, opcion: opcion.id };
        }
        if (trasladoId) datos.traslado = { id: trasladoId };
    } finally { await prisma.$disconnect(); }

    const cedula = await preguntar("Cédula: ");
    const password = await preguntar("Contraseña (no se muestra): ", true);
    const comunes = { "Content-Type": "application/json", "ngrok-skip-browser-warning": "69420", "X-App-Version": env.PRUEBA_APP_VERSION ?? "1.0.10" };
    const login = await fetch(new URL("/api/auth/login", servidor), { method: "POST", headers: comunes, body: JSON.stringify({ cedula, password }) });
    const sesion = await login.json().catch(() => null);
    if (!sesion?.accessToken || !sesion?.planillasToken) { console.error(`No se pudo iniciar sesión (HTTP ${login.status}): ${sesion?.message ?? "sin token"}`); return 2; }

    const enviar = async ({ metodo, ruta, cuerpo, evidencia }) => {
        const res = await fetch(new URL(ruta, servidor), {
            method: metodo,
            headers: {
                ...comunes,
                Authorization: `Bearer ${sesion.accessToken}`,
                "Planillas-Token": encodeURIComponent(sesion.planillasToken),
                ...(evidencia.equipo ? { "X-Guardify-Device": "prueba-script-252" } : {}),
                ...(evidencia.ubicacion ? { "X-Evidence-Lat": evidencia.ubicacion.lat, "X-Evidence-Lng": evidencia.ubicacion.lng } : {}),
            },
            body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        });
        return { status: res.status, body: await res.json().catch(() => null) };
    };
    const filas = await probarEvidencia({ datos, enviar });
    console.log(["", "| # | Caso | Resultado | Detalle | Línea esperada en la consola del servidor |", "|---|---|---|---|---|", ...filas.map((f, i) => `| ${i + 1} | ${f.caso} | ${f.resultado} | ${f.detalle} | ${f.buscar} |`)].join("\n"));
    const consultas = [datos.puesto && `e_estructura_puesto/${datos.puesto.id}`, datos.horario && `e_horario/${datos.horario.id}`, datos.ejecutivo && `c_empleado/${datos.ejecutivo.empleadoId}`, datos.traslado && "c_accion_personal/<id de la acción en Planillas>"].filter(Boolean);
    console.log(`\nConsultas de auditoría en Planillas (usuario de sistema):\n${consultas.map((c) => `  GET /api/v1/auditoria/${c}`).join("\n")}`);
    return filas.some((f) => f.resultado === "FALLA") ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) process.exit(await main(process.argv.slice(2)));
