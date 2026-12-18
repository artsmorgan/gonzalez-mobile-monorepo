import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBitacoraRows, cargarEventos } from "./bitacoraPuesto";
import { puestosDelAlcance } from "../scope";

/**
 * #253, bloques 3 y 4: la bitácora filtra por PUESTO al leer (antes cargaba el día de toda la empresa, con tope de 20 000 filas por fuente, y filtraba después)
 * y las actividades se ubican por `marcada_at`, no por `updated_at`.
 */

const d = (s: string) => new Date(`${s}Z`);

const valor = (v: unknown) => (v instanceof Date ? v.getTime() : v);
/** ¿La fila cumple el `where` de Prisma? Soporta igualdad, `in`, `gte`, `lt`, `OR` y `null`. */
function cumple(fila: any, where: any): boolean {
    if (!where) return true;
    return Object.entries(where).every(([k, c]: [string, any]) => {
        if (k === "OR") return (c as any[]).some((w) => cumple(fila, w));
        const v = fila[k];
        if (c === null) return v == null;
        if (c instanceof Date || typeof c !== "object") return valor(v) === valor(c);
        if ("in" in c && !(c.in as unknown[]).map(valor).includes(valor(v))) return false;
        if ("gte" in c && !(v != null && valor(v)! >= valor(c.gte)!)) return false;
        if ("lt" in c && !(v != null && valor(v)! < valor(c.lt)!)) return false;
        return true;
    });
}

type Llamada = { tabla: string; args: any };
/** Base de prueba que aplica `where` y `take` como la real y guarda cada lectura. */
function baseDePrueba(tablas: Record<string, any[]>) {
    const llamadas: Llamada[] = [];
    const db = new Proxy({}, {
        get: (_t, tabla: string) => ({
            findMany: async (args: any = {}) => {
                llamadas.push({ tabla, args });
                const filas = (tablas[tabla] ?? []).filter((f) => cumple(f, args.where));
                return args.take ? filas.slice(0, args.take) : filas;
            },
        }),
    }) as any;
    return { db, llamadas };
}

/** Dos contratos: el contrato 1 tiene los puestos 40 y 41 (sucursal 10); el contrato 2 tiene el puesto 50 (sucursal 20). */
const estructura = {
    e_estructura_puesto: [{ id: 40, sucursal_id: 10 }, { id: 41, sucursal_id: 10 }, { id: 50, sucursal_id: 20 }],
    e_estructura_sucursal: [{ id: 10, contrato_id: 1 }, { id: 20, contrato_id: 2 }],
    e_estructura_contrato: [{ id: 1, cliente_id: 7, empresa_id: 3, division_id: 5 }, { id: 2, cliente_id: 8, empresa_id: 3, division_id: 6 }],
};

describe("#253 puestos de un alcance", () => {
    it("convierte cada nivel del alcance en la lista de puestos que contiene", async () => {
        const { db } = baseDePrueba(estructura);
        assert.deepEqual((await puestosDelAlcance(db, [{ nivel: "puesto", id: 50 }])).sort(), [50]);
        assert.deepEqual((await puestosDelAlcance(db, [{ nivel: "corpo", id: 10 }])).sort(), [40, 41]);
        assert.deepEqual((await puestosDelAlcance(db, [{ nivel: "contrato", id: 2 }])).sort(), [50]);
        assert.deepEqual((await puestosDelAlcance(db, [{ nivel: "cliente", id: 7 }])).sort(), [40, 41]);
        assert.deepEqual((await puestosDelAlcance(db, [{ nivel: "division", id: 6 }])).sort(), [50]);
        assert.deepEqual((await puestosDelAlcance(db, [{ nivel: "empresa", id: 3 }])).sort(), [40, 41, 50]);
    });

    it("une los nodos sin repetir puestos, y un alcance vacío o sin puestos no da ninguno", async () => {
        const { db } = baseDePrueba(estructura);
        assert.deepEqual((await puestosDelAlcance(db, [{ nivel: "contrato", id: 1 }, { nivel: "puesto", id: 40 }, { nivel: "puesto", id: 50 }])).sort(), [40, 41, 50]);
        assert.deepEqual(await puestosDelAlcance(db, []), []);
        assert.deepEqual(await puestosDelAlcance(db, [{ nivel: "contrato", id: 999 }]), []);
    });
});

