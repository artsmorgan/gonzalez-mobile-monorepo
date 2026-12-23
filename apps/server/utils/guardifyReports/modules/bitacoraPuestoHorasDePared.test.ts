import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBitacoraRows } from "./bitacoraPuesto";
import { horasDeTurno } from "../../actividades/cumplimiento";

/**
 * En `c_marca_dia`, `hora_inicio` y `hora_fin` son SOLO la hora del día (guardada con fecha 1970-01-01, en hora de pared); el día está en `fecha`.
 * Comprobado contra la base de pruebas: `hora_inicio = 1970-01-01T06:00`. Las pruebas anteriores usaban fecha y hora completas, por eso no se veía que
 * «Turno planificado» y «Ausencia» salían con fecha 1970, que el turno no se asignaba y que las actividades no cumplidas llevaban la hora de fin de 1970.
 */

const d = (s: string) => new Date(`${s}Z`);
const fakeDb = (tablas: Record<string, any[]>) => new Proxy({}, { get: (_t, tabla: string) => ({ findMany: async () => tablas[tabla] ?? [] }) }) as any;
const fila = (rows: any[], tabla: string, id: number) => rows.find((r) => r.tabla === tabla && r.registro_id === id)!;

// Como en la base: el día en `fecha` y solo la hora en `hora_inicio` / `hora_fin`.
const marca = (id: number, dia: string, tipo: string, ini: string, fin: string, extra: Record<string, unknown> = {}) => ({
    id, plaza_id: 1, puesto_id: 40, fecha: d(`${dia}T00:00:00`), hora_inicio: d(`1970-01-01T${ini}:00`), hora_fin: d(`1970-01-01T${fin}:00`), tipo_turno: tipo,
    is_dia_excepcion: false, is_puesto_no_cubierto: false, motivo_ausente: null, empleadoFijo_id: 9, empleadoReemplaza_id: null, ...extra,
});

