import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBitacoraRows } from "./bitacoraPuesto";

/**
 * Las tablas que se leen por la API dinámica llegan como JSON: las fechas vienen como TEXTO ISO (`2026-12-14T13:53:47.000Z`), no como `Date`
 * (comprobado contra la base de pruebas con `c_checklist_supervision`). Con la base falsa de las otras pruebas, que devuelve `Date`, esto no se veía:
 * la bitácora descartaba en silencio todos los eventos de esas tablas y solo quedaban las marcas (que vienen por Prisma).
 */

const fakeDb = (tablas: Record<string, any[]>) => new Proxy({}, { get: (_t, tabla: string) => ({ findMany: async () => tablas[tabla] ?? [] }) }) as any;
const fila = (rows: any[], tabla: string, id: number) => rows.find((r) => r.tabla === tabla && r.registro_id === id);

describe("#253 las fechas llegan como texto desde la API dinámica", () => {
    it("los eventos de las tablas de la API dinámica no se pierden", async () => {
        const db = fakeDb({
            c_empleado: [{ id: 9, nombre: "Carlos", primer_apellido: "Vega", segundo_apellido: "Rojas", cedula: "1" }],
            c_puesto_notas: [{ id: 1, isActive: true, puesto_id: 40, created_at: "2026-12-01T09:00:00.000Z", titulo: "Portón", relevancia: "Alta", created_by: 9 }],
            c_incidente: [{ id: 2, isActive: true, puesto_id: 40, created_at: "2026-12-01T10:00:00.000Z", nombre_responsable: "Ana", descripcion: "x", estado: false, created_by: 9, updated_by: 9, updated_at: "2026-12-01T12:00:00.000Z" }],
            c_checklist_supervision: [{ id: 3, isActive: true, puesto_id: 40, fecha: "2026-12-01T11:00:00.000Z", hora_inicio: "1970-01-01T11:00:00.000Z", hora_fin: "1970-01-01T11:30:00.000Z", empleado_nombre: "Luis", created_by: 9 }],
            e_registro_personas: [{ id: 4, isActive: true, puesto_id: 40, hora_entrada: "2026-12-01T13:00:00.000Z", hora_salida: "2026-12-01T13:30:00.000Z", nombre: "Pedro", razon_visita: "x", created_by: 9 }],
            e_llave: [{ id: 5, puesto_id: 40, numero_llave: "L-1" }],
            e_movimiento_llave: [{ id: 6, llave_id: 5, fecha: "2026-12-01T00:00:00.000Z", hora: "1970-01-01T14:15:00.000Z", nombre_persona_entrega: "Luis", nombre_persona_recibe: "Rosa" }],
            e_actividades_puesto: [{ id: 100, puesto_id: 40, actividad_id: 1 }],
            e_actividades: [{ id: 1, nombre_actividad: "Ronda", tipo_formulario: null }],
            e_actividades_puesto_plaza: [{ id: 7, actividad_puesto_id: 100, marcada: true, marcada_at: "2026-12-01T15:00:00.000Z", updated_at: "2026-12-01T15:00:00.000Z", marcada_por: 9 }],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        const esperados: [string, number, string][] = [
            ["c_puesto_notas", 1, "2026-12-01T09:00:00"],
            ["c_incidente", 2, "2026-12-01T10:00:00"],
            ["c_checklist_supervision", 3, "2026-12-01T11:00:00"],
            ["e_registro_personas", 4, "2026-12-01T13:00:00"],
            ["e_movimiento_llave", 6, "2026-12-01T14:15:00"],
            ["e_actividades_puesto_plaza", 7, "2026-12-01T15:00:00"],
        ];
        for (const [tabla, id, fecha] of esperados) assert.equal(fila(rows, tabla, id)?.fecha, fecha, `${tabla}#${id}`);
        // y lo que se calcula con esas fechas también: modificado, hora de salida en el resumen y hora del supervisor
        assert.equal(fila(rows, "c_incidente", 2).modificado, "2026-12-01T12:00:00");
        assert.match(String(fila(rows, "e_registro_personas", 4).resumen), /salió a las 13:30/);
        assert.match(String(fila(rows, "c_checklist_supervision", 3).resumen), /11:00 a 11:30/);
    });
});
