import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { crearPncAutomatico, type CrearPncInput, type PncAutoDeps } from "./crearPncAutomatico";
import {
    CONFIG_PNC_DEFECTO,
    ESTADOS_PNC_ABIERTOS,
    PERSONA_SISTEMA_PNC,
    REGLAS_PNC,
    claveUnicaPnc,
    esReglaPnc,
    estadoPncTexto,
    origenPncTexto,
    parseConfigPnc,
    pncSeCierra,
    reglaPncTexto,
    tipoServicioDeRegla,
    variablePncTipoServicio,
    variablesPnc,
    type ConfigPnc,
} from "./reglas";

const server = path.resolve(__dirname, "..", "..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8").replace(/\r\n/g, "\n");

describe("#230 · reglas del PNC automático", () => {
    it("las siete reglas llevan el texto que espera Guardify", () => {
        assert.deepEqual(Object.values(REGLAS_PNC), ["Inventario en mal estado", "Inventario con faltante", "Tardía sin relevo", "Salida anticipada sin relevo", "Puesto no cubierto", "Supervisión fuera de frecuencia", "Ronda omitida o incompleta"]);
        assert.equal(esReglaPnc("INV_ESTADO"), true);
        for (const v of ["inv_estado", "OTRA", "", null, undefined, "constructor", "__proto__", "toString"]) assert.equal(esReglaPnc(v), false, String(v));
        assert.equal(reglaPncTexto("TARDIA_SIN_RELEVO"), "Tardía sin relevo");
        assert.equal(reglaPncTexto(null), null);
        assert.equal(reglaPncTexto("vieja"), null);
    });

    it("origen y estado se muestran como Manual/Automático y Abierto/En análisis/Cerrado; los PNC de antes salen como manuales", () => {
        assert.deepEqual([origenPncTexto("automatico"), origenPncTexto(" Automatico "), origenPncTexto("manual"), origenPncTexto(null), origenPncTexto("raro")], ["Automático", "Automático", "Manual", "Manual", "Manual"]);
        assert.deepEqual([estadoPncTexto("abierto"), estadoPncTexto("en_analisis"), estadoPncTexto("CERRADO")], ["Abierto", "En análisis", "Cerrado"]);
        // sin la columna (antes de la migración): cerrado si tiene fecha de solución, abierto si no
        assert.deepEqual([estadoPncTexto(undefined, new Date()), estadoPncTexto(null, "2026-09-25"), estadoPncTexto(null, null), estadoPncTexto("", "")], ["Cerrado", "Cerrado", "Abierto", "Abierto"]);
        assert.deepEqual([...ESTADOS_PNC_ABIERTOS], ["abierto", "en_analisis"]);
    });

    it("la clave única es regla + registro + día", () => {
        assert.equal(claveUnicaPnc("INV_ESTADO", "e_registro_entrega_puesto", 1234, "2026-11-25"), "INV_ESTADO|e_registro_entrega_puesto|1234|2026-11-25");
    });

    it("configuración: avisar por defecto; el tipo de servicio es el nombre de la regla salvo que se configure", () => {
        assert.deepEqual(parseConfigPnc([]), CONFIG_PNC_DEFECTO);
        assert.equal(tipoServicioDeRegla("INV_FALTANTE", CONFIG_PNC_DEFECTO), "Inventario con faltante");
        const c = parseConfigPnc([
            { variable_name: "pnc_auto_notificar", variable_value: "no" },
            { variable_name: variablePncTipoServicio("INV_ESTADO"), variable_value: " Equipo dañado " },
            { variable_name: variablePncTipoServicio("RONDA_OMITIDA"), variable_value: "x".repeat(80) },
        ]);
        assert.equal(c.notificar, false);
        assert.equal(tipoServicioDeRegla("INV_ESTADO", c), "Equipo dañado");
        assert.equal(tipoServicioDeRegla("RONDA_OMITIDA", c).length, 50);
        assert.equal(tipoServicioDeRegla("TARDIA_SIN_RELEVO", c), "Tardía sin relevo");
        assert.equal(variablePncTipoServicio("SALIDA_ANTICIPADA_SIN_RELEVO"), "pnc_tipo_servicio_salida_anticipada_sin_relevo");
        assert.equal(variablesPnc().length, 8);
        for (const v of variablesPnc()) assert.ok(v.length <= 191, v);
        for (const t of Object.values(REGLAS_PNC)) assert.ok(t.length <= 50, t);
    });

    it("un PNC se cierra con la acción implementada, la fecha de solución y la firma del responsable", () => {
        const todo = { accion_implementada: "Se repuso el equipo", fecha_solucion: "2026-11-26T00:00:00.000Z", firma_responsable: "firma-digital" };
        assert.equal(pncSeCierra(todo), true);
        for (const falta of ["accion_implementada", "fecha_solucion", "firma_responsable"] as const) {
            for (const v of [null, undefined, "", "  ", "null"]) assert.equal(pncSeCierra({ ...todo, [falta]: v }), false, `${falta}=${String(v)}`);
        }
    });
});