describe("#253 la hora del turno es hora de pared del día de la marca", () => {
    it("`horasDeTurno` junta el día con la hora, y un turno que cruza la medianoche termina al día siguiente", () => {
        const dia = horasDeTurno(marca(1, "2026-12-14", "D", "06:00", "18:00"));
        assert.deepEqual([dia.inicio?.toISOString(), dia.fin?.toISOString()], ["2026-12-14T06:00:00.000Z", "2026-12-14T18:00:00.000Z"]);
        const noche = horasDeTurno(marca(2, "2026-12-14", "N", "22:00", "06:00"));
        assert.deepEqual([noche.inicio?.toISOString(), noche.fin?.toISOString()], ["2026-12-14T22:00:00.000Z", "2026-12-15T06:00:00.000Z"]);
        assert.deepEqual(horasDeTurno({ fecha: d("2026-12-14T00:00:00"), hora_inicio: null, hora_fin: null }), { inicio: null, fin: null });
        // también con fecha completa (las pruebas viejas): no cambia
        assert.equal(horasDeTurno({ fecha: d("2026-12-01T00:00:00"), hora_inicio: d("2026-12-01T06:00:00"), hora_fin: d("2026-12-01T14:00:00") }).fin?.toISOString(), "2026-12-01T14:00:00.000Z");
    });

    it("«Turno planificado» y «Ausencia» salen con la fecha real del turno, no con 1970", async () => {
        const db = fakeDb({
            c_marca_dia: [marca(1, "2026-12-01", "D", "06:00", "14:00"), marca(2, "2026-12-01", "M", "14:00", "22:00", { motivo_ausente: "Incapacidad" })],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        assert.equal(fila(rows, "c_marca_dia", 1).fecha, "2026-12-01T06:00:00");
        assert.equal(rows.filter((r) => r.tipo_evento === "Ausencia")[0]!.fecha, "2026-12-01T14:00:00");
        assert.equal(rows.some((r) => String(r.fecha).startsWith("1970")), false);
        assert.deepEqual(rows.map((r) => r.fecha), [...rows.map((r) => r.fecha)].sort(), "en orden cronológico");
        // el resumen sigue mostrando la hora
        assert.match(String(rows.find((r) => r.tipo_evento === "Turno planificado")!.resumen), /06:00 a 14:00/);
    });

    it("el turno de los demás eventos sale de esos turnos, incluido el de noche que empezó el día anterior", async () => {
        const db = fakeDb({
            c_marca_dia: [marca(1, "2026-12-01", "D", "06:00", "14:00"), marca(2, "2026-12-01", "M", "14:00", "22:00"), marca(3, "2026-11-30", "N", "22:00", "06:00")],
            c_incidente: [
                { id: 1, isActive: true, puesto_id: 40, created_at: d("2026-12-01T03:00:00"), nombre_responsable: "a", descripcion: "madrugada", estado: false },
                { id: 2, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:00:00"), nombre_responsable: "b", descripcion: "mañana", estado: false },
                { id: 3, isActive: true, puesto_id: 40, created_at: d("2026-12-01T15:00:00"), nombre_responsable: "c", descripcion: "tarde", estado: false },
                { id: 4, isActive: true, puesto_id: 40, created_at: d("2026-12-01T23:00:00"), nombre_responsable: "d", descripcion: "sin turno", estado: false },
            ],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        assert.deepEqual([1, 2, 3, 4].map((id) => fila(rows, "c_incidente", id).turno), ["N", "D", "M", null]);
        assert.equal(rows.some((r) => r.tabla === "c_marca_dia" && r.registro_id === 3), false, "el turno de noche del día anterior solo sirve para ubicar el turno");
    });

    it("un día libre («L») no es un turno: su turno queda vacío, y tampoco sirve para ubicar el de otros eventos", async () => {
        const db = fakeDb({
            c_marca_dia: [
                marca(1, "2026-12-01", "L", "06:00", "14:00", { motivo_ausente: "Libre" }),
                marca(2, "2026-12-01", "D", "15:00", "23:00"),
            ],
            c_incidente: [{ id: 1, isActive: true, puesto_id: 40, created_at: d("2026-12-01T09:00:00"), nombre_responsable: "a", descripcion: "x", estado: false }],
        });
        const rows = await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null);
        assert.equal(rows.filter((r) => r.tipo_evento === "Ausencia")[0]!.turno, null);
        assert.equal(fila(rows, "c_incidente", 1).turno, null, "las 09:00 solo las cubre el día libre, que no es un turno");
        assert.ok(rows.every((r) => r.turno === null || ["D", "M", "N"].includes(String(r.turno))));
    });

    it("las actividades no cumplidas llevan la hora en que terminó el turno (con el día correcto)", async () => {
        const diaria = JSON.stringify({ type: "daily", interval: 1 });
        const antes = process.env.CUMPLIMIENTO_ACTIVIDADES_DESDE;
        process.env.CUMPLIMIENTO_ACTIVIDADES_DESDE = "2026-11-01";
        try {
            const db = fakeDb({
                c_marca_dia: [marca(1, "2026-12-01", "D", "06:00", "14:00"), marca(2, "2026-12-01", "N", "22:00", "06:00")],
                e_actividades_puesto: [{ id: 100, puesto_id: 40, actividad_id: 1 }],
                e_actividades: [{ id: 1, nombre_actividad: "Ronda", tipo_formulario: null, frecuencia: diaria, fecha_inicio: "2026-11-01", fecha_fin: null, tipo_turno: null }],
            });
            const rows = (await buildBitacoraRows(db, "2026-12-01", "2026-12-02", null, "2026-12-05")).filter((r) => r.tipo_evento === "Actividad no cumplida");
            assert.deepEqual(rows.map((r) => [r.turno, r.fecha]), [["D", "2026-12-01T14:00:00"], ["N", "2026-12-02T06:00:00"]]);
        } finally { if (antes === undefined) delete process.env.CUMPLIMIENTO_ACTIVIDADES_DESDE; else process.env.CUMPLIMIENTO_ACTIVIDADES_DESDE = antes; }
    });
});
