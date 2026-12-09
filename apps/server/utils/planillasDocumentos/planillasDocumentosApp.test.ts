import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { camposDeDocumentoGuardado, instantaneaDeDocumento, rutaDeArchivoChecklist, seccionDocumentos, accionesDisponibles, agregarCambio, archivosLocalesDe, camposVisibles, estaValidado, tipoDeArchivo, tituloDelDocumento, tokenDocsVigente, vistaDelDocumento, type CambioDoc, type DocPlanillas } from "../../../mobile/hooks/planillasDocumentosLogic";

const doc = (o: Partial<DocPlanillas> = {}): DocPlanillas => ({
    id: 10, tipo: { codigo: "LICENCIA_CONDUCIR", nombre: "Licencias" }, subtipos: [{ codigo: "B3", nombre: "Tipo B3" }], numero: null, emision: "2026-12-03", vence: "2023-04-19",
    estado: "VENCIDO", activo: true, origen: "MIGRACION", motivoRechazo: "no debería verse", archivos: [], fijado: false, anulado: null, ...o,
});

describe("documentos de Planillas en la app: qué se muestra", () => {
    it("tipo y subtipos aparte; sin subtipos no se muestra nada de ellos", () => {
        assert.deepEqual(tituloDelDocumento(doc()), { tipo: "Licencias", subtipos: ["Tipo B3"] });
        assert.deepEqual(tituloDelDocumento(doc({ subtipos: [] })).subtipos, []);
    });
    it("el motivo del rechazo solo sale con el estado RECHAZADO; no salen renovacionDe ni completarDatos", () => {
        const etiquetas = (d: DocPlanillas) => camposVisibles(d).map((c) => c.etiqueta);
        assert.equal(etiquetas(doc()).includes("Motivo del rechazo"), false);
        assert.equal(etiquetas(doc({ estado: "RECHAZADO", motivoRechazo: "borroso" })).includes("Motivo del rechazo"), true);
        assert.equal(etiquetas(doc()).some((e) => /renovaci|completar/i.test(e)), false);
    });
});

describe("botones por estado", () => {
    it("por validar: Validar y Rechazar", () => assert.deepEqual(accionesDisponibles(doc({ estado: "POR_VALIDAR" })), ["validar", "rechazar"]));
    it("validado: Fijar (o Liberar si está fijado) y Anular", () => {
        assert.equal(estaValidado(doc({ estado: "VIGENTE" })), true);
        assert.deepEqual(accionesDisponibles(doc({ estado: "VIGENTE" })), ["fijar", "anular"]);
        assert.deepEqual(accionesDisponibles(doc({ estado: "VIGENTE", fijado: true })), ["liberar", "anular"]);
    });
    it("rechazado o anulado: sin acciones", () => {
        assert.deepEqual(accionesDisponibles(doc({ estado: "RECHAZADO" })), []);
        assert.deepEqual(accionesDisponibles(doc({ estado: "VIGENTE", anulado: { motivo: "x" } })), []);
    });
});

describe("cambios pendientes", () => {
    const editar = (id: number, numero: string, archivos: string[] = []): CambioDoc => ({ tipo: "editar", documentoId: id, emision: null, vence: "2030-01-01", numero, observaciones: null, archivos: archivos.map((s) => ({ nombre: s, extension: "jpg", mime: "image/jpeg", storedFileName: s })) });
    it("se ven al instante en el documento", () => {
        const v = vistaDelDocumento(doc({ estado: "POR_VALIDAR" }), [editar(10, "A-1"), { tipo: "validar", documentoId: 10 }]);
        assert.deepEqual([v.numero, v.vence, v.estado], ["A-1", "2030-01-01", "VALIDADO"]);
        assert.equal(v.pendientes.length, 2);
    });
    it("un cambio de otro documento no afecta", () => {
        assert.equal(vistaDelDocumento(doc(), [{ tipo: "validar", documentoId: 99 }]).estado, "VENCIDO");
    });
    it("decisiones que se contradicen se reemplazan; fijar y liberar también", () => {
        let c: CambioDoc[] = [];
        c = agregarCambio(c, { tipo: "validar", documentoId: 10 });
        c = agregarCambio(c, { tipo: "rechazar", documentoId: 10, motivo: "borroso" });
        assert.deepEqual(c.map((x) => x.tipo), ["rechazar"]);
        c = agregarCambio(c, { tipo: "fijar", documentoId: 10 });
        c = agregarCambio(c, { tipo: "liberar", documentoId: 10 });
        assert.deepEqual(c.map((x) => x.tipo), ["rechazar", "liberar"]);
        c = agregarCambio(c, editar(10, "1"));
        c = agregarCambio(c, editar(10, "2"));
        assert.equal(c.filter((x) => x.tipo === "editar").length, 1);
    });
    it("los archivos del dispositivo se reúnen para borrarlos al deshacer", () => {
        assert.deepEqual(archivosLocalesDe([editar(1, "a", ["f1", "f2"]), editar(2, "b", ["f3"]), { tipo: "validar", documentoId: 3 }]).sort(), ["f1", "f2", "f3"]);
    });
});

