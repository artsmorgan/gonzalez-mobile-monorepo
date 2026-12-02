import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { normalizeCedula, sameCedula } from "../../mobile/hooks/cedulaGuardify";
import { GUARDIFY_ROUTE_SCREENS, GUARDIFY_SCREENS, guardifyGoverns, routeBlockedByGuardify, screenVisible, type GuardifyAccess } from "../../mobile/hooks/guardifyMenu";
import { commandEffect } from "../../mobile/hooks/guardifyLogic";

const mobile = path.resolve(__dirname, "..", "..", "mobile");
const leer = (rel: string) => fs.readFileSync(path.join(mobile, rel), "utf8").replace(/\r\n/g, "\n");

const ACTA = GUARDIFY_SCREENS["acta-entrega-productos"]!;
const operativo: GuardifyAccess = { externalUserId: "1-0234-0567", role: "Operativo", grants: ["bitacora.registro-de-personas"], conditions: {} };
const supervisor: GuardifyAccess = { ...operativo, role: "Supervisor", grants: [ACTA, GUARDIFY_SCREENS["notes"]!] };
const CEDULA = "102340567";

describe("#248 · la cédula de la app y la de Guardify se comparan sin guiones ni espacios", () => {
    it("normaliza y compara", () => {
        assert.equal(normalizeCedula(" 1-0234-0567 "), "102340567");
        assert.equal(normalizeCedula("1.0234.0567"), "102340567");
        assert.equal(normalizeCedula("abc-12"), "ABC12");
        for (const [a, b] of [["1-0234-0567", "102340567"], ["102340567", "1 0234 0567"], ["e-123", "E123"]]) assert.equal(sameCedula(a, b), true, `${a} / ${b}`);
        assert.equal(sameCedula("102340567", "102340568"), false);
    });

    it("una cédula vacía o ausente nunca coincide, ni con otra vacía", () => {
        for (const v of ["", " ", "-", null, undefined]) {
            assert.equal(sameCedula(v, v), false, String(v));
            assert.equal(sameCedula(v, CEDULA), false, String(v));
            assert.equal(sameCedula(CEDULA, v), false, String(v));
        }
    });

    it("Guardify gobierna a la persona aunque la cédula venga con guiones (antes el menú volvía a la regla de siempre)", () => {
        assert.equal(guardifyGoverns(operativo, CEDULA), true);
        assert.equal(guardifyGoverns(operativo, "1-0234-0567"), true);
        assert.equal(guardifyGoverns(operativo, "999999999"), false, "la sesión de otra persona no manda");
        assert.equal(guardifyGoverns(operativo, null), false);
        assert.equal(guardifyGoverns(null, CEDULA), false);
        // y el enlace se oculta con el rol de Guardify, no con la regla de siempre
        const ctx = { marca: "vigente", division: "Administrativos" };
        assert.equal(screenVisible("acta-entrega-productos", { access: operativo, cedula: CEDULA, legacy: true, context: ctx }), false);
        assert.equal(screenVisible("acta-entrega-productos", { access: supervisor, cedula: CEDULA, legacy: false, context: ctx }), true);
    });

    it("la orden remota de cerrar sesión también reconoce la cédula con otro formato", () => {
        assert.equal(commandEffect("LOGOUT_USER", { externalUserId: "1-0234-0567" }, CEDULA), "logout");
        assert.equal(commandEffect("LOGOUT_USER", { externalUserId: "1-0234-0568" }, CEDULA), "none");
        assert.equal(commandEffect("LOGOUT_USER", { externalUserId: "1-0234-0567" }, null), "none");
    });
});

describe("#248 · una pantalla de módulo sin permiso no se abre", () => {
    it("Operativo sin el permiso de Acta de entrega: la pantalla queda bloqueada; con el permiso, no", () => {
        assert.equal(routeBlockedByGuardify("ActaEntregaProductos", { access: operativo, cedula: CEDULA }), ACTA);
        assert.equal(routeBlockedByGuardify("ActaEntregaProductos", { access: supervisor, cedula: CEDULA }), null);
        assert.equal(routeBlockedByGuardify("Notes", { access: operativo, cedula: CEDULA }), GUARDIFY_SCREENS["notes"]);
        assert.equal(routeBlockedByGuardify("Notes", { access: supervisor, cedula: CEDULA }), null);
    });

    it("sin sesión de Guardify propia rige la regla de siempre: no se bloquea nada", () => {
        assert.equal(routeBlockedByGuardify("ActaEntregaProductos", { access: null, cedula: CEDULA }), null);
        assert.equal(routeBlockedByGuardify("ActaEntregaProductos", { access: operativo, cedula: "999999999" }), null);
        assert.equal(routeBlockedByGuardify("ActaEntregaProductos", { access: operativo, cedula: null }), null);
    });

    it("las pantallas básicas y las que la app abre por su cuenta nunca se bloquean", () => {
        for (const r of ["Home", "Login", "EmployeeProfile", "MarcarIngresoSalida", "LunchTime", "DigitalSignature", "Jerarquia", "MisPuestos", "Notifications", "RutaQueNoExiste", "", null, undefined]) {
            assert.equal(routeBlockedByGuardify(r as string, { access: { ...operativo, grants: [] }, cedula: CEDULA }), null, String(r));
        }
    });

    it("cada ruta del mapa existe en el navegador, apunta a su pantalla del menú y a un permiso de Guardify", () => {
        const app = leer("App.tsx");
        const menu = leer("components/SlideMenu.tsx");
        for (const [ruta, pantalla] of Object.entries(GUARDIFY_ROUTE_SCREENS)) {
            assert.ok(GUARDIFY_SCREENS[pantalla], `${ruta} → ${pantalla} sin permiso`);
            assert.ok(app.includes(`<Stack.Screen name="${ruta}"`), `${ruta} no es una pantalla del navegador`);
            assert.ok(menu.includes(`navigate('${ruta}')`), `${ruta} no la abre el menú`);
            assert.ok(menu.includes(`canSee('${pantalla}'`), `${pantalla} no está en el menú`);
        }
    });

    it("App.tsx comprueba el permiso al cambiar de pantalla, vuelve a Inicio y avisa", () => {
        const app = leer("App.tsx");
        assert.match(app, /import \{ routeBlockedByGuardify \} from '\.\/hooks\/guardifyMenu'; import \{ getGuardifySnapshot \} from '\.\/hooks\/guardifyClient';/);
        assert.match(app, /if \(routeBlockedByGuardify\(navigationRef\.current\?\.getCurrentRoute\(\)\?\.name, \{ access: getGuardifySnapshot\(\)\.access, cedula: employee\?\.cedula \}\)\) \{\s*Alert\.alert\('Sin permiso', 'No tienes permiso para ver esta pantalla\.'\);\s*navigationRef\.current\?\.navigate\('Home'\);/);
    });
});
