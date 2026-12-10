import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { leTocaAlDia } from "./cumplirPorFormulario";
import { TIPOS_FORMULARIO, tipoFormulario, tiposEquivalentes, validarTipoFormulario } from "./tiposFormulario";

const server = path.resolve(__dirname, "../..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8");

test("el catálogo trae los formularios «como Inventario» y los 14 «cuando aplica» de la lista del cliente", () => {
    assert.equal(TIPOS_FORMULARIO.filter((t) => t.grupo === "inventario").length, 8); // los 10 de la lista menos «Marcar ingreso / salida» (descartado) y «Vehículos detenidos» (cuando aplica, 2 dic)
    assert.equal(TIPOS_FORMULARIO.filter((t) => t.grupo === "cuando_aplica").length, 15);
    assert.equal(new Set(TIPOS_FORMULARIO.map((t) => t.id)).size, 23);
});

test("solo se crean actividades de formularios conectados; vacío es una actividad normal", () => {
    assert.deepEqual(validarTipoFormulario(undefined), { ok: true, tipo: null });
    assert.deepEqual(validarTipoFormulario("entrega_puesto"), { ok: true, tipo: "entrega_puesto" });
    assert.deepEqual(validarTipoFormulario("tiempo_alimentacion"), { ok: true, tipo: "tiempo_alimentacion" });
    assert.deepEqual(validarTipoFormulario("checklist_supervision"), { ok: true, tipo: "checklist_supervision" });
    assert.equal(validarTipoFormulario("marca_ingreso_salida").ok, false);
    assert.equal(validarTipoFormulario("inventado").ok, false);
    assert.equal(tipoFormulario("incidentes")?.grupo, "cuando_aplica");
});

test("le toca al día: diaria según vigencia y «cuando aplica» mientras esté vigente", () => {
    const diaria = JSON.stringify({ type: "daily", interval: 1 });
    const cuando = JSON.stringify({ type: "on-demand", interval: 1, endType: "never", title: "Cuando aplica" });
    assert.equal(leTocaAlDia({ frecuencia: diaria, fecha_inicio: "2026-12-01" }, new Date("2026-12-05T00:00:00.000Z")), true);
    assert.equal(leTocaAlDia({ frecuencia: diaria, fecha_inicio: "2026-12-10" }, "2026-12-05"), false);
    assert.equal(leTocaAlDia({ frecuencia: cuando, fecha_inicio: "2026-12-01", fecha_fin: null }, "2026-12-20"), true);
    assert.equal(leTocaAlDia({ frecuencia: JSON.stringify({ type: "on-demand", interval: 1, endType: "date", endDate: "2026-12-10" }), fecha_inicio: "2026-12-01", fecha_fin: "2026-12-10" }, "2026-12-20"), false);
});

