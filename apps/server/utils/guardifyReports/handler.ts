import { verifyGuardifyApiKey } from "./auth";
import { aggregateRows, parseSpec } from "./aggregate";
import { ParamError, ReportUnavailableError, ScopeUnsupportedError, UnsupportedFilterError } from "./errors";
import { applyFilters, applyListing, distinctValues, hasColumn, ListingError, MAX_OPTIONS_LIMIT, type OutRow } from "./listing";
import { parseReportParams, type ReportParams } from "./params";
import type { GuardifyReportModule } from "./types";

export type HandlerDeps = {
    registry: Record<string, GuardifyReportModule>;
    getDb: () => any;
    env?: Record<string, string | undefined>;
    /** Reloj inyectable (pruebas). */
    now?: () => number;
};

// Cada página, cada orden y cada página de una exportación vuelven a pedir el mismo conjunto de filas: se reutiliza unos
// segundos para no repetir una consulta de hasta 50 000 filas a la base. Pocas entradas y vida corta (memoria y datos frescos).
const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 4;
const cache = new Map<string, { at: number; rows: OutRow[] }>();
export const clearGuardifyReportCache = () => cache.clear();

/** Las filas del periodo y el alcance, con la caché de unos segundos (las comparten la tabla, las opciones y los formularios). */
export async function loadRowsCached(mod: GuardifyReportModule, p: ReportParams, deps: { getDb: () => any; now?: () => number }): Promise<OutRow[]> {
    const now = (deps.now ?? Date.now)();
    const ck = JSON.stringify([mod.id, p.from, p.to, p.scope]);
    let hit = cache.get(ck);
    if (!hit || now - hit.at > CACHE_TTL_MS) {
        hit = { at: now, rows: await mod.load(deps.getDb(), p) };
        cache.delete(ck);
        cache.set(ck, hit);
        while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    }
    return hit.rows;
}

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/**
 * API de reportes para Guardify (solo lectura, de servidor a servidor).
 *   GET /api/guardify/reports/{modulo}?from&to&page&pageSize&sort&dir&q&f.<col>=…&scope=nivel:id,…  → { rows, total }
 *   GET /api/guardify/reports/{modulo}/options?dimension=<col>&from&to&scope&q&limit&f.<col>…       → { values }
 * Filtros (protocolo v2): `f.<col>` o `f.<col>.<op>` (eq, in, ge, lt, le, tge, tle, contains); ver docs/guardify-reports-api.md.
 */
export async function handleGuardifyReport(req: Request, modulo: string, kind: "rows" | "options" | "aggregate", deps: HandlerDeps): Promise<Response> {
    const started = Date.now();
    const log = (status: number, extra: Record<string, unknown> = {}, user: string | null = null) =>
        console.log(JSON.stringify({ level: "info", msg: "guardify_report", modulo, kind, status, ms: Date.now() - started, user, ...extra }));

    const auth = verifyGuardifyApiKey(req.headers, deps.env);
    if (!auth.ok) {
        log(auth.status);
        return json({ error: auth.error, message: auth.message }, auth.status);
    }
    const mod = deps.registry[modulo];
    if (!mod) {
        log(404, {}, auth.user);
        return json({ error: "report_not_found", message: `No existe el reporte «${modulo}».` }, 404);
    }
    try {
        const sp = new URL(req.url).searchParams;
        const p = parseReportParams(sp);
        const dimension = sp.get("dimension") ?? "";
        if (p.scope !== null && !mod.supportsScope) throw new ScopeUnsupportedError();

        // `?debug=1` (solo la tabla): explica por qué un periodo o una plaza no genera filas. Mismo acceso con llave; no cambia ningún dato.
        if (kind === "rows" && sp.get("debug") === "1" && mod.diagnose) {
            const filtroPlaza = p.filters.find((f) => f.col === "plaza_id" && f.op === "eq");
            const plazaId = filtroPlaza ? Number(filtroPlaza.values[0]) : NaN;
            log(200, { debug: true }, auth.user);
            return json({ debug: await mod.diagnose(deps.getDb(), p, Number.isFinite(plazaId) ? plazaId : null) });
        }
        const all = await loadRowsCached(mod, p, deps);
        if (kind === "options") {
            // La dimensión debe ser una columna de las filas (sin filas no hay nada que validar).
            if (!/^[a-z][a-z0-9_]*$/.test(dimension) || !hasColumn(all, dimension)) throw new UnsupportedFilterError(`«${dimension}» no es una columna de este reporte.`);
            // Filtros dinámicos pero independientes: se aplican todos menos los de la propia dimensión.
            const others = applyFilters(all, p.filters.filter((f) => f.col !== dimension));
            const limit = Math.min(MAX_OPTIONS_LIMIT, Math.max(1, Math.floor(Number(sp.get("limit"))) || MAX_OPTIONS_LIMIT));
            log(200, { rows: all.length }, auth.user);
            return json({ values: distinctValues(others, dimension, { q: p.q, limit }) });
        }
        if (kind === "aggregate") {
            // Mismas filas y filtros que la tabla (búsqueda incluida), sin paginar: Guardify pide los números de los widgets.
            const spec = parseSpec(sp.get("spec"));
            const filtered = applyListing(all, { q: p.q, searchKeys: mod.searchKeys, filters: p.filters, sort: null, dir: "desc", defaultSort: mod.defaultSort, page: 1, pageSize: Number.MAX_SAFE_INTEGER }).rows;
            const agg = aggregateRows(filtered, spec);
            log(200, { rows: filtered.length, widgets: spec.length }, auth.user);
            return json(agg);
        }
        const out = applyListing(all, { q: p.q, searchKeys: mod.searchKeys, filters: p.filters, sort: p.sort, dir: p.dir, defaultSort: mod.defaultSort, page: p.page, pageSize: p.pageSize });
        log(200, { rows: out.rows.length, total: out.total, scoped: p.scope !== null }, auth.user);
        return json(out);
    } catch (e) {
        if (e instanceof UnsupportedFilterError) {
            log(400, {}, auth.user);
            return json({ error: "unsupported_filter", message: e.message }, 400);
        }
        if (e instanceof ParamError || e instanceof ListingError) {
            log(400, {}, auth.user);
            return json({ error: "bad_request", message: e.message }, 400);
        }
        if (e instanceof ReportUnavailableError) {
            log(501, {}, auth.user);
            return json({ error: "report_unavailable", message: e.message }, 501);
        }
        if (e instanceof ScopeUnsupportedError) {
            log(403, {}, auth.user);
            return json({ error: "scope_unsupported", message: e.message }, 403);
        }
        console.error(JSON.stringify({ level: "error", msg: "guardify_report_failed", modulo, kind, error: String(e) }));
        return json({ error: "internal", message: "No se pudo generar el reporte.", detail: String(e).slice(0, 400) }, 500);
    }
}
