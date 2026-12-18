/**
 * Prueba del #253 (bitácora del puesto) contra la BASE DE PRUEBAS. Solo LEE. Con la API dinámica en marcha (`SERVER_URL`), desde `apps/server`:
 *
 *   npx tsx --env-file=.env scripts/probarBitacora253.ts --alcance puesto:15 --desde 2026-12-14 --hasta 2026-12-19 [--empresa] [--salida docs/pruebas]
 *
 * Lee con el mismo manejador y el mismo acceso a datos que usa la app (los reportes reales, sin servidor de Next ni llave de Guardify: se usa una llave inventada
 * en cada corrida solo para que el manejador acepte la petición). Las comprobaciones y el informe están en `probarBitacora253.mjs`; ver ahí qué prueba.
 * Se niega a correr si `SERVER_URL` no es local: así la API dinámica es la que está conectada a la base de pruebas. No imprime llaves ni credenciales.
 */
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { handleEvidenceVerification } from "../utils/guardifyReports/evidenciaVerificacion";
import { handleGuardifyReport } from "../utils/guardifyReports/handler";
import { GUARDIFY_REPORT_MODULES, tablasDeEvidenciaDeModulo } from "../utils/guardifyReports/registry";
import { markInternalRequest } from "../utils/internalRequests";
import { prisma } from "../utils/prismaClient";
import { createReportPrismaClient, createReportServiceRequest } from "../utils/reportDynamicPrisma";

const host = (u: string | undefined): string => { try { return new URL(String(u)).host; } catch { return "(no definida)"; } };

async function correr(): Promise<number> {
    const { main, esLocal } = (await import(pathToFileURL(path.resolve(__dirname, "probarBitacora253.mjs")).href)) as any;
    const servidor = String(process.env.SERVER_URL ?? "").trim();
    if (!esLocal(servidor)) {
        console.error(`SERVER_URL (${host(servidor)}) no es local: este script solo corre contra la API dinámica local, conectada a la base de pruebas.`);
        return 2;
    }
    if (!process.env.DATABASE_URL || !String(process.env.MOBILE_ACCESS_TOKEN ?? "").trim()) {
        console.error("Faltan DATABASE_URL o MOBILE_ACCESS_TOKEN en el entorno (usa --env-file=.env).");
        return 2;
    }
    console.log(`Lectura en proceso. Base espejo: ${host(process.env.DATABASE_URL)} · API dinámica: ${host(servidor)}`);

    // Llave inventada para esta corrida: el manejador de reportes la exige, pero aquí no sale de este proceso.
    const llave = crypto.randomBytes(24).toString("hex");
    const env = { GUARDIFY_REPORTS_API_KEY: llave };
    const req = createReportServiceRequest();
    markInternalRequest(req); // las lecturas a la API dinámica van con el token móvil del servidor, como en la API de acciones
    const db = createReportPrismaClient(req);
    const cabecera = { authorization: `Bearer ${llave}` };
    // El manejador escribe una línea de registro por petición: se silencia para que el informe sea lo único que se ve.
    const callado = async <T>(f: () => Promise<T>): Promise<T> => {
        const log = console.log;
        console.log = () => undefined;
        try { return await f(); } finally { console.log = log; }
    };

    const leer = async (modulo: string, { from, to, scope }: { from: string; to: string; scope: string | null }) => {
        const rows: any[] = [];
        let ms = 0;
        for (let page = 1; page <= 60; page++) {
            const q = new URLSearchParams({ from, to, page: String(page), pageSize: "1000", ...(scope ? { scope } : {}) });
            const t0 = Date.now();
            const res = await callado(() => handleGuardifyReport(new Request(`http://local/api/guardify/reports/${modulo}?${q}`, { headers: cabecera }), modulo, "rows", { registry: GUARDIFY_REPORT_MODULES, getDb: () => db, env }));
            ms += Date.now() - t0;
            if (!res.ok) return { ok: false, status: res.status, rows: [], ms };
            const body: any = await res.json();
            rows.push(...(body.rows ?? []));
            if (rows.length >= Number(body.total ?? rows.length) || !(body.rows ?? []).length) break;
        }
        return { ok: true, status: 200, rows, ms };
    };
    const leerEvidencia = async (tabla: string, id: number) => {
        const res = await handleEvidenceVerification(new Request(`http://local/api/guardify/evidence?report=bitacora_puesto&tabla=${encodeURIComponent(tabla)}&registro_id=${id}`, { headers: cabecera }), { db: db as any, env, tablasDeModulo: tablasDeEvidenciaDeModulo });
        return res.ok ? ((await res.json()) as any).rows ?? [] : null;
    };
    return main(process.argv.slice(2), { leer, leerEvidencia });
}

correr()
    .then(async (codigo) => { await prisma.$disconnect(); process.exit(codigo); })
    .catch(async (e) => { console.error(e instanceof Error ? e.message : e); await prisma.$disconnect().catch(() => undefined); process.exit(2); });
