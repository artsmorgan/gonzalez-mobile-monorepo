import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { agregarSeccionDocumentos, construirSeccionDocumentos, extensionDeArchivo, guardarArchivosDeDocumentos, sinPrefijoDataUrl, tipoDeArchivoPorMime } from "./checklistSupervisionArchivos";

describe("archivos del checklist de supervisión: tipo y extensión", () => {
  it("clasifica por MIME y, si falta, por extensión", () => {
    assert.equal(tipoDeArchivoPorMime("image/png"), "image");
    assert.equal(tipoDeArchivoPorMime("video/mp4"), "video");
    assert.equal(tipoDeArchivoPorMime("audio/mpeg"), "audio");
    assert.equal(tipoDeArchivoPorMime("application/pdf"), "file");
    assert.equal(tipoDeArchivoPorMime("", "JPG"), "image");
  });
  it("la extensión sale del nombre o del MIME", () => {
    assert.equal(extensionDeArchivo("foto.JPEG", "image/jpeg"), "jpg");
    assert.equal(extensionDeArchivo("audio", "audio/mp4"), "m4a");
    assert.equal(extensionDeArchivo("x", "application/x-raro"), "bin");
    assert.equal(sinPrefijoDataUrl("data:image/png;base64,QUJD"), "QUJD");
  });
});

describe("guardar archivos de documentos: bucket + tabla", () => {
  const cambios = [
    { tipo: "validar", documentoId: 5 },
    { tipo: "editar", documentoId: 7, archivos: [{ nombre: "carne.jpg", mime: "image/jpeg", file_base64: "QUJD" }, { nombre: "nota.pdf", mime: "application/pdf", file_base64: "data:application/pdf;base64,REVG" }] },
  ];
  it("sube cada archivo a checklist-supervision/{id} y lo registra en c_archivos_checklist_supervision con su documento", async () => {
    const subidas: any[] = [];
    const filas: any[] = [];
    const r = await guardarArchivosDeDocumentos({
      req: {},
      checklistId: 99,
      cambios,
      subir: async (p: any) => { subidas.push(p); return { files: [{ name: `bucket-${subidas.length}`, original_name: p.files[0].original_name }] }; },
      llamar: async (p: any) => { filas.push(p.data); return {}; },
    });
    assert.equal(subidas.length, 2);
    assert.ok(subidas.every((s) => s.folderPath === "checklist-supervision/99"));
    assert.equal(subidas[1].files[0].file_base64, "REVG");
    assert.deepEqual(filas.map((f) => [f.table, f.data.type, f.data.origen, f.data.documento_id, f.data.checklist_id]), [
      ["c_archivos_checklist_supervision", "image", "documento", 7, 99],
      ["c_archivos_checklist_supervision", "file", "documento", 7, 99],
    ]);
    assert.deepEqual(r.porDocumento.get(7)?.map((a) => a.name), ["bucket-1", "bucket-2"]);
    assert.deepEqual(r.errores, []);
  });
  it("un archivo que falla se omite y se informa; el resto sigue", async () => {
    let n = 0;
    const r = await guardarArchivosDeDocumentos({
      req: {}, checklistId: 1, cambios,
      subir: async () => { n++; if (n === 1) throw new Error("bucket caído"); return { files: [{ name: "ok" }] }; },
      llamar: async () => ({}),
    });
    assert.deepEqual(r.porDocumento.get(7)?.map((a) => a.name), ["ok"]);
    assert.equal(r.errores.length, 1);
  });
});

describe("sección «documentos» de la evaluación", () => {
  const snap = [{ id: 7, tipo: { codigo: "C", nombre: "Carné" }, subtipos: [{ codigo: "S", nombre: "Armas" }], numero: "1", emision: "2026-01-01", vence: "2027-01-01", estado: "VIGENTE", activo: true, origen: "APP", fijado: false, motivoRechazo: "no va", anulado: null, pendientes: ["Validar"], archivos: [{ id: 1, nombre: "a.jpg", mime: "image/jpeg", tamano: 10 }], archivosNuevos: [] }];
  it("incluye lo mostrado y los archivos guardados; el motivo de rechazo solo si está rechazado", () => {
    const s = construirSeccionDocumentos({ empleadoId: 3, documentos: snap, archivosGuardados: new Map([[7, [{ name: "b-1", type: "image", extension: "jpg", original_name: "carne.jpg", mime: "image/jpeg" }]]]) });
    assert.equal(s.id, "documentos");
    assert.deepEqual(s.subsections, []);
    const d = s.documentos[0];
    assert.equal(d.motivo_rechazo, null);
    assert.deepEqual(d.cambios, ["Validar"]);
    assert.equal(d.archivos[0].name, "b-1");
    const rech = construirSeccionDocumentos({ empleadoId: 3, documentos: [{ ...snap[0], estado: "RECHAZADO" }], archivosGuardados: new Map() });
    assert.equal(rech.documentos[0].motivo_rechazo, "no va");
  });
  it("sin documentos no agrega nada; con ellos reemplaza la sección anterior", () => {
    assert.equal(construirSeccionDocumentos({ empleadoId: 1, documentos: [], archivosGuardados: new Map() }), null);
    const ev = [{ id: "a" }, { id: "documentos", viejo: true }];
    assert.deepEqual(agregarSeccionDocumentos(ev, null), ev);
    const out = agregarSeccionDocumentos(ev, { id: "documentos", nuevo: true }) as any[];
    assert.deepEqual(out.map((x) => x.id), ["a", "documentos"]);
    assert.equal(out[1].nuevo, true);
  });
});

describe("rutas de archivos del checklist y compatibilidad con imágenes anteriores", () => {
  const leer = (p: string) => fs.readFileSync(p, "utf8");
  it("get-image / get-video / get-audio / get-file existen y comparten el ayudante", () => {
    for (const r of ["get-image", "get-video", "get-audio", "get-file"]) assert.match(leer(`app/api/checklist-supervision/[id]/${r}/[name]/route.ts`), /servirArchivoDeChecklist/);
  });
  it("las imágenes nuevas van a la tabla nueva y las anteriores se siguen buscando en la vieja", () => {
    assert.match(leer("app/api/checklist-supervision/evaluationImages.ts"), /c_archivos_checklist_supervision/);
    assert.doesNotMatch(leer("app/api/checklist-supervision/evaluationImages.ts"), /table: "c_imagenes_checklist_supervision"/);
    const s = leer("app/api/checklist-supervision/servirArchivo.ts");
    assert.match(s, /c_imagenes_checklist_supervision/);
    assert.match(s, /c_archivos_checklist_supervision/);
  });
});
