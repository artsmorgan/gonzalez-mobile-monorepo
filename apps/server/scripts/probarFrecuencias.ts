/**
 * Prueba de las frecuencias de supervisión (#235 y #237). SOLO contra una base de PRUEBAS. Con el servidor y la API dinámica en marcha, desde `apps/server`:
 *
 *   npx tsx --env-file=.env scripts/probarFrecuencias.ts --persona <id de un empleado> [--solo-validar] [--crear-pnc] [--dejar-activas]
 *
 * Los puestos se buscan en la base del servidor; las reglas, las supervisiones y los PNC están en la de la API dinámica. Las llaves salen de `.env` y no se muestran.
 * `--crear-pnc` registra solo los PNC de «Supervisión fuera de frecuencia» de estos 4 puestos, sin enviar avisos y sin encender `supervision_pnc_activo`.
 * Al terminar apaga las 4 reglas (salvo `--dejar-activas`). Las esperadas suponen las supervisiones de la semana del 7 al 13 de diciembre de 2026.
 */
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pncAutomaticoDeps, supervisionDeps } from "../utils/pnc/pncAutomaticoDeps";
import { revisarSupervisionesFueraDeFrecuencia } from "../utils/pnc/supervisionFrecuencia";
import { createReportServiceRequest } from "../utils/reportDynamicPrisma";
import { markInternalRequest } from "../utils/internalRequests";
import { prisma } from "../utils/prismaClient";

const HOY = "2026-12-17";
const REGLAS = [
    { codigo: "0-CG-SEG", cantidad: 3, tolerancia: 0, fuera: false },
    { codigo: "1002-P1", cantidad: 3, tolerancia: 0, fuera: true },
    { codigo: "0-CG-AYL", cantidad: 1, tolerancia: 0, fuera: true },
    { codigo: "018-P1", cantidad: 1, tolerancia: 1, fuera: false },
];
const filas = (activo: boolean) => REGLAS.map((r) => ({ nivel: "puesto", codigo: r.codigo, periodo: "semanal", cantidad: r.cantidad, tolerancia: r.tolerancia, activo: activo ? "sí" : "no" }));

const args = process.argv.slice(2);
const opcion = (n: string) => args.includes(n);
const persona = Number(args[args.indexOf("--persona") + 1]);
const servidor = "http://localhost:3000";
let fallos = 0;
const comprobar = (caso: string, ok: boolean, detalle = "") => {
    if (!ok) fallos++;
    console.log(`${ok ? "pasa " : "FALLA"} | ${caso}${detalle ? ` | ${detalle}` : ""}`);
};

async function cargar(modo: "validar" | "aplicar", datos: unknown[]) {
    const url = new URL("/api/guardify/actions/imports/frecuencias-supervision", servidor);
    const cuerpo = JSON.stringify({ modo, filas: datos });
    const { cabecerasGuardify } = await import(pathToFileURL(path.resolve("scripts", "probarAlcance.mjs")).href);
    const res = await fetch(url, {
        method: "POST",
        headers: {
            ...cabecerasGuardify({ llave: String(process.env.GUARDIFY_REPORTS_API_KEY).trim(), metodo: "POST", url, cuerpo, personaId: persona }),
            "Content-Type": "application/json",
            ...(modo === "aplicar" ? { "Idempotency-Key": crypto.randomUUID() } : {}),
        },
        body: cuerpo,
    });
    const body: any = await res.json().catch(() => null);
    return { status: res.status, body, texto: `HTTP ${res.status}: ${body?.mensaje ?? body?.message ?? "sin mensaje"}` };
}

