import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { PncAutoDeps } from "./crearPncAutomatico";
import { descripcionInventario, evaluarInventario, parseArticulos, pncDeInventario, textoRegistro, type PncInventarioInput } from "./inventario";
import { CONFIG_PNC_DEFECTO } from "./reglas";

const server = path.resolve(__dirname, "..", "..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8").replace(/\r\n/g, "\n");

const art = (o: Record<string, unknown> = {}) => ({ id: 1, nombre: "Extintor", tipo: "Plan", cantidad_requerida: 2, cantidad_real: 2, estado: "Bueno", observaciones: "", ...o });

describe("#231 · evaluar el inventario del puesto", () => {
    it("un inventario completo y en buen estado no acusa nada", () => {
        assert.deepEqual(evaluarInventario([art(), art({ nombre: "Radio", estado: "bueno" }), art({ nombre: "Linterna", estado: "" }), art({ nombre: "Llave", estado: undefined })]), { estado: [], faltante: [] });
    });

    it("INV_ESTADO: cualquier estado distinto de Bueno (Malo, No está, con o sin tilde)", () => {
        const r = evaluarInventario([art({ nombre: "A", estado: "Malo" }), art({ nombre: "B", estado: "No está" }), art({ nombre: "C", estado: "no esta" }), art({ nombre: "D" })]);
        assert.deepEqual(r.estado.map((h) => h.nombre), ["A", "B", "C"]);
        assert.deepEqual(r.faltante, []);
    });

    it("INV_FALTANTE: la cantidad real menor que la requerida, aunque el estado sea Bueno (el caso que hoy no genera nada)", () => {
        const r = evaluarInventario([art({ nombre: "Extintor", cantidad_real: 1, cantidad_requerida: 2, estado: "Bueno" })]);
        assert.deepEqual(r.estado, []);
        assert.deepEqual(r.faltante.map((h) => [h.nombre, h.real, h.requerida]), [["Extintor", 1, 2]]);
        // lo que más hay de lo pedido, o igual, no es faltante
        assert.deepEqual(evaluarInventario([art({ cantidad_real: 3 }), art({ cantidad_real: 2 })]).faltante, []);
    });

    it("usa `cantidad_necesaria` si viene (la del contrato) y, si no, `cantidad_requerida`; textos y números como texto también valen", () => {
        assert.equal(evaluarInventario([{ nombre: "X", cantidad_necesaria: "3", cantidad_requerida: 1, cantidad_real: "2", estado: "Bueno" }]).faltante.length, 1);
        assert.equal(evaluarInventario([{ nombre: "X", cantidad_requerida: "2", cantidad_real: "1" }]).faltante.length, 1);
    });

    it("un artículo sin contar o sin cantidad requerida no es un faltante", () => {
        const r = evaluarInventario([art({ cantidad_real: undefined }), art({ cantidad_real: null }), art({ cantidad_real: "" }), art({ cantidad_requerida: 0, cantidad_real: 0 }), art({ cantidad_requerida: undefined, cantidad_real: 0 }), art({ cantidad_requerida: -1, cantidad_real: -5 })]);
        assert.deepEqual(r.faltante, []);
        // una cantidad real de 0 informada SÍ cuenta
        assert.equal(evaluarInventario([art({ cantidad_real: 0 })]).faltante.length, 1);
    });

    it("un mismo artículo puede salir en las dos listas (por ejemplo «No está», con 0 de 2)", () => {
        const r = evaluarInventario([art({ nombre: "Radio", estado: "No está", cantidad_real: 0 })]);
        assert.deepEqual([r.estado.length, r.faltante.length], [1, 1]);
    });

    it("acepta la lista o su JSON y tolera basura sin lanzar", () => {
        const lista = [art({ estado: "Malo" })];
        assert.equal(evaluarInventario(JSON.stringify(lista)).estado.length, 1);
        for (const v of [null, undefined, "", "no es json", "{}", 5, {}, [null, 3, "x", []]]) assert.deepEqual(evaluarInventario(v), { estado: [], faltante: [] }, String(v));
        assert.deepEqual(parseArticulos('{"a":1}'), []);
        assert.equal(evaluarInventario([{ estado: "Malo" }]).estado[0]!.nombre, "Artículo");
    });
});

