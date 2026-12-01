import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { leTocaAlDia } from "./cumplirPorFormulario";
import { TIPOS_FORMULARIO, tipoFormulario, validarTipoFormulario } from "./tiposFormulario";

const server = path.resolve(__dirname, "../..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8");

test("el catálogo trae los 10 formularios «como Inventario» y los 14 «cuando aplica» de la lista del cliente", () => {
    assert.equal(TIPOS_FORMULARIO.filter((t) => t.grupo === "inventario").length, 10);
    assert.equal(TIPOS_FORMULARIO.filter((t) => t.grupo === "cuando_aplica").length, 14);
    assert.equal(new Set(TIPOS_FORMULARIO.map((t) => t.id)).size, 24);
});

test("solo se crean actividades de formularios conectados; vacío es una actividad normal", () => {
    assert.deepEqual(validarTipoFormulario(undefined), { ok: true, tipo: null });
    assert.deepEqual(validarTipoFormulario("entrega_puesto"), { ok: true, tipo: "entrega_puesto" });
    assert.deepEqual(validarTipoFormulario("tiempo_alimentacion"), { ok: true, tipo: "tiempo_alimentacion" });
    assert.equal(validarTipoFormulario("checklist_supervision").ok, false);
    assert.equal(validarTipoFormulario("inventado").ok, false);
    assert.equal(tipoFormulario("incidentes")?.grupo, "cuando_aplica");
});

test("le toca al día: diaria según vigencia y «cuando aplica» mientras esté vigente", () => {
    const diaria = JSON.stringify({ type: "daily", interval: 1 });
    const cuando = JSON.stringify({ type: "on-demand", interval: 1, endType: "never", title: "Cuando aplica" });
    assert.equal(leTocaAlDia({ frecuencia: diaria, fecha_inicio: "2026-12-01" }, new Date("2026-12-05T00:00:00.000Z")), true);
    assert.equal(leTocaAlDia({ frecuencia: diaria, fecha_inicio: "2026-12-10" }, "2026-12-05"), false);
    assert.equal(leTocaAlDia({ frecuencia: cuando, fecha_inicio: "2026-12-01", fecha_fin: null }, "2026-12-20"), true);
    assert.equal(leTocaAlDia({ frecuencia: cuando, fecha_inicio: "2026-12-01", fecha_fin: "2026-12-10" }, "2026-12-20"), false);
});

test("los formularios conectados cumplen la actividad y el marcado a mano se rechaza", () => {
    assert.match(leer("app/api/lunch-time/route.ts"), /cumplirActividadesPorFormulario\(req, \{ tipo: "tiempo_alimentacion"/);
    const entrega = leer("app/api/entrega-puestos/route.ts");
    assert.match(entrega, /cumplirActividadesPorFormulario\(req, \{ tipo: "entrega_puesto"/);
    assert.match(entrega, /registro_tabla: "e_registro_entrega_puesto"/);
    const put = leer("app/api/activities/[id]/route.ts");
    assert.match(put, /if \(actividad\.tipo_formulario\)[\s\S]*?status: 409/);
    assert.match(leer("app/api/activities/route.ts"), /validarTipoFormulario\(tipo_formulario\)/);
    for (const t of TIPOS_FORMULARIO.filter((x) => x.conectado)) assert.ok(["tiempo_alimentacion", "entrega_puesto"].includes(t.id));
});
