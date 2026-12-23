import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBitacoraRows, eventosDeMarcas, bitacoraPuesto } from "./bitacoraPuesto";

const d = (s: string) => new Date(`${s}Z`);
/** Base de datos de prueba: cada tabla devuelve sus filas; las que no se definen salen vacías. */
const fakeDb = (tablas: Record<string, any[]>) => new Proxy({}, { get: (_t, tabla: string) => ({ findMany: async () => tablas[tabla] ?? [] }) }) as any;

describe("#236 bitácora del puesto: línea de tiempo", () => {
    it("une los módulos en orden cronológico, con el enlace al registro y sin eventos de otros puestos sin puesto", async () => {
        const db = fakeDb({
            c_puesto_notas: [{ id: 5, puesto_id: 40, created_at: d("2026-12-01T09:30:00"), titulo: "Portón dañado", relevancia: "Alta" }],
            c_incidente: [{ id: 7, puesto_id: 40, created_at: d("2026-12-01T08:00:00"), nombre_responsable: "Ana Mora", descripcion: "Intento de ingreso", estado: true }],
            c_marca_dia: [{ id: 3, puesto_id: 40, fecha: d("2026-12-01T00:00:00"), hora_inicio: d("2026-12-01T06:00:00"), hora_fin: d("2026-12-01T14:00:00"), tipo_turno: "D", hora_entrada_digitada: d("2026-12-01T05:58:00"), hora_salida_digitada: null, motivo_ausente: null, empleadoFijo_id: 9, empleadoReemplaza_id: null, is_puesto_no_cubierto: false }],
            e_movimiento_llave: [{ id: 2, llave_id: 4, fecha: d("2026-12-01T00:00:00"), hora: d("1970-01-01T10:15:00"), nombre_persona_entrega: "Luis", nombre_persona_recibe: "Rosa" }],
            e_llave: [{ id: 4, puesto_id: 40, numero_llave: "L-12" }],
            e_actividades_puesto_plaza: [{ id: 8, actividad_puesto_id: 100, marcada_at: d("2026-12-01T11:00:00"), updated_at: d("2026-12-01T11:00:00"), marcada_por: 9, registro_tabla: "c_incidente", registro_id: 7 }],
            e_actividades_puesto: [{ id: 100, puesto_id: 40, actividad_id: 1 }],
            e_actividades: [{ id: 1, nombre_actividad: "Registrar incidentes", tipo_formulario: "incidentes" }],
            c_empleado: [{ id: 9, nombre: "Carlos", primer_apellido: "Vega", segundo_apellido: "Rojas" }],
            e_registro_personas: [{ id: 1, puesto_id: null, hora_entrada: d("2026-12-01T10:00:00"), nombre: "Sin puesto", razon_visita: "x" }], // sin puesto: no se muestra
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        // Orden cronológico: 05:58 ingreso, 06:00 turno, 08:00 incidente, 09:30 novedad, 10:15 llave, 11:00 actividad.
        assert.deepEqual(rows.map((r) => r.tipo_evento), ["Ingreso", "Turno planificado", "Incidente", "Novedad", "Movimiento de llave", "Actividad cumplida"]);
        const incidente = rows.find((r) => r.tipo_evento === "Incidente")!;
        assert.deepEqual([incidente.tabla, incidente.registro_id, incidente.persona, incidente.fecha], ["c_incidente", 7, "Ana Mora", "2026-12-01T08:00:00"]);
        const act = rows.find((r) => r.tipo_evento === "Actividad cumplida")!;
        assert.equal(act.persona, "Carlos Vega Rojas");
        assert.match(String(act.resumen), /Registrar incidentes · cumplida con el formulario c_incidente N\.º 7/);
        assert.match(String(rows.find((r) => r.tipo_evento === "Movimiento de llave")!.resumen), /Llave L-12: entrega Luis, recibe Rosa/);
        assert.equal(rows.some((r) => r.persona === "Sin puesto"), false);
        // ids estables y únicos por fuente + registro
        assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
    });

    it("de una marca salen turno, ingreso, salida, ausencia y puesto no cubierto", () => {
        const ev = eventosDeMarcas([
            { id: 1, puesto_id: 40, fecha: d("2026-12-01T00:00:00"), hora_inicio: d("2026-12-01T06:00:00"), hora_fin: d("2026-12-01T14:00:00"), tipo_turno: "D", hora_entrada_digitada: d("2026-12-01T06:05:00"), hora_salida_digitada: d("2026-12-01T14:00:00"), motivo_ausente: null, empleadoFijo_id: 9 },
            { id: 2, puesto_id: 40, fecha: d("2026-12-01T00:00:00"), hora_inicio: d("2026-12-01T14:00:00"), hora_fin: d("2026-12-01T22:00:00"), tipo_turno: "M", motivo_ausente: "Incapacidad", is_puesto_no_cubierto: true, empleadoFijo_id: 9 },
        ]);
        assert.deepEqual(ev.map((e) => e.tipo), ["Turno planificado", "Ingreso", "Salida", "Turno planificado", "Ausencia", "Puesto no cubierto"]);
    });

    it("el alcance deja solo los puestos pedidos y el módulo declara sus columnas", async () => {
        const db = fakeDb({ c_incidente: [{ id: 7, puesto_id: 40, created_at: d("2026-12-01T08:00:00"), nombre_responsable: "Ana", descripcion: "x", estado: true }] });
        assert.equal((await buildBitacoraRows(db, "2026-12-01", "2026-12-02", [{ nivel: "puesto", id: 99 }])).length, 0);
        assert.equal(bitacoraPuesto.id, "bitacora_puesto");
        assert.ok(bitacoraPuesto.sortKeys.includes("fecha") && bitacoraPuesto.filterKeys.includes("tipo_evento"));
    });
});