describe("#231 · texto del PNC", () => {
    it("lista los artículos con su estado y, en faltantes, la cantidad contra la del contrato", () => {
        const h = evaluarInventario([art({ nombre: "Extintor", estado: "Malo", observaciones: "Sin carga" }), art({ nombre: "Radio", estado: "No está", cantidad_real: 0 })]);
        assert.equal(descripcionInventario("INV_ESTADO", h.estado), "Se detectaron artículos del inventario del puesto en mal estado:\n- Extintor: estado Malo (Sin carga)\n- Radio: estado No está");
        assert.equal(descripcionInventario("INV_FALTANTE", h.faltante), "Se detectaron artículos del inventario del puesto con faltante (cantidad menor que la del contrato):\n- Radio: 0 de 2 unidades");
    });

    it("recorta la lista a 30 artículos y dice cuántos más hay", () => {
        const h = evaluarInventario(Array.from({ length: 35 }, (_, i) => art({ nombre: `A${i}`, estado: "Malo" })));
        const t = descripcionInventario("INV_ESTADO", h.estado).split("\n");
        assert.equal(t.length, 1 + 30 + 1);
        assert.equal(t[t.length - 1], "… y 5 más.");
    });

    it("el registro de origen es legible: «Entrega de puesto #1234 · 25 nov 06:10»", () => {
        assert.equal(textoRegistro("Entrega de puesto", 1234, new Date("2026-11-25T06:10:00Z")), "Entrega de puesto #1234 · 25 nov 06:10");
        assert.equal(textoRegistro("Checklist de supervisión", 7, new Date("2026-01-03T14:05:00Z")), "Checklist de supervisión #7 · 3 ene 14:05");
        assert.equal(textoRegistro("Actividad", 9), "Actividad #9");
        assert.equal(textoRegistro("Actividad", 9, new Date("no")), "Actividad #9");
    });
});

function fakeDeps(o: Partial<PncAutoDeps> = {}) {
    const creados: Record<string, any>[] = [];
    const deps: PncAutoDeps = {
        hoy: () => "2026-11-25",
        ubicacionDePuesto: async () => ({ cliente: 5, corpo: 30, empresa: 1, division: 9, contrato: 20 }),
        buscarAbierto: async () => null,
        buscarPorClave: async () => null,
        crear: async (d) => (creados.push(d), { id: 800 + creados.length }),
        config: async () => CONFIG_PNC_DEFECTO,
        notificar: async () => undefined,
        registrarError: () => undefined,
        ...o,
    };
    return { deps, creados };
}
const entrada = (articulos: unknown): PncInventarioInput => ({ registro: { tabla: "e_registro_entrega_puesto", id: 1234, texto: "Entrega de puesto #1234 · 25 nov 06:10" }, puestoId: 40, personaOrigino: "E100 - Ana Soto", articulos });

describe("#231 · registrar el PNC de inventario", () => {
    it("mal estado Y faltante: dos PNC del mismo registro, uno por regla, cada uno con su lista", async () => {
        const { deps, creados } = fakeDeps();
        const r = await pncDeInventario(deps, entrada([art({ nombre: "Extintor", estado: "Malo" }), art({ nombre: "Radio", cantidad_real: 1 })]));
        assert.deepEqual([r.estado?.status, r.faltante?.status], ["creado", "creado"]);
        assert.deepEqual(creados.map((c) => c.regla), ["INV_ESTADO", "INV_FALTANTE"]);
        assert.deepEqual(creados.map((c) => c.tipo_servicio_no_conforme), ["Inventario en mal estado", "Inventario con faltante"]);
        assert.match(creados[0]!.descripcion, /Extintor: estado Malo/);
        assert.match(creados[1]!.descripcion, /Radio: 1 de 2 unidades/);
        assert.deepEqual(creados.map((c) => [c.registro_tabla, c.registro_id, c.puesto_id, c.persona_origino_pnc, c.origen, c.estado]), Array(2).fill(["e_registro_entrega_puesto", 1234, 40, "E100 - Ana Soto", "automatico", "abierto"]));
        assert.notEqual(creados[0]!.clave_unica, creados[1]!.clave_unica);
    });

    it("solo la regla que aplica; sin hallazgos no se crea nada", async () => {
        const a = fakeDeps();
        const ra = await pncDeInventario(a.deps, entrada([art({ estado: "Malo" })]));
        assert.deepEqual([ra.estado?.status, ra.faltante], ["creado", undefined]);
        const b = fakeDeps();
        const rb = await pncDeInventario(b.deps, entrada([art(), art({ nombre: "Radio" })]));
        assert.deepEqual([rb, b.creados.length], [{}, 0]);
    });

    it("no duplica mientras haya uno abierto de la misma regla y registro (por ejemplo al volver a marcar o editar)", async () => {
        const { deps, creados } = fakeDeps({ buscarAbierto: async (regla) => (regla === "INV_ESTADO" ? { id: 55 } : null) });
        const r = await pncDeInventario(deps, entrada([art({ estado: "Malo" }), art({ nombre: "Radio", cantidad_real: 0 })]));
        assert.deepEqual([r.estado, r.faltante?.status], [{ status: "duplicado", id: 55 }, "creado"]);
        assert.deepEqual(creados.map((c) => c.regla), ["INV_FALTANTE"]);
    });

    it("NUNCA lanza: ni con la base caída ni con una entrada rara", async () => {
        const caida = fakeDeps({ buscarAbierto: async () => { throw new Error("BD caída"); } });
        const r = await pncDeInventario(caida.deps, entrada([art({ estado: "Malo" })]));
        assert.equal(r.estado?.status, "error");
        assert.deepEqual(await pncDeInventario(fakeDeps().deps, entrada(undefined)), {});
        assert.deepEqual(await pncDeInventario(fakeDeps().deps, null as any), {});
    });
});

