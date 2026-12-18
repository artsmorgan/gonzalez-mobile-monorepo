import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONFIG_PNC_DEFECTO } from "../../pnc/reglas";
import type { PncAutoDeps } from "../../pnc/crearPncAutomatico";
import { simularSupervisionFueraDeFrecuencia, type SupervisionDeps } from "../../pnc/supervisionFrecuencia";
import { buildEjecucionesSinTurnoRows } from "./ejecucionesSinTurno";
import { buildFrecuenciasRows } from "./frecuenciasSupervision";
import { buildPuestosSinFrecuenciaRows } from "./puestosSinFrecuencia";

const d = (s: string) => new Date(`${s}Z`);
/** Cada tabla devuelve sus filas filtradas por `id in` o por `where` simple; las que no se definen salen vacías. */
const fakeDb = (tablas: Record<string, any[]>) =>
    new Proxy({}, {
        get: (_t, tabla: string) => ({
            findMany: async (a: any = {}) => {
                const filas = tablas[tabla] ?? [];
                const w = a.where ?? {};
                return filas.filter((f) => Object.entries(w).every(([k, v]: [string, any]) => (v && typeof v === "object" && Array.isArray(v.in) ? v.in.includes(f[k]) : true)));
            },
        }),
    }) as any;

const ESTRUCTURA = {
    e_estructura_puesto: [
        { id: 40, codigo: "P40", nombre: "Recepción", sucursal_id: 30 },
        { id: 41, codigo: "P41", nombre: "Garita", sucursal_id: 30 },
        { id: 42, codigo: "P42", nombre: "Bodega", sucursal_id: 31 },
    ],
    e_estructura_sucursal: [{ id: 30, nro_sucursal: "S30", nombre: "Sede", contrato_id: 20 }, { id: 31, nro_sucursal: "S31", nombre: "Otra", contrato_id: 21 }],
    e_estructura_contrato: [{ id: 20, nro_contrato: "C20", nombre: "Contrato 20", cliente_id: 5, empresa_id: 1, division_id: 9 }, { id: 21, nro_contrato: "C21", nombre: "Contrato 21", cliente_id: 5, empresa_id: 1, division_id: 9 }],
};

describe("#235 · reportes de la configuración de supervisión", () => {
    it("frecuencias_supervision lista cada regla con su referencia y a cuántos puestos alcanza", async () => {
        const db = fakeDb({
            ...ESTRUCTURA,
            n_frecuencia_supervision: [
                { id: 1, nivel: "contrato", referencia_id: 20, periodo: "semanal", cantidad: 2, tolerancia: 0, activo: true },
                { id: 2, nivel: "puesto", referencia_id: 42, periodo: "mensual", cantidad: 1, tolerancia: 1, activo: false },
                { id: 3, nivel: "sucursal", referencia_id: 30, periodo: "diario", cantidad: 1, tolerancia: 0, activo: true }, // mal cargada
            ],
        });
        const rows = await buildFrecuenciasRows(db);
        assert.equal(rows.length, 3);
        const c = rows.find((r) => r.id === 1)!;
        assert.deepEqual([c.nivel, c.referencia, c.periodo, c.cantidad, c.activo, c.valida], ["Contrato", "C20 - Contrato 20", "Semanal", 2, "Sí", "Sí"]);
        assert.equal(rows.find((r) => r.id === 2)!.activo, "No");
        assert.equal(rows.find((r) => r.id === 3)!.valida, "No"); // periodo inexistente
        assert.equal(rows.find((r) => r.id === 3)!.puestos_alcanzados, null);
    });

    it("puestos_sin_frecuencia lista los puestos activos a los que no les aplica ninguna regla y cuenta sus supervisiones", async () => {
        const db = fakeDb({
            ...ESTRUCTURA,
            n_frecuencia_supervision: [{ id: 1, nivel: "contrato", referencia_id: 20, periodo: "semanal", cantidad: 2, tolerancia: 0, activo: true }],
            c_checklist_supervision: [{ puesto_id: 42 }, { puesto_id: 42 }],
        });
        const rows = await buildPuestosSinFrecuenciaRows(db, "2026-11-01", "2026-12-01", null);
        // P40 y P41 (contrato 20) tienen regla; P42 (contrato 21) no.
        assert.deepEqual(rows.map((r) => [r.puesto, r.supervisiones_periodo, r.motivo]), [["P42 - Bodega", 2, "Ninguna regla le aplica"]]);
        // Sin reglas cargadas todos salen, con ese motivo.
        const sinReglas = await buildPuestosSinFrecuenciaRows(fakeDb({ ...ESTRUCTURA }), "2026-11-01", "2026-12-01", null);
        assert.equal(sinReglas.length, 3);
        assert.equal(sinReglas[0]!.motivo, "No hay reglas cargadas");
        // El alcance deja solo lo pedido.
        assert.equal((await buildPuestosSinFrecuenciaRows(fakeDb({ ...ESTRUCTURA }), "2026-11-01", "2026-12-01", [{ nivel: "contrato", id: 21 }])).length, 1);
    });
});

