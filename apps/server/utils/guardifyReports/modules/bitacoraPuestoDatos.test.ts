import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { buildBitacoraRows, bitacoraPuesto, cargarEventos, FUENTES_SIMPLES, TABLAS_DE_LA_BITACORA, asignarTurnos } from "./bitacoraPuesto";
import { GUARDIFY_REPORT_MODULES, tablasDeEvidenciaDeModulo } from "../registry";

/** #253, bloques 1 y 2: quién registró, cédula, turno, modificado, evidencia y datos que llegaban vacíos o genéricos. */

const d = (s: string) => new Date(`${s}Z`);
const fakeDb = (tablas: Record<string, any[]>) => new Proxy({}, { get: (_t, tabla: string) => ({ findMany: async () => tablas[tabla] ?? [] }) }) as any;
const fila = (rows: any[], tabla: string, id: number) => rows.find((r) => r.tabla === tabla && r.registro_id === id)!;

const empleados = [
    { id: 9, nombre: "Carlos", primer_apellido: "Vega", segundo_apellido: "Rojas", cedula: "1-1111-1111" },
    { id: 10, nombre: "Marta", primer_apellido: "Solano", segundo_apellido: "Mora", cedula: "2-2222-2222" },
];
const marcas = [
    { id: 1, puesto_id: 40, fecha: d("2026-12-01T00:00:00"), hora_inicio: d("2026-12-01T06:00:00"), hora_fin: d("2026-12-01T14:00:00"), tipo_turno: "D", empleadoFijo_id: 9 },
    { id: 2, puesto_id: 40, fecha: d("2026-12-01T00:00:00"), hora_inicio: d("2026-12-01T14:00:00"), hora_fin: d("2026-12-01T22:00:00"), tipo_turno: "M", empleadoFijo_id: 9 },
    // turno de noche del día anterior: termina a las 06:00 del día 1
    { id: 3, puesto_id: 40, fecha: d("2026-11-30T00:00:00"), hora_inicio: d("2026-11-30T22:00:00"), hora_fin: d("2026-12-01T06:00:00"), tipo_turno: "N", empleadoFijo_id: 9 },
];

