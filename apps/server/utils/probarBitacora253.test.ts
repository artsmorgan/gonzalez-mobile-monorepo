import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";

// Script de la prueba del #253 contra un servidor falso con filas inventadas. Nada de datos reales.
const script = async () => import(pathToFileURL(path.resolve(__dirname, "..", "scripts", "probarBitacora253.mjs")).href) as Promise<any>;

const base = { registrado_por_cedula: null, estado: null, modificado: null, modificado_por: null, dispositivo: null, latitud: null, longitud: null, firma: null, cedula: null, puesto: "P1" };
const fila = (extra: Record<string, unknown>) => ({ id: Math.floor(Math.random() * 1e9), fecha: "2026-12-01T10:00:00", registrado_por: null, turno: null, resumen: "x", tabla: "c_puesto_notas", registro_id: 1, ...base, ...extra });

const filasBuenas = () => [
    fila({ tipo_evento: "Novedad", registro_id: 1, registrado_por: "NOMBRE SECRETO", registrado_por_cedula: "1-1111-1111", turno: "D" }),
    fila({ tipo_evento: "Incidente", tabla: "c_incidente", registro_id: 7, estado: "Cerrado", registrado_por: "OTRO NOMBRE", turno: "M" }),
    fila({ tipo_evento: "Movimiento de llave", tabla: "e_movimiento_llave", registro_id: 2 }),
    fila({ tipo_evento: "Supervisión", tabla: "c_checklist_supervision", registro_id: 3, registrado_por: "X" }),
    fila({ tipo_evento: "Actividad no cumplida", tabla: "c_marca_dia", registro_id: 5, turno: "D", resumen: "Ronda · no se cumplió en el turno D" }),
    fila({ tipo_evento: "Actividad cumplida", tabla: "e_actividades_puesto_plaza", registro_id: 9, fecha: "2026-12-01T11:00:00" }),
];
const origenBueno = () => ({
    incidentes: [{ id: 7, estado: "Solucionado" }],
    checklist_supervision: [{ id: 3 }],
    control_asistencia: [],
    cumplimiento_actividades: [{ fecha: "2026-12-01T00:00:00", faltantes: 1 }, { fecha: "2026-12-10T00:00:00", faltantes: 4 }],
});
const parametros = { desde: "2026-12-01", hasta: "2026-12-05", hoy: "2026-12-04" };
const resultado = (vs: any[], texto: string) => vs.find((v) => v.comprobacion.includes(texto))?.resultado;

