import { test } from "node:test";
import assert from "node:assert/strict";
import { pruebasDeArchivo, rutaConcreta, rutasRegistradas } from "./pruebaPermisos";

test("rutaConcreta usa identificadores que no existen", () => {
    assert.equal(rutaConcreta("visitors/route.ts"), "/api/visitors");
    assert.equal(rutaConcreta("nomenclators\\[tipo]\\[id]\\route.ts"), "/api/nomenclators/no-existe/999999999");
});

test("pruebasDeArchivo solo incluye escrituras con permiso", () => {
    const codigo = "export async function GET() {}\nexport async function PUT() {}\nexport const DELETE = handler;";
    assert.deepEqual(pruebasDeArchivo("visitors/[id]/route.ts", codigo), [
        { metodo: "PUT", ruta: "/api/visitors/999999999", permiso: "bitacora.registro-de-personas" },
        { metodo: "DELETE", ruta: "/api/visitors/999999999", permiso: "bitacora.registro-de-personas" },
    ]);
    assert.deepEqual(pruebasDeArchivo("activities/route.ts", codigo), []);
    assert.deepEqual(pruebasDeArchivo("puestos/[id]/notas/route.ts", codigo), []);
});

test("rutasRegistradas lee los registros, también escapados, y sin repetirlos", () => {
    const registro = '{"guardify_permission":{"mode":"observe","kind":"route","permission":"a.b","route":"/api/x","method":"POST"}}';
    const logs = [`2026-12-16 ${registro}`, registro, JSON.stringify({ message: registro }), "otra línea"].join("\n");
    assert.deepEqual([...rutasRegistradas(logs)], [["POST /api/x", "a.b"]]);
});