async function main() {
    if (!Number.isInteger(persona) || persona <= 0) throw new Error("Indica --persona <id de un empleado>.");
    for (const v of ["GUARDIFY_REPORTS_API_KEY", "PNC_REVISION_KEY"]) if (!process.env[v]?.trim()) throw new Error(`Falta ${v} en .env.`);

    const puestos = await prisma.e_estructura_puesto.findMany({ where: { codigo: { in: REGLAS.map((r) => r.codigo) }, deleted: null }, select: { id: true, codigo: true } });
    if (puestos.length !== REGLAS.length) throw new Error("No están los 4 puestos de prueba en la base del servidor.");
    const idDe = new Map(puestos.map((p) => [p.codigo, p.id]));
    const ids = new Set(idDe.values());

    const validar = await cargar("validar", filas(true));
    comprobar("Validar la carga (no escribe)", validar.status === 200 && validar.body?.resumen?.errores === 0, validar.texto);
    if (validar.status !== 200) return;

    const mala = await cargar("validar", [...filas(true), { nivel: "puesto", codigo: "NO-EXISTE-181", periodo: "semanal", cantidad: 1 }]);
    comprobar("Un código inexistente rechaza todo el archivo", mala.status === 400, mala.texto);
    if (opcion("--solo-validar")) return;

    const req = createReportServiceRequest();
    markInternalRequest(req);
    const deps = supervisionDeps(req);
    const ajena = (await deps.reglas()).filter((r) => r.nivel === "puesto" && ids.has(r.referencia_id)).find((r) => !REGLAS.some((x) => idDe.get(x.codigo) === r.referencia_id && x.cantidad === r.cantidad && x.tolerancia === r.tolerancia && r.periodo === "semanal"));
    if (ajena) throw new Error("Uno de los puestos ya tiene una regla activa distinta: no se sobrescribe.");

    try {
        const aplicar = await cargar("aplicar", filas(true));
        comprobar("Guardar las 4 reglas", aplicar.status === 200 && aplicar.body?.resumen?.errores === 0, aplicar.texto);
        const repetir = await cargar("aplicar", filas(true));
        comprobar("Repetir la carga no duplica", repetir.status === 200 && repetir.body?.resumen?.omitidas === REGLAS.length, repetir.texto);

        const sim = await fetch(new URL("/api/pnc-automatico/simulacion-supervision", servidor), {
            method: "POST",
            headers: { "x-pnc-key": String(process.env.PNC_REVISION_KEY).trim(), "Content-Type": "application/json" },
            body: JSON.stringify({ hoy: HOY, exceso: false }),
        });
        const resumen: any = await sim.json().catch(() => null);
        comprobar("Simulación sin errores", sim.status === 200 && resumen?.errores === 0, `HTTP ${sim.status}, revisados ${resumen?.revisados}`);
        for (const r of REGLAS) {
            const salio = (resumen?.detalle ?? []).some((d: any) => d.puestoId === idDe.get(r.codigo));
            comprobar(`Simulación: ${r.codigo} ${r.fuera ? "fuera de frecuencia" : "cumple"}`, sim.status === 200 && salio === r.fuera);
        }

        if (opcion("--crear-pnc")) {
            const soloPrueba = { ...deps, hoy: () => HOY, config: async () => ({ activo: true, exceso: false }), reglas: async () => (await deps.reglas()).filter((r) => r.nivel === "puesto" && ids.has(r.referencia_id)) };
            const pnc = { ...pncAutomaticoDeps(req), notificar: async () => undefined };
            const uno = await revisarSupervisionesFueraDeFrecuencia(pnc, soloPrueba);
            const esperados = REGLAS.filter((r) => r.fuera).length;
            comprobar("Crear los PNC", uno.errores === 0 && uno.creados + uno.duplicados === esperados, `creados ${uno.creados}, ya existían ${uno.duplicados}, ids ${uno.detalle.map((d: any) => d.resultado.id).join(", ")}`);
            const dos = await revisarSupervisionesFueraDeFrecuencia(pnc, soloPrueba);
            comprobar("Repetir la revisión no duplica", dos.errores === 0 && dos.creados === 0 && dos.duplicados === esperados, `creados ${dos.creados}, ya existían ${dos.duplicados}`);
        }
    } finally {
        if (!opcion("--dejar-activas")) {
            const apagar = await cargar("aplicar", filas(false));
            comprobar("Apagar las 4 reglas", apagar.status === 200 && apagar.body?.resumen?.errores === 0, apagar.texto);
        }
    }
}

main()
    .catch((e) => { fallos++; console.error(e instanceof Error ? e.message : e); })
    .finally(async () => {
        await prisma.$disconnect();
        console.log(fallos ? `\n${fallos} fallo(s).` : "\nTodo pasó.");
        process.exit(fallos ? 1 : 0);
    });