describe("#253 la bitácora filtra por puesto al leer", () => {
    const datos = () => ({
        ...estructura,
        c_puesto_notas: [
            { id: 1, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:00:00"), titulo: "Del puesto 40", relevancia: "Alta" },
            { id: 2, isActive: true, puesto_id: 50, created_at: d("2026-12-01T09:10:00"), titulo: "Del puesto 50", relevancia: "Alta" },
        ],
        c_incidente: [
            { id: 3, isActive: true, puesto_id: 41, created_at: d("2026-12-01T10:00:00"), nombre_responsable: "Ana", descripcion: "Del puesto 41", estado: true },
            { id: 4, isActive: true, puesto_id: 50, created_at: d("2026-12-01T10:10:00"), nombre_responsable: "Beto", descripcion: "Del puesto 50", estado: true },
        ],
        c_marca_dia: [
            { id: 5, puesto_id: 40, fecha: d("2026-12-01T00:00:00"), hora_inicio: d("2026-12-01T06:00:00"), hora_fin: d("2026-12-01T14:00:00"), tipo_turno: "D", empleadoFijo_id: 9 },
            { id: 6, puesto_id: 50, fecha: d("2026-12-01T00:00:00"), hora_inicio: d("2026-12-01T06:00:00"), hora_fin: d("2026-12-01T14:00:00"), tipo_turno: "D", empleadoFijo_id: 9 },
        ],
        e_llave: [{ id: 4, puesto_id: 40, numero_llave: "L-1" }, { id: 5, puesto_id: 50, numero_llave: "L-2" }],
        e_movimiento_llave: [
            { id: 8, llave_id: 4, fecha: d("2026-12-01T00:00:00"), hora: d("1970-01-01T11:00:00"), nombre_persona_entrega: "Luis", nombre_persona_recibe: "Rosa" },
            { id: 9, llave_id: 5, fecha: d("2026-12-01T00:00:00"), hora: d("1970-01-01T11:30:00"), nombre_persona_entrega: "Eva", nombre_persona_recibe: "Tito" },
        ],
        e_actividades_puesto: [{ id: 100, puesto_id: 40, actividad_id: 1 }, { id: 101, puesto_id: 50, actividad_id: 1 }],
        e_actividades: [{ id: 1, nombre_actividad: "Ronda", tipo_formulario: null }],
        e_actividades_puesto_plaza: [
            { id: 11, actividad_puesto_id: 100, marcada: true, marcada_at: d("2026-12-01T12:00:00"), updated_at: d("2026-12-01T12:00:00"), marcada_por: 9 },
            { id: 12, actividad_puesto_id: 101, marcada: true, marcada_at: d("2026-12-01T12:10:00"), updated_at: d("2026-12-01T12:10:00"), marcada_por: 9 },
        ],
    });
    const claves = (rows: { tabla?: unknown; registro_id?: unknown }[]) => rows.map((r) => `${r.tabla}#${r.registro_id}`).sort();

    it("con un puesto, cada fuente recibe el filtro de ese puesto en la consulta", async () => {
        const { db, llamadas } = baseDePrueba(datos());
        await buildBitacoraRows(db, "2026-12-01", "2026-12-02", [{ nivel: "puesto", id: 40 }]);
        const de = (tabla: string) => llamadas.filter((l) => l.tabla === tabla);
        for (const tabla of ["c_puesto_notas", "c_incidente", "c_marca_dia", "e_llave", "e_actividades_puesto"]) {
            assert.ok(de(tabla).length > 0, `no se leyó ${tabla}`);
            for (const l of de(tabla)) assert.deepEqual(l.args.where.puesto_id, { in: [40] }, `${tabla} se leyó sin filtrar por puesto`);
        }
        // Los movimientos de llaves y las actividades marcadas no tienen puesto propio: se filtran por la llave o la actividad del puesto.
        for (const l of de("e_movimiento_llave")) assert.deepEqual(l.args.where.llave_id, { in: [4] });
        // (Las otras lecturas de esa tabla son del cálculo de cumplimiento: la vigencia y las ejecuciones por turno, que ya van por marca.)
        const cumplidas = de("e_actividades_puesto_plaza").filter((l) => l.args.where.marcada === true && !("marca_id" in l.args.where));
        assert.ok(cumplidas.length > 0);
        for (const l of cumplidas) assert.deepEqual(l.args.where.actividad_puesto_id, { in: [100] });
    });

    it("da las mismas filas que filtrar después, y en el mismo orden", async () => {
        const { db } = baseDePrueba(datos());
        const todas = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        const delPuesto40 = ["c_puesto_notas#1", "c_marca_dia#5", "e_movimiento_llave#8", "e_actividades_puesto_plaza#11"];
        const esperadas = todas.filter((r) => delPuesto40.includes(`${r.tabla}#${r.registro_id}`));
        assert.equal(esperadas.length, 4, "una novedad, un turno, un movimiento de llave y una actividad");
        const filtradas = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", [{ nivel: "puesto", id: 40 }]);
        assert.deepEqual(filtradas.map((r) => r.id), esperadas.map((r) => r.id));
        // Un contrato con dos puestos trae los de ambos y ninguno del otro contrato.
        const delContrato1 = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", [{ nivel: "contrato", id: 1 }]);
        assert.deepEqual(claves(delContrato1), claves([...esperadas, { tabla: "c_incidente", registro_id: 3 }]));
    });

    it("un alcance sin puestos no lee ninguna fuente", async () => {
        const { db, llamadas } = baseDePrueba(datos());
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", [{ nivel: "contrato", id: 999 }]);
        assert.deepEqual(rows, []);
        assert.equal(llamadas.some((l) => l.tabla === "c_puesto_notas" || l.tabla === "c_marca_dia"), false);
    });

    it("sin alcance (toda la empresa) sigue leyendo sin filtro de puesto", async () => {
        const { db, llamadas } = baseDePrueba(datos());
        await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        assert.equal(llamadas.find((l) => l.tabla === "c_puesto_notas")!.args.where.puesto_id, undefined);
    });

    it("el tope de 20 000 filas por fuente ya no deja fuera los eventos del puesto", async () => {
        const otros = Array.from({ length: 20000 }, (_, i) => ({ id: 1000 + i, isActive: true, puesto_id: 50, created_at: d("2026-12-01T08:00:00"), titulo: "Otro puesto", relevancia: "Baja" }));
        const nuestra = { id: 99999, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:00:00"), titulo: "Novedad del puesto 40", relevancia: "Alta" };
        const { db } = baseDePrueba({ ...estructura, c_puesto_notas: [...otros, nuestra] });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", [{ nivel: "puesto", id: 40 }]);
        assert.deepEqual(rows.map((r) => r.registro_id), [99999]);
    });

    it("cargarEventos acepta la lista de puestos directamente", async () => {
        const { db } = baseDePrueba(datos());
        const ev = await cargarEventos(db, "2026-12-01", "2026-12-02", [41]);
        assert.deepEqual(ev.map((e) => `${e.tabla}#${e.registroId}`), ["c_incidente#3"]);
    });
});

describe("#253 las actividades se ubican por la hora en que se marcaron", () => {
    const base = {
        e_actividades_puesto: [{ id: 100, puesto_id: 40, actividad_id: 1 }],
        e_actividades: [{ id: 1, nombre_actividad: "Ronda", tipo_formulario: null }],
    };

    it("una actividad marcada el día 1 pero sincronizada el día 2 sale el día 1, con la hora en que se marcó", async () => {
        const { db } = baseDePrueba({
            ...base,
            e_actividades_puesto_plaza: [{ id: 11, actividad_puesto_id: 100, marcada: true, marcada_at: d("2026-12-01T23:30:00"), updated_at: d("2026-12-02T08:00:00"), marcada_por: 9 }],
        });
        const dia1 = await cargarEventos(db, "2026-12-01", "2026-12-02");
        assert.deepEqual(dia1.filter((e) => e.cod === 41).map((e) => e.fecha.toISOString()), ["2026-12-01T23:30:00.000Z"]);
        const dia2 = await cargarEventos(db, "2026-12-02", "2026-12-03");
        assert.equal(dia2.filter((e) => e.cod === 41).length, 0, "no debe repetirse en el día de la sincronización");
    });

    it("una actividad marcada el día 2 y editada antes no sale el día 1 ni se pierde el día 2", async () => {
        const { db } = baseDePrueba({
            ...base,
            e_actividades_puesto_plaza: [{ id: 12, actividad_puesto_id: 100, marcada: true, marcada_at: d("2026-12-02T00:30:00"), updated_at: d("2026-12-01T20:00:00"), marcada_por: 9 }],
        });
        assert.equal((await cargarEventos(db, "2026-12-01", "2026-12-02")).filter((e) => e.cod === 41).length, 0);
        assert.deepEqual((await cargarEventos(db, "2026-12-02", "2026-12-03")).filter((e) => e.cod === 41).map((e) => e.registroId), [12]);
    });

    it("las filas sin `marcada_at` siguen saliendo por `updated_at`, y las no marcadas no salen", async () => {
        const { db } = baseDePrueba({
            ...base,
            e_actividades_puesto_plaza: [
                { id: 13, actividad_puesto_id: 100, marcada: true, marcada_at: null, updated_at: d("2026-12-01T15:00:00"), marcada_por: 9 },
                { id: 14, actividad_puesto_id: 100, marcada: false, marcada_at: d("2026-12-01T16:00:00"), updated_at: d("2026-12-01T16:00:00"), marcada_por: null },
            ],
        });
        const ev = (await cargarEventos(db, "2026-12-01", "2026-12-02")).filter((e) => e.cod === 41);
        assert.deepEqual(ev.map((e) => [e.registroId, e.fecha.toISOString()]), [[13, "2026-12-01T15:00:00.000Z"]]);
    });
});