// ---------------------------------------------------------------------------------------------------------------------------------

type Llamadas = { crear: Record<string, any>[]; notificar: { corpoId: number; titulo: string; descripcion: string }[]; errores: string[] };
function fakeDeps(o: Omit<Partial<PncAutoDeps>, "config"> & { abierto?: { id: number } | null; porClave?: { id: number } | null; config?: ConfigPnc | (() => Promise<ConfigPnc>) } = {}) {
    const llamadas: Llamadas = { crear: [], notificar: [], errores: [] };
    const { abierto, porClave, config, ...resto } = o;
    const deps: PncAutoDeps = {
        hoy: () => "2026-11-25",
        ubicacionDePuesto: async () => ({ cliente: 5, corpo: 30, empresa: 1, division: 9, contrato: 20 }),
        buscarAbierto: async () => abierto ?? null,
        buscarPorClave: async () => porClave ?? null,
        crear: async (data) => (llamadas.crear.push(data), { id: 900 + llamadas.crear.length }),
        config: typeof config === "function" ? config : async () => config ?? CONFIG_PNC_DEFECTO,
        notificar: async (a) => void llamadas.notificar.push(a),
        registrarError: (m) => void llamadas.errores.push(m),
        ...resto,
    };
    return { deps, llamadas };
}
const entrada = (o: Partial<CrearPncInput> = {}): CrearPncInput => ({
    regla: "INV_ESTADO",
    registro: { tabla: "e_registro_entrega_puesto", id: 1234, texto: "Entrega de puesto #1234 · 25 nov 06:10" },
    puestoId: 40,
    personaOrigino: "E100 - Ana Soto",
    descripcion: "Artículos en mal estado: Extintor (Malo), Radio (No está).",
    ...o,
});