describe("#253 bloque 1: quién registró, cédula, turno y modificado", () => {
    it("separa quién registró (con su cédula) de `persona`", async () => {
        const db = fakeDb({
            c_empleado: empleados,
            e_registro_personas: [{ id: 1, isActive: true, puesto_id: 40, hora_entrada: d("2026-12-01T10:00:00"), nombre: "Pedro Visitante", razon_visita: "Entrega", created_by: 9 }],
            c_puesto_notas: [{ id: 5, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:00:00"), titulo: "Portón", relevancia: "Alta", created_by: 10 }],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        const visita = fila(rows, "e_registro_personas", 1);
        assert.equal(visita.persona, "Pedro Visitante");
        assert.equal(visita.registrado_por, "Carlos Vega Rojas");
        assert.equal(visita.registrado_por_cedula, "1-1111-1111");
        // Novedades: ahora se lee `created_by` (antes no se pedía y el autor salía vacío).
        const nota = fila(rows, "c_puesto_notas", 5);
        assert.equal(nota.registrado_por, "Marta Solano Mora");
        assert.equal(nota.registrado_por_cedula, "2-2222-2222");
    });

    it("lo que no tiene autor sale vacío, nunca el visitante ni otra persona", async () => {
        const db = fakeDb({
            c_empleado: empleados,
            e_llave: [{ id: 4, puesto_id: 40, numero_llave: "L-1" }],
            e_movimiento_llave: [{ id: 2, llave_id: 4, fecha: d("2026-12-01T00:00:00"), hora: d("1970-01-01T10:15:00"), nombre_persona_entrega: "Luis", nombre_persona_recibe: "Rosa" }],
            e_registro_vehiculos: [{ id: 3, isActive: true, puesto_id: 40, hora_entrada: d("2026-12-01T11:00:00"), tipo: "Camión", placa: "ABC123", nombre: "Chofer", razon_visita: "x", created_by: null }],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        for (const r of [fila(rows, "e_movimiento_llave", 2), fila(rows, "e_registro_vehiculos", 3)]) {
            assert.equal(r.registrado_por, null);
            assert.equal(r.registrado_por_cedula, null);
        }
    });

    it("el tiempo de alimentación usa la cédula que ya trae el registro", async () => {
        const db = fakeDb({ e_registro_personas: [], c_empleado_almuerzo: [{ id: 6, isActive: true, puesto_id: 40, inicio: d("2026-12-01T12:00:00"), fin: d("2026-12-01T12:30:00"), empleado_nombre: "Carlos Vega", cedula_empleado: "1-1111-1111", empleadoId: 9 }], c_empleado: empleados });
        const r = fila(await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null), "c_empleado_almuerzo", 6);
        assert.equal(r.registrado_por, "Carlos Vega Rojas");
        assert.equal(r.registrado_por_cedula, "1-1111-1111");
    });

    it("el turno sale del turno planificado del puesto que contiene la hora, incluido el de noche del día anterior", async () => {
        const db = fakeDb({
            c_marca_dia: marcas,
            c_incidente: [
                { id: 1, isActive: true, puesto_id: 40, created_at: d("2026-12-01T03:00:00"), nombre_responsable: "a", descripcion: "madrugada", estado: false },
                { id: 2, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:00:00"), nombre_responsable: "b", descripcion: "mañana", estado: false },
                { id: 3, isActive: true, puesto_id: 40, created_at: d("2026-12-01T15:00:00"), nombre_responsable: "c", descripcion: "tarde", estado: false },
                { id: 4, isActive: true, puesto_id: 40, created_at: d("2026-12-01T23:00:00"), nombre_responsable: "d", descripcion: "sin turno planificado", estado: false },
                { id: 5, isActive: true, puesto_id: 99, created_at: d("2026-12-01T09:00:00"), nombre_responsable: "e", descripcion: "otro puesto", estado: false },
            ],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        assert.deepEqual([1, 2, 3, 4].map((id) => fila(rows, "c_incidente", id).turno), ["N", "D", "M", null]);
        // La marca del día anterior solo sirve para ubicar el turno: no aparece como evento del día 1.
        assert.equal(rows.some((r) => r.tabla === "c_marca_dia" && r.registro_id === 3), false);
        // Los eventos de la propia marca llevan su turno.
        assert.equal(fila(rows, "c_marca_dia", 1).turno, "D");
    });

    it("si dos turnos distintos contienen la hora, el turno queda vacío; si coinciden, es ese", () => {
        const ev = (h: string) => ({ cod: 17, tabla: "c_incidente", registroId: 1, puestoId: 40, fecha: d(h), tipo: "Incidente", resumen: "" });
        const dos = [
            { puesto_id: 40, hora_inicio: d("2026-12-01T06:00:00"), hora_fin: d("2026-12-01T14:00:00"), tipo_turno: "D" },
            { puesto_id: 40, hora_inicio: d("2026-12-01T10:00:00"), hora_fin: d("2026-12-01T18:00:00"), tipo_turno: "M" },
        ];
        assert.equal(asignarTurnos([ev("2026-12-01T11:00:00")], dos)[0]!.turno, null);
        assert.equal(asignarTurnos([ev("2026-12-01T07:00:00")], dos)[0]!.turno, "D");
        const iguales = [dos[0]!, { ...dos[0]!, hora_inicio: d("2026-12-01T07:00:00") }];
        assert.equal(asignarTurnos([ev("2026-12-01T08:00:00")], iguales)[0]!.turno, "D");
        // la hora de fin es exclusiva y un turno de otro puesto no cuenta
        assert.equal(asignarTurnos([ev("2026-12-01T14:00:00")], [dos[0]!])[0]!.turno, null);
        assert.equal(asignarTurnos([{ ...ev("2026-12-01T07:00:00"), puestoId: 41 }], dos)[0]!.turno, null);
    });

    it("`modificado` y `modificado_por` solo cuando alguien editó, sin tocar el resumen original", async () => {
        const db = fakeDb({
            c_empleado: empleados,
            c_puesto_notas: [
                { id: 1, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:00:00"), titulo: "Original", relevancia: "Alta", created_by: 9, updated_by: null, updated_at: d("2026-12-01T09:00:00") },
                { id: 2, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:10:00"), titulo: "Corregida", relevancia: "Alta", created_by: 9, updated_by: 10, updated_at: d("2026-12-01T12:00:00") },
            ],
            // en visitantes `updated_at` cambia al registrar la salida: no es una corrección
            e_registro_personas: [{ id: 3, isActive: true, puesto_id: 40, hora_entrada: d("2026-12-01T10:00:00"), hora_salida: d("2026-12-01T11:00:00"), nombre: "Pedro", razon_visita: "x", created_by: 9, updated_by: 9, updated_at: d("2026-12-01T11:00:00") }],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        assert.deepEqual([fila(rows, "c_puesto_notas", 1).modificado, fila(rows, "c_puesto_notas", 1).modificado_por], [null, null]);
        assert.deepEqual([fila(rows, "c_puesto_notas", 2).modificado, fila(rows, "c_puesto_notas", 2).modificado_por], ["2026-12-01T12:00:00", "Marta Solano Mora"]);
        assert.match(String(fila(rows, "c_puesto_notas", 2).resumen), /^Corregida/);
        assert.equal(fila(rows, "e_registro_personas", 3).modificado, null);
    });

    it("el módulo declara las columnas nuevas", () => {
        for (const k of ["registrado_por", "turno", "estado", "modificado_por"]) assert.ok(bitacoraPuesto.filterKeys.includes(k), k);
        assert.ok(bitacoraPuesto.searchKeys.includes("registrado_por"));
    });
});

describe("#253 evidencia de cada fila", () => {
    it("el reporte declara las tablas de origen, y cada fila enlaza su tabla y su id", () => {
        const tablas = tablasDeEvidenciaDeModulo("bitacora_puesto");
        for (const t of ["c_incidente", "c_puesto_notas", "e_registro_entrega_puesto", "e_registro_personas", "c_apertura_cierre_puesto", "c_marca_dia"]) assert.ok(tablas.includes(t), t);
        assert.deepEqual([...tablas].sort(), [...TABLAS_DE_LA_BITACORA].sort());
    });

    it("la firma, cédula, dispositivo y ubicación salen de la evidencia del registro de origen, no del id compuesto de la fila", async () => {
        const evidencia = { id: 70, tabla: "c_incidente", registro_id: 7, dispositivo_id: "equipo-1", latitud: 10.5, longitud: -84.2, firma: "abc123", cedula: "1-1111-1111" };
        const tablas: Record<string, any[]> = {
            c_empleado: empleados,
            c_incidente: [{ id: 7, isActive: true, puesto_id: 40, created_at: d("2026-12-01T08:00:00"), nombre_responsable: "Ana", descripcion: "x", estado: true }],
            // Misma id en otra tabla: no debe mezclarse con la del incidente.
            c_puesto_notas: [{ id: 7, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:00:00"), titulo: "n", relevancia: "Alta" }],
            c_evidencia_registro: [evidencia],
        };
        // La evidencia se busca por tabla y por id de origen, como en la base real.
        const db = new Proxy({}, { get: (_t, tabla: string) => ({ findMany: async (a: any = {}) => (tablas[tabla] ?? []).filter((f) => tabla !== "c_evidencia_registro" || (f.tabla === a.where.tabla && a.where.registro_id.in.includes(f.registro_id))) }) }) as any;
        const rows = await GUARDIFY_REPORT_MODULES.bitacora_puesto!.load(db, { from: "2026-12-01", to: "2026-12-02", scope: null } as any);
        const incidente = rows.find((r) => r.tabla === "c_incidente")!;
        assert.deepEqual([incidente.dispositivo, incidente.latitud, incidente.longitud, incidente.firma, incidente.cedula], ["equipo-1", 10.5, -84.2, "abc123", "1-1111-1111"]);
        const nota = rows.find((r) => r.tabla === "c_puesto_notas")!;
        assert.deepEqual([nota.dispositivo, nota.firma, nota.cedula], [null, null, null]);
    });
});

describe("#253 bloque 2: datos que llegaban vacíos o genéricos", () => {
    it("la entrega de puesto dice quién entrega, quién recibe y el turno", async () => {
        const db = fakeDb({
            c_empleado: empleados,
            e_registro_entrega_puesto: [
                { id: 1, puesto_id: 40, created_at: d("2026-12-01T14:00:00"), created_by: 9, oficial_entrega: "Luis Mora", turno_entrega: "D", oficial_recibe: "Rosa Díaz", turno_recibe: "M" },
                { id: 2, puesto_id: 40, created_at: d("2026-12-01T22:00:00"), created_by: 9, oficial_entrega: null, turno_entrega: null, oficial_recibe: "", turno_recibe: "" },
            ],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        const e = fila(rows, "e_registro_entrega_puesto", 1);
        assert.match(String(e.resumen), /Luis Mora/);
        assert.match(String(e.resumen), /Rosa Díaz/);
        assert.match(String(e.resumen), /turno D/);
        assert.match(String(e.resumen), /turno M/);
        assert.equal(e.turno, "D", "el turno de la fila es el que entrega");
        // Sin datos no se rompe y conserva el texto de siempre.
        const vacia = fila(rows, "e_registro_entrega_puesto", 2);
        assert.equal(vacia.resumen, "Entrega y recibo del puesto entre turnos");
        assert.equal(vacia.turno, null);
    });

    it("los incidentes traen su estado: cerrado si está solucionado, abierto si no", async () => {
        const db = fakeDb({
            c_incidente: [
                { id: 1, isActive: true, puesto_id: 40, created_at: d("2026-12-01T08:00:00"), nombre_responsable: "a", descripcion: "x", estado: true },
                { id: 2, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:00:00"), nombre_responsable: "b", descripcion: "y", estado: false },
            ],
            c_puesto_notas: [{ id: 3, isActive: true, puesto_id: 40, created_at: d("2026-12-01T10:00:00"), titulo: "n", relevancia: "Alta" }],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        assert.deepEqual([fila(rows, "c_incidente", 1).estado, fila(rows, "c_incidente", 2).estado, fila(rows, "c_puesto_notas", 3).estado], ["Cerrado", "Abierto", null]);
    });
});

const esquemaDynamicApi = path.resolve(__dirname, "..", "..", "..", "..", "..", "..", "gonzalez-mobile-dynamic-api", "app", "prisma", "schema.prisma");

describe("#253 las columnas que se piden existen en la base", () => {
    it("cada columna que se lee de cada tabla está en el esquema de dynamic-api (si no, la fuente saldría vacía sin avisar)", { skip: !existsSync(esquemaDynamicApi) }, () => {
        const esquema = readFileSync(esquemaDynamicApi, "utf8").replace(/\r\n/g, "\n");
        const columnas = (tabla: string): Set<string> => {
            const i = esquema.indexOf(`model ${tabla} {`);
            assert.ok(i >= 0, `no existe el modelo ${tabla}`);
            return new Set(esquema.slice(i, esquema.indexOf("\n}\n", i)).split("\n").slice(1).map((l) => l.trim().split(/\s+/)[0]!).filter(Boolean));
        };
        for (const f of FUENTES_SIMPLES) {
            const cols = columnas(f.tabla);
            for (const c of ["id", "puesto_id", f.campo, ...f.select]) assert.ok(cols.has(c), `${f.tabla}.${c} no existe`);
        }
    });
});

void cargarEventos;