describe("#238 · ejecuciones de actividades sin turno", () => {
    it("por actividad y puesto, cuántas marcadas traen turno y cuántas no", async () => {
        const db = fakeDb({
            ...ESTRUCTURA,
            e_actividades_puesto_plaza: [
                { id: 1, actividad_puesto_id: 100, marca_id: null, updated_at: d("2026-11-10T08:00:00") },
                { id: 2, actividad_puesto_id: 100, marca_id: null, updated_at: d("2026-11-11T08:00:00") },
                { id: 3, actividad_puesto_id: 100, marca_id: 55, updated_at: d("2026-11-12T08:00:00") },
                { id: 4, actividad_puesto_id: 101, marca_id: 56, updated_at: d("2026-11-12T09:00:00") },
            ],
            e_actividades_puesto: [{ id: 100, puesto_id: 40, actividad_id: 1 }, { id: 101, puesto_id: 42, actividad_id: 2 }],
            e_actividades: [{ id: 1, nombre_actividad: "Ronda de baños", tipo_formulario: null }, { id: 2, nombre_actividad: "Incidentes", tipo_formulario: "incidentes" }],
        });
        const rows = await buildEjecucionesSinTurnoRows(db, "2026-11-01", "2026-12-01", null);
        assert.deepEqual(rows.map((r) => [r.actividad, r.marcadas, r.con_turno, r.sin_turno, r.porcentaje_con_turno]), [["Ronda de baños", 3, 1, 2, 33.3], ["Incidentes", 1, 1, 0, 100]]);
        assert.equal(rows[0]!.ultima_marcada, "2026-11-12T08:00:00");
        assert.equal((await buildEjecucionesSinTurnoRows(db, "2026-11-01", "2026-12-01", [{ nivel: "contrato", id: 21 }])).length, 1);
    });
});

describe("#237 · simulación de «Supervisión fuera de frecuencia»", () => {
    const pncDeps = (abierto = false) => {
        const creados: unknown[] = [];
        const avisos: unknown[] = [];
        const d: PncAutoDeps = {
            hoy: () => "2026-12-02",
            ubicacionDePuesto: async () => ({ cliente: 1, corpo: 2, empresa: 3, division: 4, contrato: 5 }),
            buscarAbierto: async () => (abierto ? { id: 77 } : null),
            buscarPorClave: async () => null,
            crear: async (data) => { creados.push(data); return { id: 1 }; },
            config: async () => CONFIG_PNC_DEFECTO,
            notificar: async (a) => { avisos.push(a); },
            registrarError: () => {},
        };
        return { d, creados, avisos };
    };
    const supDeps = (activo: boolean): SupervisionDeps => ({
        config: async () => ({ activo, exceso: false }),
        hoy: () => "2026-12-02",
        reglas: async () => [{ id: 1, nivel: "contrato", referencia_id: 20, periodo: "semanal", cantidad: 2, tolerancia: 0 }],
        cumplimiento: async (reglas, p) => [{
            puestoId: 40, hier: { puesto: 40 }, regla: reglas[0]!,
            periodo: { periodo: "semanal", desde: "2026-11-23", fin: "2026-11-29", hasta: "2026-11-30" },
            cumplimiento: { esperadas: 2, realizadas: 0, cumplidas: 0, faltantes: 2, excedentes: 0, estado: "Incompleto" },
        }].filter(() => p.hoy > "2026-11-29"),
        textos: async () => () => ({ puesto: "P40 - Recepción", contrato: "C20 - Contrato 20" }),
    });

    it("con la regla APAGADA en la configuración, la simulación igual dice qué crearía, sin crear ni avisar", async () => {
        const { d, creados, avisos } = pncDeps();
        const r = await simularSupervisionFueraDeFrecuencia(d, supDeps(false));
        assert.deepEqual([r.simulacion, r.activoEnConfiguracion, r.activo, r.revisados, r.creados], [true, false, true, 1, 1]);
        assert.equal(creados.length, 0, "no crea ningún PNC");
        assert.equal(avisos.length, 0, "no avisa a nadie");
        assert.equal(r.detalle[0]!.motivo, "faltan");
    });

    it("un PNC que ya está abierto sale como duplicado, no como nuevo", async () => {
        const r = await simularSupervisionFueraDeFrecuencia(pncDeps(true).d, supDeps(true));
        assert.deepEqual([r.creados, r.duplicados], [0, 1]);
    });
});

describe("documentación y registro de lo nuevo (#235, #237, #238, #242)", () => {
    it("los reportes, la simulación y la carga están registrados y documentados", async () => {
        const fs = await import("node:fs");
        const path = await import("node:path");
        const server = path.resolve(__dirname, "../../..");
        const reportes = fs.readFileSync(path.join(server, "docs/guardify-reports-api.md"), "utf8");
        for (const t of ["frecuencias_supervision", "puestos_sin_frecuencia", "ejecuciones_sin_turno", "/api/pnc-automatico/simulacion-supervision"]) assert.ok(reportes.includes(t), t);
        assert.ok(fs.readFileSync(path.join(server, "docs/guardify-actions-api.md"), "utf8").includes("imports/frecuencias-supervision"));
        const { GUARDIFY_REPORT_MODULES } = await import("../registry");
        for (const id of ["frecuencias_supervision", "puestos_sin_frecuencia", "ejecuciones_sin_turno"]) assert.ok(GUARDIFY_REPORT_MODULES[id], id);
        assert.ok(fs.existsSync(path.resolve(server, "../../docs/planillas/contrato-api-planillas.md")), "contrato de Planillas (#242)");
        assert.match(fs.readFileSync(path.join(server, "app/api/pnc-automatico/simulacion-supervision/route.ts"), "utf8"), /verifyPncRevisionKey\(req\.headers\)/);
    });
});