describe("#230 · crearPncAutomatico", () => {
    it("crea el PNC abierto, de «Sistema MonitoreApp», sin fecha de solución ni firma, con la evidencia y su clave única", async () => {
        const { deps, llamadas } = fakeDeps();
        const r = await crearPncAutomatico(deps, entrada());
        assert.deepEqual(r, { status: "creado", id: 901 });
        const d = llamadas.crear[0]!;
        assert.deepEqual([d.cliente_id, d.corpo_id, d.empresa_id, d.division_id, d.contrato_id, d.puesto_id], [5, 30, 1, 9, 20, 40]);
        assert.deepEqual([d.origen, d.regla, d.estado, d.registro_tabla, d.registro_id], ["automatico", "INV_ESTADO", "abierto", "e_registro_entrega_puesto", 1234]);
        assert.deepEqual([d.persona_identifico_pnc, d.persona_origino_pnc, d.tipo_servicio_no_conforme, d.registro_origen], [PERSONA_SISTEMA_PNC, "E100 - Ana Soto", "Inventario en mal estado", "Entrega de puesto #1234 · 25 nov 06:10"]);
        assert.deepEqual([d.fecha_solucion, d.firma_responsable, d.accion_implementada, d.created_by], [null, null, null, "0"]);
        assert.equal(d.fecha_identificacion, "2026-11-25T00:00:00.000Z");
        assert.equal(d.clave_unica, "INV_ESTADO|e_registro_entrega_puesto|1234|2026-11-25");
        assert.match(d.descripcion, /Extintor/);
    });

    it("avisa a Administrativo y Supervisor de la sucursal, salvo `pnc_auto_notificar = no`; si el aviso falla, el PNC igual queda creado", async () => {
        const a = fakeDeps();
        await crearPncAutomatico(a.deps, entrada());
        assert.deepEqual(a.llamadas.notificar, [{ corpoId: 30, titulo: "Producto no conforme automático", descripcion: "Inventario en mal estado: Entrega de puesto #1234 · 25 nov 06:10" }]);
        const b = fakeDeps({ config: { notificar: false, tipoServicio: {} } });
        await crearPncAutomatico(b.deps, entrada());
        assert.equal(b.llamadas.notificar.length, 0);
        const c = fakeDeps({ notificar: async () => { throw new Error("push caído"); } });
        assert.deepEqual(await crearPncAutomatico(c.deps, entrada()), { status: "creado", id: 901 });
        assert.equal(c.llamadas.errores.length, 1);
    });

    it("no duplica: si ya hay uno abierto de la misma regla y registro, o la clave del día ya existe, devuelve el existente", async () => {
        const abierto = fakeDeps({ abierto: { id: 77 } });
        assert.deepEqual(await crearPncAutomatico(abierto.deps, entrada()), { status: "duplicado", id: 77 });
        const porClave = fakeDeps({ porClave: { id: 78 } });
        assert.deepEqual(await crearPncAutomatico(porClave.deps, entrada()), { status: "duplicado", id: 78 });
        assert.equal(abierto.llamadas.crear.length + porClave.llamadas.crear.length, 0);
        assert.equal(abierto.llamadas.notificar.length + porClave.llamadas.notificar.length, 0, "un duplicado no vuelve a avisar");
    });

    it("una carrera (otra ejecución lo creó justo antes: la clave única lo impide) no es un error", async () => {
        let busquedas = 0;
        const { deps } = fakeDeps({
            buscarPorClave: async () => (++busquedas === 1 ? null : { id: 55 }),
            crear: async () => { throw new Error("Unique constraint failed on clave_unica"); },
        });
        assert.deepEqual(await crearPncAutomatico(deps, entrada()), { status: "duplicado", id: 55 });
    });

    it("rechaza lo inválido sin tocar la base: regla desconocida, registro, puesto o descripción vacíos, puesto sin ubicación", async () => {
        const casos: Partial<CrearPncInput>[] = [
            { regla: "OTRA" as any }, { registro: { tabla: "", id: 1 } }, { registro: { tabla: "t", id: 0 } }, { registro: { tabla: "t", id: 1.5 } },
            { registro: { tabla: "x".repeat(61), id: 1 } }, { puestoId: 0 }, { puestoId: NaN }, { descripcion: "   " },
        ];
        for (const c of casos) {
            const { deps, llamadas } = fakeDeps();
            const r = await crearPncAutomatico(deps, entrada(c));
            assert.equal(r.status, "invalido", JSON.stringify(c));
            assert.equal(llamadas.crear.length, 0);
        }
        const sin = fakeDeps({ ubicacionDePuesto: async () => null });
        assert.equal((await crearPncAutomatico(sin.deps, entrada())).status, "invalido");
        const parcial = fakeDeps({ ubicacionDePuesto: async () => ({ cliente: 5, corpo: 0, empresa: 1, division: 9, contrato: 20 }) });
        assert.equal((await crearPncAutomatico(parcial.deps, entrada())).status, "invalido");
    });

    it("NUNCA lanza: un fallo de la base o de la configuración se devuelve como `error` (o se ignora la configuración) y queda registrado", async () => {
        const caida = fakeDeps({ buscarAbierto: async () => { throw new Error("BD caída"); } });
        assert.deepEqual(await crearPncAutomatico(caida.deps, entrada()), { status: "error", motivo: "BD caída" });
        assert.equal(caida.llamadas.errores.length, 1);
        const sinConfig = fakeDeps({ config: async () => { throw new Error("sin variables"); } });
        assert.deepEqual(await crearPncAutomatico(sinConfig.deps, entrada({ regla: "INV_FALTANTE" })), { status: "creado", id: 901 });
        assert.equal(sinConfig.llamadas.crear[0]!.tipo_servicio_no_conforme, "Inventario con faltante", "sin configuración usa los valores por defecto");
        const fallaCrear = fakeDeps({ crear: async () => { throw new Error("no se pudo escribir"); } });
        assert.equal((await crearPncAutomatico(fallaCrear.deps, entrada())).status, "error");
        assert.equal((await crearPncAutomatico(fakeDeps().deps, null as any)).status, "invalido", "una entrada nula es inválida, no un error");
    });

    it("recorta los textos largos y usa el tipo de servicio configurado de la regla", async () => {
        const { deps, llamadas } = fakeDeps({ config: parseConfigPnc([{ variable_name: variablePncTipoServicio("INV_ESTADO"), variable_value: "Equipo dañado" }]) });
        await crearPncAutomatico(deps, entrada({ descripcion: "d".repeat(9000), registro: { tabla: "t", id: 1, texto: "r".repeat(400) }, personaOrigino: "p".repeat(400) }));
        const d = llamadas.crear[0]!;
        assert.deepEqual([d.descripcion.length, d.registro_origen.length, d.persona_origino_pnc.length, d.tipo_servicio_no_conforme], [8000, 255, 255, "Equipo dañado"]);
    });
});