test("los formularios conectados cumplen la actividad y el marcado a mano se rechaza", () => {
    assert.match(leer("app/api/lunch-time/route.ts"), /cumplirActividadesPorFormulario\(req, \{ tipo: "tiempo_alimentacion"/);
    const entrega = leer("app/api/entrega-puestos/route.ts");
    assert.match(entrega, /cumplirActividadesPorFormulario\(req, \{ tipo: "entrega_puesto"/);
    assert.match(entrega, /registro_tabla: "e_registro_entrega_puesto"/);
    const put = leer("app/api/activities/[id]/route.ts");
    assert.match(put, /if \(actividad\.tipo_formulario\)[\s\S]*?status: 409/);
    assert.match(leer("app/api/activities/route.ts"), /validarTipoFormulario\(tipo_formulario\)/);

});

test("la app ofrece exactamente los formularios que el servidor ya conecta, y un permiso faltante no devuelve 401", () => {
    const app = fs.readFileSync(path.resolve(server, "../mobile/hooks/formularioActividad.ts"), "utf8");
    const enApp = [...app.matchAll(/\{ id: '(\w+)', etiqueta:/g)].map((m) => m[1]).sort();
    assert.deepEqual(enApp, TIPOS_FORMULARIO.filter((t) => t.conectado).map((t) => t.id).sort());
    // Una validación que falla por permiso (`permission_denied|…`) debe ser 403: con 401 la app la toma por sesión vencida y cierra la sesión.
    for (const rel of ["app/api/puestos/[id]/ubicacion/route.ts", "app/api/evaluation/[id]/route.ts", "app/api/job-manuals/[id]/route.ts"]) {
        assert.doesNotMatch(leer(rel), /message: message \},\s*\{ status: 401 \}/, rel);
    }
});

test("cada formulario conectado cumple su actividad en la ruta que lo guarda (y la app lo ofrece con su pantalla)", () => {
    const rutas = ["acta-entrega-productos", "attendance-control", "visitors", "corporate-vehicles/[id]/uses", "vehicles", "bitacora-vehiculo-detenido", "checklist-supervision", "agenda-minuta", "apreciacion-vulnerabilidad", "opening-closing-position", "documentos-entregados", "encuesta-nps", "evaluation", "incidents", "llaves/[id]/movimientos", "llaveros/[id]/movimientos", "complaints-master", "non-conforming-product", "training", "general-induction-register", "induction-tour-record", "lunch-time", "entrega-puestos"];
    const fuentes = rutas.map((r) => leer(`app/api/${r}/route.ts`)).join(" ");
    for (const t of TIPOS_FORMULARIO.filter((x) => x.conectado)) {
        assert.ok(fuentes.includes(`tipo: "${t.id}"`), `falta conectar ${t.id}`);
    }
    const app = fs.readFileSync(path.resolve(server, "../mobile/hooks/formularioActividad.ts"), "utf8");
    for (const t of TIPOS_FORMULARIO) assert.match(app, new RegExp(`id: '${t.id}', etiqueta: '[^']+', grupo: '${t.grupo}', ruta: '\\w+'`), `la app no trae ${t.id}`);
});

test("#240: la edición cambia el tipo solo si la app lo manda, el cumplimiento usa una sola ensureEjecucion y los 6 formularios sin marca mandan su turno", () => {
    const put = leer("app/api/activities/created/[id]/route.ts");
    assert.match(put, /hasOwnProperty\.call\(body, "tipo_formulario"\)/);
    assert.match(put, /validarActividadDeFormulario\(/);
    assert.match(leer("app/api/activities/created/[id]/duplicate/route.ts"), /tipo_formulario: existing\.tipo_formulario/);
    assert.match(leer("utils/actividades/cumplirPorFormulario.ts"), /ensureEjecucion\(req,/);
    assert.match(leer("utils/createActivities.ts"), /ensureEjecucion\(req,/);
    // Formularios que no traían marca: la app manda `marca_id` y `hora_accion` al guardar (también sin conexión) y la ruta los usa.
    for (const rel of ["agenda-minuta", "non-conforming-product", "general-induction-register"]) assert.match(leer(`app/api/${rel}/route.ts`), /marcaId: marca_id, horaAccion: hora_accion/, rel);
    for (const rel of ["apreciacion-vulnerabilidad", "documentos-entregados", "corporate-vehicles/[id]/uses"]) assert.match(leer(`app/api/${rel}/route.ts`), /marcaId: body\?\.marca_id, horaAccion: body\?\.hora_accion/, rel);
    for (const f of ["NonConformingProduct", "PhysicalMinuteAgenda", "DocumentosEntregados", "ApreciacionVulnerabilidad", "GeneralInductionRegister"]) {
        assert.match(fs.readFileSync(path.resolve(server, `../mobile/screens/${f}Screen.tsx`), "utf8"), /contextoDeAccion\(\)/, f);
    }
    assert.match(fs.readFileSync(path.resolve(server, "../mobile/screens/CorporateVehiclesScreen.tsx"), "utf8"), /hora_accion: new Date\(horaAccion\)\.toISOString\(\)/);
});

test("«cuando aplica» creada sin fecha de fin (el servidor guarda fecha_fin = fecha_inicio) sigue vigente en los días siguientes; con fecha de fin, no", () => {
    const sinFin = JSON.stringify({ type: "on-demand", interval: 1, endType: "never", title: "Cuando aplica" });
    const conFin = JSON.stringify({ type: "on-demand", interval: 1, endType: "date", endDate: "2026-12-05", title: "Cuando aplica" });
    assert.equal(leTocaAlDia({ frecuencia: sinFin, fecha_inicio: "2026-12-01", fecha_fin: "2026-12-01" }, "2026-12-10"), true);
    assert.equal(leTocaAlDia({ frecuencia: conFin, fecha_inicio: "2026-12-01", fecha_fin: "2026-12-05" }, "2026-12-10"), false);
    assert.equal(leTocaAlDia({ frecuencia: conFin, fecha_inicio: "2026-12-01", fecha_fin: "2026-12-05" }, "2026-12-05"), true);
});

test("app: la fecha de la edición es la del servidor (sin restar un día) y los formularios salen en orden alfabético", async () => {
    const { fechaCalendarioDesdeServidor } = await import("../../../mobile/hooks/fechaCalendario");
    const { FORMULARIOS_ACTIVIDAD_ORDENADOS } = await import("../../../mobile/hooks/formularioActividad");
    for (const v of ["2026-12-01T00:00:00.000Z", "2026-12-01", new Date("2026-12-01T00:00:00.000Z")]) {
        const d = fechaCalendarioDesdeServidor(v);
        assert.deepEqual([d.getFullYear(), d.getMonth() + 1, d.getDate()], [2026, 12, 1]);
    }
    const nombres = FORMULARIOS_ACTIVIDAD_ORDENADOS.map((f) => f.etiqueta);
    assert.deepEqual(nombres, [...nombres].sort((a, b) => a.localeCompare(b, "es")));
    assert.equal(nombres.length, 23);
    const pantalla = fs.readFileSync(path.resolve(server, "../mobile/screens/ActivitiesScreen.tsx"), "utf8");
    // «Cuando aplica» se sugiere en los formularios de ese grupo pero se puede cambiar: el selector de frecuencia no se bloquea.
    assert.doesNotMatch(pantalla, /enabled=\{!seleccionEsCuandoAplica\(tipoActividad\)\}/);
    assert.match(pantalla, /fechaCalendarioDesdeServidor\(activity\.fecha_inicio\)/);
});

test("contador de «cuando aplica» y marca_id en todos los formularios que no lo mandaban", () => {
    const ej = leer("utils/actividades/ejecucion.ts");
    assert.match(ej, /export async function vecesRealizadaEnTurno/);
    assert.match(ej, /marcada: true, updated_at: \{ gte: p\.desde \}/);
    const ga = leer("utils/createActivities.ts");
    assert.match(ga, /veces_realizada = cuandoAplica/);
    assert.match(ga, /es_cuando_aplica: cuandoAplica,\s*veces_realizada,/);
    assert.match(leer("app/api/checklist-supervision/route.ts"), /marcaId: marca_id, horaAccion: hora_accion/);
    const m = (rel: string) => fs.readFileSync(path.resolve(server, `../mobile/${rel}`), "utf8");
    assert.match(m("screens/ActivitiesScreen.tsx"), /Realizada \$\{activity\.veces_realizada\}/);
    assert.match(m("screens/ChecklistSupervisionScreen.tsx"), /\.\.\.\(await contextoDeAccion\(\)\)/);
    assert.match(m("screens/CorporateVehiclesScreen.tsx"), /\.\.\.\(await contextoDeAccion\(\)\), \.\.\.buildUseRequestData\(horaAccion\)/);
});

test("«Uso de llaves» y «Movimiento de llaves» se cumplen con el mismo registro (decisión del 25 de noviembre, #229)", () => {
    assert.deepEqual(tiposEquivalentes("uso_llaves").sort(), ["movimiento_llaves", "uso_llaves"]);
    assert.deepEqual(tiposEquivalentes("movimiento_llaves").sort(), ["movimiento_llaves", "uso_llaves"]);
    assert.deepEqual(tiposEquivalentes("incidentes"), ["incidentes"]);
    assert.match(leer("utils/actividades/cumplirPorFormulario.ts"), /tipo_formulario: \{ in: tiposEquivalentes\(p\.tipo\) \}/);
});