describe("archivos y token", () => {
    it("clasifica imagen, video, audio y el resto (descarga)", () => {
        assert.equal(tipoDeArchivo("image/png"), "image");
        assert.equal(tipoDeArchivo("video/mp4"), "video");
        assert.equal(tipoDeArchivo("audio/mpeg"), "audio");
        assert.equal(tipoDeArchivo("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "x.docx"), "archivo");
        assert.equal(tipoDeArchivo(null, "foto.JPG"), "image");
    });
    it("el token vence con un margen de 30 s", () => {
        assert.equal(tokenDocsVigente(100_000, 0), true);
        assert.equal(tokenDocsVigente(20_000, 0), false);
        assert.equal(tokenDocsVigente(null, 0), false);
    });
});

describe("lo que se guarda en la evaluación (sección «documentos») y cómo se muestra en la lista", () => {
    const editar: CambioDoc = { tipo: "editar", documentoId: 10, emision: null, vence: "2030-01-01", numero: "A-1", observaciones: "ok", archivos: [{ nombre: "carne.jpg", extension: "jpg", mime: "image/jpeg", storedFileName: "f1" }] };
    it("la instantánea refleja lo que se ve: cambios aplicados, archivos nuevos y motivo solo si está rechazado", () => {
        const i = instantaneaDeDocumento(doc({ estado: "POR_VALIDAR" }), [editar, { tipo: "validar", documentoId: 10 }]);
        assert.deepEqual([i.numero, i.vence, i.estado], ["A-1", "2030-01-01", "VALIDADO"]);
        assert.deepEqual(i.pendientes, ["Edición de datos o archivos", "Validar"]);
        assert.deepEqual(i.archivosNuevos, [{ nombre: "carne.jpg", extension: "jpg", mime: "image/jpeg" }]);
        assert.equal(i.motivoRechazo, null);
        assert.equal(instantaneaDeDocumento(doc({ estado: "POR_VALIDAR" }), [{ tipo: "rechazar", documentoId: 10, motivo: "borroso" }]).motivoRechazo, "borroso");
        assert.equal(instantaneaDeDocumento(doc(), [{ tipo: "anular", documentoId: 10, motivo: "error" }]).anulado?.motivo, "error");
    });
    it("la lista muestra los campos guardados (rechazo y anulación solo si aplican)", () => {
        const base = { id: 1, tipo: { codigo: "C", nombre: "Carné" }, subtipos: [], numero: "1", emision: null, vence: "2027-01-01", estado: "VIGENTE", activo: true, origen: null, fijado: false, motivo_rechazo: "x", anulado: null, cambios: [], observaciones: null, archivos_planillas: [], archivos: [] };
        const et = (d: any) => camposDeDocumentoGuardado(d).map((c) => c.etiqueta);
        assert.equal(et(base).includes("Motivo del rechazo"), false);
        assert.equal(et({ ...base, estado: "RECHAZADO" }).includes("Motivo del rechazo"), true);
        assert.equal(et({ ...base, anulado: { motivo: "m" } }).includes("Anulado"), true);
    });
    it("encuentra la sección «documentos» en la evaluación y elige la ruta por tipo", () => {
        assert.equal(seccionDocumentos([{ id: "a", subsections: [] }]), null);
        assert.equal(seccionDocumentos("no es lista"), null);
        assert.equal(seccionDocumentos([{ id: "documentos", documentos: [{ id: 1 }] }])?.documentos.length, 1);
        assert.deepEqual(["image", "video", "audio", "file", "otro"].map(rutaDeArchivoChecklist), ["get-image", "get-video", "get-audio", "get-file", "get-file"]);
    });
});