describe("#253 · script de prueba de la bitácora", () => {
    it("con datos correctos todo pasa o se omite, y las llaves se anotan como no probables", async () => {
        const { verificarBitacora } = await script();
        const vs = verificarBitacora({ filas: filasBuenas(), origen: origenBueno(), ...parametros });
        assert.deepEqual(vs.filter((v: any) => v.resultado === "FALLA"), []);
        assert.equal(resultado(vs, "Las columnas nuevas"), "PASA");
        assert.equal(resultado(vs, "los incidentes traen su estado") ?? resultado(vs, "Los incidentes"), "PASA");
        assert.equal(resultado(vs, "Las llaves indican"), "OMITIDO");
        // El faltante del día 10 es de un día que no ha terminado: no cuenta.
        assert.equal(resultado(vs, "actividades no cumplidas coinciden"), "PASA");
    });

    it("detecta una columna que falta, un turno inválido y un autor inventado en llaves", async () => {
        const { verificarBitacora } = await script();
        const mal = filasBuenas();
        delete (mal[0] as any).registrado_por;
        (mal[1] as any).turno = "X";
        (mal[2] as any).registrado_por = "Inventado";
        const vs = verificarBitacora({ filas: mal, origen: origenBueno(), ...parametros });
        assert.equal(resultado(vs, "Las columnas nuevas"), "FALLA");
        assert.equal(resultado(vs, "El turno es D, M, N"), "FALLA");
        assert.equal(resultado(vs, "Donde el módulo no guarda"), "FALLA");
    });

    it("detecta incidentes con estado distinto al del reporte, y conteos que no coinciden con los reportes de origen", async () => {
        const { verificarBitacora } = await script();
        const origen = { ...origenBueno(), incidentes: [{ id: 7, estado: "No solucionado" }], checklist_supervision: [{ id: 3 }, { id: 4 }], cumplimiento_actividades: [{ fecha: "2026-12-01T00:00:00", faltantes: 3 }] };
        const vs = verificarBitacora({ filas: filasBuenas(), origen, ...parametros });
        assert.equal(resultado(vs, "Los incidentes"), "FALLA");
        assert.equal(resultado(vs, "Supervisión: la bitácora coincide"), "FALLA");
        assert.equal(resultado(vs, "actividades no cumplidas coinciden"), "FALLA");
    });

    it("una actividad cumplida con fecha fuera del periodo falla, y sin filas no hay nada que probar", async () => {
        const { verificarBitacora } = await script();
        const filas = [...filasBuenas(), fila({ tipo_evento: "Actividad cumplida", tabla: "e_actividades_puesto_plaza", registro_id: 10, fecha: "2026-11-30T23:00:00" })];
        assert.equal(resultado(verificarBitacora({ filas, origen: origenBueno(), ...parametros }), "ubican por la hora"), "FALLA");
        assert.equal(verificarBitacora({ filas: [], origen: {}, ...parametros })[0].resultado, "OMITIDO");
    });

    it("el bloque 4 compara con la consulta de toda la empresa: mismas filas del puesto, y falla si no coinciden", async () => {
        const { verificarRendimiento } = await script();
        const a = fila({ tipo_evento: "Novedad", registro_id: 1 }), b = fila({ tipo_evento: "Novedad", registro_id: 2, puesto: "P2" });
        const conAlcance = { ok: true, rows: [a], ms: 40 };
        const bien = verificarRendimiento({ conAlcance, empresa: { ok: true, rows: [a, b], ms: 900 } });
        assert.deepEqual(bien.map((v: any) => v.resultado), ["PASA", "PASA", "PASA"]);
        const mal = verificarRendimiento({ conAlcance, empresa: { ok: true, rows: [b], ms: 900 } });
        assert.equal(mal[1].resultado, "FALLA");
        assert.equal(verificarRendimiento({ conAlcance, empresa: null })[1].resultado, "OMITIDO");
    });

    it("el informe no lleva nombres, cédulas ni firmas, solo conteos", async () => {
        const { construirInforme, verificarBitacora } = await script();
        const filas = filasBuenas().map((f) => ({ ...f, firma: "FIRMA-SECRETA", dispositivo: "EQUIPO-SECRETO", latitud: 9.9, longitud: -84.1 }));
        const md = construirInforme({ verificaciones: verificarBitacora({ filas, origen: origenBueno(), ...parametros }), filas, tiempos: [{ nombre: "bitacora_puesto", ms: 12, filas: filas.length }], ...parametros, alcance: "puesto:15", generado: "2026-12-18 12:00" });
        for (const secreto of ["NOMBRE SECRETO", "OTRO NOMBRE", "1-1111-1111", "FIRMA-SECRETA", "EQUIPO-SECRETO", "9.9", "-84.1"]) assert.equal(md.includes(secreto), false, secreto);
        assert.match(md, /Filas por tipo de evento/);
        assert.match(md, /pasan/);
    });

    it("`ejecutar` lee la bitácora y los reportes de origen y cota la evidencia de una fila con firma", async () => {
        const { ejecutar } = await script();
        const filas = [fila({ tipo_evento: "Incidente", tabla: "c_incidente", registro_id: 7, estado: "Cerrado", firma: "f1", dispositivo: "d1" })];
        const pedidos: string[] = [];
        const leer = async (modulo: string, p: any) => {
            pedidos.push(`${modulo}|${p.scope}`);
            const rows = modulo === "bitacora_puesto" ? filas : modulo === "incidentes" ? [{ id: 7, estado: "Solucionado" }] : [];
            return { ok: true, status: 200, rows, ms: 5 };
        };
        const r = await ejecutar({ leer, leerEvidencia: async () => [{ firma: "f1", dispositivo: "d1", valida: true }], ...parametros, alcance: "puesto:15", conEmpresa: true });
        assert.ok(pedidos.includes("incidentes|puesto:15") && pedidos.includes("bitacora_puesto|null"));
        assert.equal(resultado(r.verificaciones, "evidencia de la fila"), "PASA");
        assert.deepEqual(r.verificaciones.filter((v: any) => v.resultado === "FALLA"), []);
    });

    it("solo se acepta una API dinámica local o de pruebas", async () => {
        const { esLocal } = await script();
        for (const u of ["http://localhost:3001", "http://127.0.0.1:3001", "http://api.localhost:3001", "https://dynamic.test"]) assert.equal(esLocal(u), true, u);
        for (const u of ["https://produccion.up.railway.app", "https://ejemplo.com", "", "no-es-url"]) assert.equal(esLocal(u), false, u);
    });

    it("`main` valida los argumentos y pide los lectores; con ellos escribe el informe sin datos personales", async () => {
        const { main } = await script();
        const mudo = console.error, log = console.log;
        console.error = () => undefined;
        console.log = () => undefined;
        const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "bitacora253-"));
        try {
            const args = ["--alcance", "puesto:15", "--desde", "2026-12-01", "--hasta", "2026-12-05", "--salida", carpeta];
            assert.equal(await main(["--desde", "2026-12-01"], {}), 2);
            assert.equal(await main(args, {}), 2, "sin lectores no hay de dónde leer");
            const filas = filasBuenas();
            const leer = async (modulo: string) => ({ ok: true, status: 200, ms: 3, rows: modulo === "bitacora_puesto" ? filas : modulo === "incidentes" ? origenBueno().incidentes : modulo === "checklist_supervision" ? origenBueno().checklist_supervision : [] });
            const codigo = await main(args, { leer, leerEvidencia: async () => [] });
            // El cumplimiento vino vacío mientras la bitácora trae 1 no cumplida: eso es una falla real que el script debe señalar.
            assert.equal(codigo, 1);
            const md = fs.readFileSync(path.join(carpeta, "evidencia-253-2026-12-01.md"), "utf8");
            assert.match(md, /Prueba del #253/);
            assert.equal(md.includes("NOMBRE SECRETO"), false);
            assert.ok(JSON.parse(fs.readFileSync(path.join(carpeta, "evidencia-253-2026-12-01.json"), "utf8")).verificaciones.length > 5);
        } finally { console.error = mudo; console.log = log; fs.rmSync(carpeta, { recursive: true, force: true }); }
    });
});