describe("#231 · las tres rutas que revisan inventario", () => {
    it("la actividad de inventario lo evalúa al marcarla, con su registro y los artículos revisados", () => {
        const s = leer("app/api/activities/[id]/route.ts");
        assert.match(s, /import \{ pncDeInventarioDesdeRuta \} from "\.\.\/\.\.\/\.\.\/\.\.\/utils\/pnc\/pncAutomaticoDeps"; import \{ textoRegistro \} from "\.\.\/\.\.\/\.\.\/\.\.\/utils\/pnc\/inventario";/);
        assert.match(s, /await pncDeInventarioDesdeRuta\(req, \{\s*registro: \{ tabla: "e_actividades_puesto_plaza", id: Number\(actividad_marcada\.id\)/);
        assert.match(s, /articulos: articlesForEvaluation,\s*\}\);/);
        // dentro del `try` de los artículos de revisión: un fallo no deshace el marcado
        assert.ok(s.indexOf("pncDeInventarioDesdeRuta(req") < s.indexOf("Error procesando artículos de revisión"));
    });

    it("la entrega de puesto lo evalúa al registrarla, con el id del registro creado", () => {
        const s = leer("app/api/entrega-puestos/route.ts");
        assert.match(s, /await pncDeInventarioDesdeRuta\(req, \{\s*registro: \{ tabla: "e_registro_entrega_puesto", id: Number\(nuevoRegistro\.id\)/);
        assert.match(s, /puestoId: parseInt\(String\(puesto_id\)\),[\s\S]*?articulos: articulos_puesto,/);
    });

    it("el checklist de supervisión lo evalúa al registrarse y al actualizarse (función compartida) y las dos rutas le pasan el registro", () => {
        const f = leer("app/api/checklist-supervision/articulosMantenimiento.ts");
        assert.match(f, /await pncDeInventarioDesdeRuta\(req, \{\s*registro: \{ tabla: "c_checklist_supervision", id: registroId/);
        assert.match(leer("app/api/checklist-supervision/route.ts"), /await pncDeChecklist\(\{[\s\S]*?registroId: Number\(created\.id\),/);
        assert.match(leer("app/api/checklist-supervision/[id]/route.ts"), /await pncDeChecklist\(\{[\s\S]*?registroId: id,/);
    });

    it("los módulos no cambian el equipo del puesto: solo lo hace /api/articulo-mantenimiento/sincronizar", () => {
        for (const ruta of [
            "app/api/activities/[id]/route.ts",
            "app/api/activities/equipo/[id]/route.ts",
            "app/api/checklist-supervision/route.ts",
            "app/api/checklist-supervision/[id]/route.ts",
            "app/api/checklist-supervision/articulosMantenimiento.ts",
            "app/api/entrega-puestos/route.ts",
        ]) {
            assert.doesNotMatch(leer(ruta), /createReport\(|updateReport\(|action: "(POST|UPDATE)",\s*table: "c_articulo_mantenimiento"/, ruta);
        }
    });
});
