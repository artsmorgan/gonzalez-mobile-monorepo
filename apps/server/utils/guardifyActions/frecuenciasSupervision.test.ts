import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cargarFrecuenciasSupervision, parseFilaFrecuencia, planificarCargaFrecuencias } from "./frecuenciasSupervision";

type Llamada = { action: string; table?: string; data?: any; where?: any };
function fakeEnv(existentes: any[] = [], estructura: { puestos?: any[]; sucursales?: any[]; contratos?: any[] } = {}) {
    const llamadas: Llamada[] = [];
    const reportes: string[] = [];
    const tabla = (filas: Record<string, number>[]) => ({ findMany: async (a: any) => filas.filter((f) => Object.entries(a.where).every(([k, v]: [string, any]) => (v === null ? (f as any)[k] == null : v?.in ? v.in.includes((f as any)[k]) : true))) });
    const env: any = {
        prisma: {
            e_estructura_puesto: tabla((estructura.puestos ?? [{ id: 40, codigo: "P40" }, { id: 41, codigo: "P41" }]) as any),
            e_estructura_sucursal: tabla((estructura.sucursales ?? [{ id: 30, nro_sucursal: "S30" }]) as any),
            e_estructura_contrato: tabla((estructura.contratos ?? [{ id: 20, nro_contrato: "C20" }]) as any),
        },
        call: async (a: Llamada) => {
            llamadas.push(a);
            if (a.action === "GET") return existentes;
            return { id: 99 };
        },
        report: async (_s: number, m: string) => { reportes.push(m); },
        nowIso: () => "2026-12-02T10:00:00.000Z",
    };
    return { env, llamadas, reportes };
}

