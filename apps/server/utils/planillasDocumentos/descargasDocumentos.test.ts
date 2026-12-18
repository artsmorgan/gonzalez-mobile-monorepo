import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const mobile = (...p: string[]) => fs.readFileSync(path.join(__dirname, "..", "..", "..", "mobile", ...p), "utf8");

describe("descargas de documentos en la app (#documentos del checklist)", () => {
    const hook = mobile("hooks", "planillasDocumentos.ts");
    const lista = mobile("components", "ChecklistDocumentosLista.tsx");
    const pantalla = mobile("screens", "ChecklistSupervisionScreen.tsx");

    it("no usan la descarga nativa (sin cabeceras de la app, el servidor respondía 403): pasan por authedFetch", () => {
        assert.equal(/downloadFileAsync\s*\(/.test(hook), false);
        assert.equal(/downloadFileAsync\s*\(/.test(lista), false);
        assert.match(hook, /authedFetch\(\{ url: p\.url/);
        assert.match(lista, /descargarUrlACache\(/);
    });
    it("los documentos de Planillas viajan con el token del sistema en la cabecera", () => {
        assert.match(hook, /init: \{ method: 'GET', headers: cabecera\(p\.token\) \}/);
    });
    it("las descargas son solo para ver: viven en el cache y se borran al terminar o descartar el formulario", () => {
        assert.match(hook, /new File\(Paths\.cache, p\.nombreLocal\)/);
        assert.match(hook, /export function borrarDescargasDocumentos/);
        assert.match(pantalla, /borrarDescargasDocumentos\(\);\s*\};/); // resetForm (también lo usa cancelar)
        assert.match(pantalla, /docsPlanillasHandledRef\.current = true;[^\n]*\n\s*borrarDescargasDocumentos\(\);/); // tras guardar
    });
    it("la lista recibe la sesión para poder descargar", () => {
        assert.match(pantalla, /refreshAccessToken=\{refreshAccessToken\}\s*logout=\{logout\}/);
    });
});
