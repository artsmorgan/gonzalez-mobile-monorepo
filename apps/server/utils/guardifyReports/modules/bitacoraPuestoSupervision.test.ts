import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBitacoraRows } from "./bitacoraPuesto";
import { armarFilas, faltantesDeMarcas, type ActividadDePuesto } from "../../actividades/cumplimiento";
import type { MarcaDia } from "../../proveedorDatos/marcas";

/** #253, bloque 3: supervisiones (checklist y control de asistencia) y actividades no cumplidas en la línea de tiempo. */

const d = (s: string) => new Date(`${s}Z`);
const fakeDb = (tablas: Record<string, any[]>) => new Proxy({}, { get: (_t, tabla: string) => ({ findMany: async () => tablas[tabla] ?? [] }) }) as any;
const fila = (rows: any[], tabla: string, id: number) => rows.find((r) => r.tabla === tabla && r.registro_id === id)!;
const empleados = [{ id: 9, nombre: "Carlos", primer_apellido: "Vega", segundo_apellido: "Rojas", cedula: "1-1111-1111" }];

describe("#253 supervisiones en la línea de tiempo", () => {
    it("el checklist de supervisión sale con quién supervisó, a quién y la hora; sin el contenido de la evaluación", async () => {
        const db = fakeDb({
            c_empleado: empleados,
            c_checklist_supervision: [{ id: 3, isActive: true, puesto_id: 40, fecha: d("2026-12-01T09:00:00"), hora_inicio: d("1970-01-01T09:00:00"), hora_fin: d("1970-01-01T09:40:00"), empleado_nombre: "Luis Mora", created_by: 9, evaluacion: "[SECRETO]", firma_responsable: "FIRMA" }],
        });
        const r = fila(await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null), "c_checklist_supervision", 3);
        assert.equal(r.tipo_evento, "Supervisión");
        assert.equal(r.fecha, "2026-12-01T09:00:00");
        assert.equal(r.persona, "Luis Mora");
        assert.equal(r.registrado_por, "Carlos Vega Rojas");
        assert.match(String(r.resumen), /Luis Mora/);
        assert.match(String(r.resumen), /09:00/);
        assert.match(String(r.resumen), /09:40/);
        assert.doesNotMatch(JSON.stringify(r), /SECRETO|FIRMA/);
    });

    it("el control de asistencia sale con el turno y los presentes, sin nombres ni firmas de los colaboradores", async () => {
        const db = fakeDb({
            c_empleado: empleados,
            c_control_asistencia: [
                { id: 4, isActive: true, puesto_id: 40, fecha: d("2026-12-01T06:00:00"), turno: "Diurno", total_presentes: 5, total_empleados_turno: 6, nombre_supervisor: "Ana Mora", created_by: 9, colaboradores: JSON.stringify([{ nombre: "NOMBRE-SECRETO" }]) },
                { id: 5, isActive: true, puesto_id: 40, fecha: d("2026-12-01T22:00:00"), turno: "N", total_presentes: 2, total_empleados_turno: 2, created_by: 9 },
                { id: 6, isActive: true, puesto_id: 40, fecha: d("2026-12-01T14:00:00"), turno: "algo raro", total_presentes: 1, total_empleados_turno: 1, created_by: 9 },
            ],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        const a = fila(rows, "c_control_asistencia", 4);
        assert.equal(a.tipo_evento, "Control de asistencia");
        assert.equal(a.turno, "D");
        assert.match(String(a.resumen), /5 de 6/);
        assert.match(String(a.resumen), /Ana Mora/);
        assert.doesNotMatch(JSON.stringify(a), /NOMBRE-SECRETO/);
        assert.equal(fila(rows, "c_control_asistencia", 5).turno, "N");
        assert.equal(fila(rows, "c_control_asistencia", 6).turno, null, "un turno que no se reconoce no se adivina");
    });
});

describe("#253 actividades no cumplidas, como lista con su turno", () => {
    const diaria = JSON.stringify({ type: "daily", interval: 1 });
    const marca = (id: number, tipo: string, ini: string, fin: string, extra: Record<string, unknown> = {}) => ({
        id, plaza_id: 1, puesto_id: 40, fecha: d("2026-12-01T00:00:00"), hora_inicio: d(`2026-12-01T${ini}:00`), hora_fin: d(`2026-12-01T${fin}:00`), tipo_turno: tipo,
        is_dia_excepcion: false, is_puesto_no_cubierto: false, motivo_ausente: null, empleadoFijo_id: 9, empleadoReemplaza_id: null, ...extra,
    });
    const datos = (marcas: any[] = [marca(1, "D", "06:00", "14:00"), marca(2, "M", "14:00", "22:00")]) => ({
        c_empleado: empleados,
        c_marca_dia: marcas,
        e_actividades_puesto: [{ id: 100, puesto_id: 40, actividad_id: 1 }, { id: 101, puesto_id: 40, actividad_id: 2 }],
        e_actividades: [
            { id: 1, nombre_actividad: "Ronda perimetral", tipo_formulario: null, frecuencia: diaria, fecha_inicio: "2026-11-01", fecha_fin: null, tipo_turno: null },
            { id: 2, nombre_actividad: "Revisar extintores", tipo_formulario: null, frecuencia: diaria, fecha_inicio: "2026-11-01", fecha_fin: null, tipo_turno: null },
        ],
        // Solo la ronda del turno D se cumplió.
        e_actividades_puesto_plaza: [{ id: 11, actividad_puesto_id: 100, marca_id: 1, marcada: true, marcada_at: d("2026-12-01T10:00:00"), updated_at: d("2026-12-01T10:00:00"), created_at: d("2026-11-15T10:00:00"), marcada_por: 9 }],
    });
    const noCumplidas = (rows: any[]) => rows.filter((r) => r.tipo_evento === "Actividad no cumplida");
    const conVigencia = async <T,>(desde: string | undefined, f: () => Promise<T>): Promise<T> => {
        const antes = process.env.CUMPLIMIENTO_ACTIVIDADES_DESDE;
        if (desde === undefined) delete process.env.CUMPLIMIENTO_ACTIVIDADES_DESDE; else process.env.CUMPLIMIENTO_ACTIVIDADES_DESDE = desde;
        try { return await f(); } finally { if (antes === undefined) delete process.env.CUMPLIMIENTO_ACTIVIDADES_DESDE; else process.env.CUMPLIMIENTO_ACTIVIDADES_DESDE = antes; }
    };

    it("sale una fila por cada actividad esperada y no cumplida, con su turno, a la hora en que terminó el turno", async () => {
        const rows = noCumplidas(await conVigencia("2026-11-01", () => buildBitacoraRows(fakeDb(datos()), "2026-12-01", "2026-12-02", null, "2026-12-02")));
        assert.equal(rows.length, 3, "extintores del turno D, y la ronda y los extintores del turno M");
        assert.deepEqual(rows.map((r) => [r.turno, r.fecha, String(r.resumen).split(" · ")[0]]), [
            ["D", "2026-12-01T14:00:00", "Revisar extintores"],
            ["M", "2026-12-01T22:00:00", "Ronda perimetral"],
            ["M", "2026-12-01T22:00:00", "Revisar extintores"],
        ]);
        // enlace al turno donde faltó, e ids únicos aunque sea el mismo turno
        assert.deepEqual(rows.map((r) => [r.tabla, r.registro_id]), [["c_marca_dia", 1], ["c_marca_dia", 2], ["c_marca_dia", 2]]);
        assert.equal(new Set(rows.map((r) => r.id)).size, 3);
        assert.ok(rows.every((r) => Number.isSafeInteger(r.id)));
    });

    it("no acusa nada de un día que no ha terminado, ni de antes de la fecha de vigencia", async () => {
        const hoy = await conVigencia("2026-11-01", () => buildBitacoraRows(fakeDb(datos()), "2026-12-01", "2026-12-02", null, "2026-12-01"));
        assert.equal(noCumplidas(hoy).length, 0, "el día de hoy está en curso");
        const antes = await conVigencia("2026-12-05", () => buildBitacoraRows(fakeDb(datos()), "2026-12-01", "2026-12-02", null, "2026-12-10"));
        assert.equal(noCumplidas(antes).length, 0, "antes de la vigencia no se puede atribuir una ejecución a un turno");
    });

    it("un día libre, una ausencia con motivo o un día de excepción no esperan actividades", async () => {
        const marcas = [marca(1, "L", "06:00", "14:00"), marca(2, "D", "06:00", "14:00", { motivo_ausente: "Incapacidad" }), marca(3, "D", "06:00", "14:00", { is_dia_excepcion: true })];
        const rows = await conVigencia("2026-11-01", () => buildBitacoraRows(fakeDb(datos(marcas)), "2026-12-01", "2026-12-02", null, "2026-12-02"));
        assert.equal(noCumplidas(rows).length, 0);
    });

    it("la lista coincide con `faltantes` del reporte de cumplimiento", () => {
        const acts: ActividadDePuesto[] = [1, 2].map((id) => ({ actividadPuestoId: id * 10, actividadId: id, frecuencia: diaria, fechaInicio: "2026-11-01", fechaFin: null, tipoTurno: null, nombre: `A${id}` }));
        const marcas = [marca(1, "D", "06:00", "14:00"), marca(2, "N", "22:00", "23:00", { plaza_id: 2 })] as unknown as MarcaDia[];
        const comun = { marcas, actividadesPorPuesto: new Map([[40, acts]]), tiposPorActividad: new Map<number, string[]>(), realizadasPorMarca: new Map([[1, new Set([10])]]), hoy: "2026-12-02" };
        const filas = armarFilas({ ...comun, hier: new Map(), scope: null });
        const lista = faltantesDeMarcas({ ...comun, desdeVigencia: "2026-11-01" });
        assert.equal(lista.length, filas.reduce((s, f) => s + (f.esperadas - f.realizadas), 0));
        assert.deepEqual(lista.map((x) => [x.marcaId, x.actividadId, x.tipoTurno, x.nombre]), [[1, 2, "D", "A2"], [2, 1, "N", "A1"], [2, 2, "N", "A2"]]);
    });

    it("un alcance de otro puesto no ve esas filas", async () => {
        const rows = await conVigencia("2026-11-01", () => buildBitacoraRows(fakeDb({ ...datos(), e_estructura_puesto: [{ id: 40, sucursal_id: 10 }, { id: 99, sucursal_id: 10 }] }), "2026-12-01", "2026-12-02", [{ nivel: "puesto", id: 99 }], "2026-12-02"));
        assert.equal(noCumplidas(rows).length, 0);
    });
});