describe("#230 · la base de datos y las rutas", () => {
    const dynamicApi = path.resolve(server, "..", "..", "..", "gonzalez-mobile-dynamic-api", "app", "prisma");
    const hayDynamicApi = fs.existsSync(path.join(dynamicApi, "schema.prisma"));

    it("la migración agrega las columnas con valores por defecto de PNC manual cerrado, deja la firma opcional y se aplica ANTES que el servidor", { skip: !hayDynamicApi }, () => {
        const dir = fs.readdirSync(path.join(dynamicApi, "migrations")).find((d) => d.endsWith("_pnc_automatico"));
        assert.ok(dir, "falta la migración pnc_automatico");
        const sql = fs.readFileSync(path.join(dynamicApi, "migrations", dir!, "migration.sql"), "utf8");
        for (const c of ["`origen` VARCHAR(12) NOT NULL DEFAULT 'manual'", "`regla` VARCHAR(40) NULL", "`registro_tabla` VARCHAR(60) NULL", "`registro_id` INTEGER NULL", "`registro_origen` VARCHAR(255) NULL", "`estado` VARCHAR(12) NOT NULL DEFAULT 'cerrado'", "`clave_unica` VARCHAR(191) NULL", "MODIFY COLUMN `firma_responsable` LONGTEXT NULL"]) assert.ok(sql.includes(c), c);
        assert.match(sql, /CREATE UNIQUE INDEX `c_producto_no_conforme_clave_unica_key`/);
        assert.match(sql, /DESPLEGAR ESTA MIGRACIÓN ANTES/);
        assert.match(sql, /UPDATE `c_producto_no_conforme` SET `estado` = IF\(`fecha_solucion` IS NULL, 'abierto', 'cerrado'\)/);
    });

    it("el esquema de dynamic-api tiene los campos nuevos y la firma opcional", { skip: !hayDynamicApi }, () => {
        const s = fs.readFileSync(path.join(dynamicApi, "schema.prisma"), "utf8").replace(/\r\n/g, "\n");
        const m = s.slice(s.indexOf("model c_producto_no_conforme {"), s.indexOf("\n}\n", s.indexOf("model c_producto_no_conforme {")));
        for (const re of [/\n\s+origen\s+String\s+@default\("manual"\)/, /\n\s+regla\s+String\?/, /\n\s+registro_tabla\s+String\?/, /\n\s+registro_id\s+Int\?/, /\n\s+registro_origen\s+String\?/, /\n\s+estado\s+String\s+@default\("cerrado"\)/, /\n\s+clave_unica\s+String\?\s+@unique/, /\n\s+firma_responsable\s+String\?/]) assert.match(m, re, String(re));
    });

    it("al editar un PNC abierto con la acción, la fecha de solución y la firma, queda cerrado; una firma nula no se guarda como «null»", () => {
        const put = leer("app/api/non-conforming-product/[id]/route.ts");
        assert.match(put, /import \{ pncSeCierra \} from "\.\.\/\.\.\/\.\.\/\.\.\/utils\/pnc\/reglas";/);
        assert.match(put, /if \(estadoActual && estadoActual !== "cerrado" && pncSeCierra\(updateData\)\) updateData\.estado = "cerrado";/);
        assert.match(put, /String\(firma_responsable \?\? existingRecordObj\.firma_responsable \?\? ""\)/);
    });

    it("la creación manual no escribe las columnas nuevas (sirve igual antes y después de la migración)", () => {
        const post = leer("app/api/non-conforming-product/route.ts");
        for (const k of ["origen:", "regla:", "estado:", "clave_unica:", "registro_tabla:"]) assert.equal(post.includes(k), false, k);
    });
});

describe("PNC automático · hora de la acción", () => {
    it("la hora que manda la app (ya de Costa Rica) se guarda tal cual, sin restar otras 6 horas", async () => {
        const { deps, llamadas } = fakeDeps();
        await crearPncAutomatico(deps, entrada({ horaAccionMs: Date.parse("2026-11-25T06:10:00.000Z") }));
        assert.equal(llamadas.crear[0]!.created_at, "2026-11-25T06:10:00.000Z");
    });

    it("sin hora de la acción usa la hora de Costa Rica de ahora", async () => {
        const { deps, llamadas } = fakeDeps();
        const antes = Date.now() - 6 * 3_600_000;
        await crearPncAutomatico(deps, entrada());
        assert.ok(Math.abs(Date.parse(llamadas.crear[0]!.created_at) - antes) < 60_000);
    });
});
