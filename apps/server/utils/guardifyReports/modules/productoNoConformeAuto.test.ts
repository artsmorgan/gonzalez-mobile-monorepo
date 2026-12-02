import assert from "node:assert/strict";
import Module from "node:module";
import { before, describe, it } from "node:test";

// `exceljs` solo lo usan los generadores de Excel de los reportes; si no está instalado, se sustituye para poder probar el módulo.
let mapProductoNoConformeRow: typeof import("./productoNoConforme").mapProductoNoConformeRow;
let extrasPnc: typeof import("./productoNoConforme").extrasPnc;
let productoNoConforme: typeof import("./productoNoConforme").productoNoConforme;
before(async () => {
    try {
        require.resolve("exceljs");
    } catch {
        const load = (Module as any)._load;
        (Module as any)._load = function (request: string, ...rest: unknown[]) {
            return request === "exceljs" ? {} : load.call(this, request, ...rest);
        };
    }
    ({ mapProductoNoConformeRow, extrasPnc, productoNoConforme } = await import("./productoNoConforme"));
});

const crudo = (o: Record<string, unknown> = {}) => ({
    id: 11,
    created_at: new Date("2026-09-20T14:05:09.000Z"),
    fecha_identificacion: new Date("2026-09-19T00:00:00.000Z"),
    fecha_solucion: new Date("2026-09-25T00:00:00.000Z"),
    empresa_id: 1, cliente_id: 2, division_id: 3, contrato_id: 4, corpo_id: 5, puesto_id: 6,
    empresa_nombre: "E1 - Empresa", cliente_nombre: "Cliente", division_nombre: "D3 - División", contrato_nombre: "C4 - Contrato", corpo_nombre: "S5 - Sucursal", puesto_nombre: "P6 - Puesto",
    tipo_servicio_no_conforme: "Servicio incompleto", persona_identifico_pnc: "Ana Pérez", persona_origino_pnc: "Juan Soto",
    descripcion: "No se cubrió el turno.", accion_implementada: "Se reemplazó al oficial",
    created_by: "9", created_by_nombre: "9 - Ana Pérez",
    ...o,
});

describe("#230 · reporte producto_no_conforme: origen, regla, estado y registro de origen", () => {
    it("un PNC manual (o de antes de la migración) sale como Manual, sin regla, y Cerrado si tiene fecha de solución", () => {
        const o = mapProductoNoConformeRow(crudo());
        assert.deepEqual([o.origen, o.regla, o.estado, o.registro_origen, o.creado_por], ["Manual", null, "Cerrado", null, "9 - Ana Pérez"]);
        assert.equal(mapProductoNoConformeRow(crudo({ fecha_solucion: null })).estado, "Abierto");
        // con la columna, manda la columna
        assert.equal(mapProductoNoConformeRow(crudo(), null, null, { origen: "manual", estado: "en_analisis" }).estado, "En análisis");
    });

    it("un PNC automático sale como Automático, con su regla, su estado y el registro que lo causó; lo identificó «Sistema MonitoreApp»", () => {
        const o = mapProductoNoConformeRow(
            crudo({ fecha_solucion: null, accion_implementada: null, created_by: "0", created_by_nombre: "0" }),
            null,
            null,
            { origen: "automatico", regla: "INV_FALTANTE", estado: "abierto", registro_origen: "Entrega de puesto #1234 · 25 nov 06:10" },
        );
        assert.deepEqual([o.origen, o.regla, o.estado, o.registro_origen, o.creado_por, o.fecha_solucion], ["Automático", "Inventario con faltante", "Abierto", "Entrega de puesto #1234 · 25 nov 06:10", "Sistema MonitoreApp", null]);
        // cerrado por quien lo completó
        assert.equal(mapProductoNoConformeRow(crudo(), null, null, { origen: "automatico", regla: "TARDIA_SIN_RELEVO", estado: "cerrado" }).estado, "Cerrado");
    });

    it("una regla que ya no existe no inventa un nombre", () => {
        assert.equal(mapProductoNoConformeRow(crudo(), null, null, { origen: "automatico", regla: "VIEJA" }).regla, null);
    });

    it("extrasPnc trae las cuatro columnas por lote; si todavía no existen (migración sin aplicar) o la consulta falla, devuelve vacío sin romper el reporte", async () => {
        const llamadas: any[] = [];
        const db: any = { c_producto_no_conforme: { findMany: async (a: any) => (llamadas.push(a), [{ id: 11, origen: "automatico", regla: "INV_ESTADO", estado: "abierto", registro_origen: "x" }]) } };
        const m = await extrasPnc(db, [11, "11", 0, -1, "x"]);
        assert.deepEqual(llamadas[0].where, { id: { in: [11] } });
        assert.deepEqual(llamadas[0].select, { id: true, origen: true, regla: true, estado: true, registro_origen: true });
        assert.equal(m.get(11)?.regla, "INV_ESTADO");
        const caida: any = { c_producto_no_conforme: { findMany: async () => { throw new Error("Unknown column 'origen'"); } } };
        const orig = console.warn;
        console.warn = () => undefined;
        try { assert.equal((await extrasPnc(caida, [11])).size, 0); } finally { console.warn = orig; }
        assert.equal((await extrasPnc(db, [])).size, 0);
    });

    it("el módulo declara origen, regla y estado como filtro y orden, y registro_origen como búsqueda; las claves existen en la fila", () => {
        for (const k of ["origen", "regla", "estado"]) {
            assert.ok(productoNoConforme.filterKeys.includes(k), `filtro ${k}`);
            assert.ok(productoNoConforme.sortKeys.includes(k), `orden ${k}`);
        }
        assert.ok(productoNoConforme.searchKeys.includes("registro_origen"));
        const keys = Object.keys(mapProductoNoConformeRow(crudo()));
        for (const k of [...productoNoConforme.searchKeys, ...productoNoConforme.filterKeys, ...productoNoConforme.sortKeys, productoNoConforme.defaultSort]) assert.ok(keys.includes(k), k);
    });
});