describe("#235 y #237 · carga masiva de frecuencias de supervisión", () => {
    it("valida cada columna con su motivo", () => {
        const mal = (r: any) => (parseFilaFrecuencia(r) as any).motivo as string;
        assert.match(mal({ nivel: "zona", codigo: "x", periodo: "semanal", cantidad: 1 }), /nivel/);
        assert.match(mal({ nivel: "contrato", codigo: "", periodo: "semanal", cantidad: 1 }), /código/);
        assert.match(mal({ nivel: "contrato", codigo: "C20", periodo: "diario", cantidad: 1 }), /periodo/);
        assert.match(mal({ nivel: "contrato", codigo: "C20", periodo: "semanal", cantidad: 0 }), /cantidad/);
        assert.match(mal({ nivel: "contrato", codigo: "C20", periodo: "semanal", cantidad: 2, tolerancia: 3 }), /tolerancia/);
        assert.match(mal({ nivel: "contrato", codigo: "C20", periodo: "semanal", cantidad: 2, activo: "quizá" }), /activo/);
        const ok = parseFilaFrecuencia({ nivel: " Contrato ", codigo: "C20", periodo: "Mensual", cantidad: "4", tolerancia: "1", activo: "No" });
        assert.deepEqual(ok, { ok: true, fila: { nivel: "contrato", codigo: "C20", periodo: "mensual", cantidad: 4, tolerancia: 1, activo: false } });
        assert.equal((parseFilaFrecuencia({ nivel: "puesto", codigo: "P40", periodo: "semanal", cantidad: 1 }) as any).fila.activo, true);
    });

    it("un código que no existe o una regla repetida con datos distintos rechazan toda la carga, fila por fila", async () => {
        const { env } = fakeEnv();
        const plan = await planificarCargaFrecuencias(env, [
            { nivel: "puesto", codigo: "P40", periodo: "semanal", cantidad: 1 },
            { nivel: "puesto", codigo: "NO-EXISTE", periodo: "semanal", cantidad: 1 },
            { nivel: "puesto", codigo: "P40", periodo: "semanal", cantidad: 2 },
        ]);
        assert.equal(plan.kind, "invalid");
        if (plan.kind !== "invalid") return;
        assert.deepEqual(plan.filas.map((f) => f.estado), ["omitida", "error", "error"]);
        assert.match(plan.filas[1]!.motivo!, /No existe el puesto con código «NO-EXISTE»/);
        assert.match(plan.filas[2]!.motivo!, /ya viene en la fila 1 con datos distintos/);
    });

    it("un código compartido por varios contratos o sucursales es ambiguo: se rechaza la fila (antes caía en el último)", async () => {
        const marco = "2018LN-000007-0009100001";
        const { env, llamadas } = fakeEnv([], {
            contratos: [{ id: 20, nro_contrato: "C20" }, { id: 21, nro_contrato: marco }, { id: 22, nro_contrato: marco }, { id: 23, nro_contrato: marco }],
            sucursales: [{ id: 30, nro_sucursal: "S30" }, { id: 31, nro_sucursal: "S-REP" }, { id: 32, nro_sucursal: "S-REP" }],
        });
        const plan = await planificarCargaFrecuencias(env, [
            { nivel: "contrato", codigo: marco, periodo: "semanal", cantidad: 1 },
            { nivel: "contrato", codigo: "C20", periodo: "semanal", cantidad: 1 }, // código único: sigue valiendo
            { nivel: "sucursal", codigo: "S-REP", periodo: "semanal", cantidad: 1 },
            { nivel: "sucursal", codigo: "S30", periodo: "semanal", cantidad: 1 },
        ]);
        assert.equal(plan.kind, "invalid");
        if (plan.kind !== "invalid") return;
        assert.deepEqual(plan.filas.map((f) => f.estado), ["error", "omitida", "error", "omitida"]);
        assert.match(plan.filas[0]!.motivo!, /corresponde a 3 contratos: es ambiguo/);
        assert.match(plan.filas[0]!.motivo!, /sucursal o el código del puesto/);
        assert.match(plan.filas[2]!.motivo!, /corresponde a 2 sucursales: es ambiguo/);
        assert.equal(llamadas.some((l) => l.action !== "GET"), false, "no se escribe nada");
    });

    it("las estructuras eliminadas no cuentan para decidir si un código es ambiguo", async () => {
        const { env } = fakeEnv([], { contratos: [{ id: 20, nro_contrato: "C20" }, { id: 21, nro_contrato: "C20", deleted: "2026-01-01" }] });
        const plan = await planificarCargaFrecuencias(env, [{ nivel: "contrato", codigo: "C20", periodo: "semanal", cantidad: 1 }]);
        assert.equal(plan.kind, "ok");
        if (plan.kind !== "ok") return;
        assert.equal(plan.acciones[0]!.referenciaId, 20);
    });

    it("validar no escribe; aplicar crea las nuevas, actualiza las que cambiaron y omite las iguales", async () => {
        const existentes = [
            { id: 7, nivel: "contrato", referencia_id: 20, periodo: "semanal", cantidad: 1, tolerancia: 0, activo: true },
            { id: 8, nivel: "sucursal", referencia_id: 30, periodo: "mensual", cantidad: 4, tolerancia: 1, activo: true },
        ];
        const filas = [
            { nivel: "contrato", codigo: "C20", periodo: "semanal", cantidad: 2 }, // cambió: se actualiza
            { nivel: "sucursal", codigo: "S30", periodo: "mensual", cantidad: 4, tolerancia: 1 }, // igual: se omite
            { nivel: "puesto", codigo: "P41", periodo: "semanal", cantidad: 1 }, // nueva
            { nivel: "puesto", codigo: "P41", periodo: "semanal", cantidad: 1 }, // repetida igual
        ];
        const validar = fakeEnv(existentes);
        const v = await cargarFrecuenciasSupervision(validar.env, { filas, modo: "validar", actorId: 5 });
        assert.equal(v.ok, true);
        if (!v.ok) return;
        assert.deepEqual(v.body.reglas, { creadas: 1, actualizadas: 1 });
        assert.deepEqual(v.body.filas.map((f) => f.estado), ["creada", "omitida", "creada", "omitida"]);
        assert.match(v.body.filas[0]!.motivo!, /Se actualizó la regla existente \(antes: 1 semanal/);
        assert.equal(validar.llamadas.some((l) => l.action !== "GET"), false, "validar no escribe nada");

        const aplicar = fakeEnv(existentes);
        const a = await cargarFrecuenciasSupervision(aplicar.env, { filas, modo: "aplicar", actorId: 5 });
        assert.equal(a.ok, true);
        const escrituras = aplicar.llamadas.filter((l) => l.action !== "GET");
        assert.deepEqual(escrituras.map((l) => l.action), ["UPDATE", "POST"]);
        assert.deepEqual(escrituras[0]!.where, { id: 7 });
        assert.equal(escrituras[0]!.data.cantidad, 2);
        assert.deepEqual([escrituras[1]!.data.nivel, escrituras[1]!.data.referencia_id, escrituras[1]!.data.created_by], ["puesto", 41, "5"]);
    });

    it("el tipo de carga está en el manejador", async () => {
        const { IMPORT_TIPOS } = await import("./handler");
        assert.ok((IMPORT_TIPOS as readonly string[]).includes("frecuencias-supervision"));
    });
});
