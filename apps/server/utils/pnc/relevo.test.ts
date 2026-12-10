import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { PncAutoDeps } from "./crearPncAutomatico";
import { decidirRelevo, descripcionTardiaSinRelevo, pncTardiaSinRelevo, type RelevoDeps, type TardiaSinRelevoInput } from "./relevo";
import { CONFIG_PNC_DEFECTO } from "./reglas";

const server = path.resolve(__dirname, "..", "..");
const leer = (rel: string) => fs.readFileSync(path.join(server, rel), "utf8").replace(/\r\n/g, "\n");
const T = (hhmm: string) => Date.UTC(2026, 10, 25, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));

describe("#232 · decidir si hubo relevo", () => {
    const base = { llegadaMs: T("06:25"), toleranciaMin: 0, tieneReemplazo: false, anterior: null, hayEntrega: false };

    it("sin reemplazo, sin marca anterior y sin entrega de puesto: no hay relevo", () => {
        assert.deepEqual(decidirRelevo(base), { hayRelevo: false, motivo: null });
    });

    it("la marca tiene reemplazo: hay relevo", () => {
        assert.deepEqual(decidirRelevo({ ...base, tieneReemplazo: true }), { hayRelevo: true, motivo: "reemplazo" });
    });

    it("la marca anterior de la plaza salió igual o después de la llegada: hay relevo; antes de la llegada, no", () => {
        assert.deepEqual(decidirRelevo({ ...base, anterior: { id: 1, salidaMs: T("06:25") } }), { hayRelevo: true, motivo: "marca_anterior" });
        assert.deepEqual(decidirRelevo({ ...base, anterior: { id: 1, salidaMs: T("06:40") } }), { hayRelevo: true, motivo: "marca_anterior" });
        assert.equal(decidirRelevo({ ...base, anterior: { id: 1, salidaMs: T("06:24") } }).hayRelevo, false);
        assert.equal(decidirRelevo({ ...base, anterior: { id: 1, salidaMs: T("06:00") } }).hayRelevo, false);
    });

    it("`relevo_tolerancia_minutos`: la salida hasta esos minutos antes de la llegada todavía cuenta", () => {
        const e = { ...base, anterior: { id: 1, salidaMs: T("06:20") } };
        assert.equal(decidirRelevo({ ...e, toleranciaMin: 0 }).hayRelevo, false);
        assert.equal(decidirRelevo({ ...e, toleranciaMin: 4 }).hayRelevo, false);
        assert.equal(decidirRelevo({ ...e, toleranciaMin: 5 }).hayRelevo, true);
        for (const t of [-5, NaN, undefined as any]) assert.equal(decidirRelevo({ ...e, toleranciaMin: t }).hayRelevo, false, String(t));
    });

    it("una marca anterior sin salida registrada no cuenta como relevo (no hay evidencia de que el puesto estuviera cubierto)", () => {
        assert.equal(decidirRelevo({ ...base, anterior: { id: 1, salidaMs: null } }).hayRelevo, false);
    });

    it("una entrega de puesto registrada: hay relevo", () => {
        assert.deepEqual(decidirRelevo({ ...base, hayEntrega: true }), { hayRelevo: true, motivo: "entrega" });
    });

    it("el motivo es el primero que se cumple: reemplazo, luego la marca anterior, luego la entrega", () => {
        assert.equal(decidirRelevo({ ...base, tieneReemplazo: true, anterior: { id: 1, salidaMs: T("07:00") }, hayEntrega: true }).motivo, "reemplazo");
        assert.equal(decidirRelevo({ ...base, anterior: { id: 1, salidaMs: T("07:00") }, hayEntrega: true }).motivo, "marca_anterior");
    });
});

describe("#232 · texto del PNC", () => {
    it("dice cuándo llegó, cuánto se tardó y por qué no hay relevo", () => {
        const t = descripcionTardiaSinRelevo({ persona: "E100 - Ana Soto", llegadaMs: T("06:25"), inicioMs: T("06:00"), anterior: { id: 9, salidaMs: T("05:50") }, toleranciaMin: 0 });
        assert.equal(t, "E100 - Ana Soto marcó su entrada a las 06:25 con una tardía (25 minutos después del inicio de las 06:00) y no se encontró relevo del turno anterior.\nLa marca anterior de la plaza (#9) salió a las 05:50, antes de la llegada.\nTampoco hay reemplazo en la marca ni una entrega de puesto registrada.");
    });

    it("sin marca anterior, o con una sin salida, lo dice; con tolerancia la menciona; sin nombre usa «El empleado»", () => {
        assert.match(descripcionTardiaSinRelevo({ llegadaMs: T("06:25"), inicioMs: T("06:00"), anterior: null, toleranciaMin: 0 }), /^El empleado marcó su entrada.*\nNo hay una marca anterior en la misma plaza\./);
        assert.match(descripcionTardiaSinRelevo({ llegadaMs: T("06:25"), inicioMs: T("06:00"), anterior: { id: 4, salidaMs: null }, toleranciaMin: 0 }), /\(#4\) no tiene la salida registrada\./);
        assert.match(descripcionTardiaSinRelevo({ llegadaMs: T("06:25"), inicioMs: T("06:00"), anterior: { id: 4, salidaMs: T("06:10") }, toleranciaMin: 5 }), /salió a las 06:10, antes de la llegada \(tolerancia de 5 minutos\)\./);
        assert.match(descripcionTardiaSinRelevo({ llegadaMs: T("06:01"), inicioMs: T("06:00"), anterior: null, toleranciaMin: 0 }), /\(1 minuto después del inicio/);
        assert.doesNotMatch(descripcionTardiaSinRelevo({ llegadaMs: T("06:01"), inicioMs: null, anterior: null, toleranciaMin: 0 }), /después del inicio/);
    });
});

type Estado = { creados: Record<string, any>[]; consultasEntrega: number; consultasAnterior: any[] };
function fakes(o: { anterior?: RelevoDeps["marcaAnterior"]; entrega?: boolean; tolerancia?: number | (() => Promise<number>); abierto?: { id: number } | null; relevo?: Partial<RelevoDeps> } = {}) {
    const estado: Estado = { creados: [], consultasEntrega: 0, consultasAnterior: [] };
    const pnc: PncAutoDeps = {
        hoy: () => "2026-11-25",
        ubicacionDePuesto: async () => ({ cliente: 5, corpo: 30, empresa: 1, division: 9, contrato: 20 }),
        buscarAbierto: async () => o.abierto ?? null,
        buscarPorClave: async () => null,
        crear: async (d) => (estado.creados.push(d), { id: 700 + estado.creados.length }),
        config: async () => CONFIG_PNC_DEFECTO,
        notificar: async () => undefined,
        registrarError: () => undefined,
    };
    const relevo: RelevoDeps = {
        toleranciaMin: typeof o.tolerancia === "function" ? o.tolerancia : async () => (typeof o.tolerancia === "number" ? o.tolerancia : 0),
        marcaAnterior: async (p) => (estado.consultasAnterior.push(p), o.anterior ? o.anterior(p) : null),
        hayEntregaDePuesto: async () => (estado.consultasEntrega++, o.entrega ?? false),
        ...o.relevo,
    };
    return { pnc, relevo, estado };
}
const entrada = (o: Partial<TardiaSinRelevoInput["marca"]> = {}): TardiaSinRelevoInput => ({
    marca: { id: 321, plaza_id: 7, puesto_id: 40, fecha: new Date("2026-11-25T00:00:00Z"), hora_inicio: new Date("1970-01-01T06:00:00Z"), empleadoReemplaza_id: null, ...o },
    llegadaMs: T("06:25"),
    persona: "E100 - Ana Soto",
});

describe("#232 · registrar el PNC de tardía sin relevo", () => {
    it("sin relevo: crea el PNC TARDIA_SIN_RELEVO de la marca, con la persona y la descripción", async () => {
        const { pnc, relevo, estado } = fakes({ anterior: async () => ({ id: 9, salidaMs: T("05:50") }) });
        const r = await pncTardiaSinRelevo(pnc, relevo, entrada());
        assert.deepEqual(r, { status: "creado", id: 701 });
        const d = estado.creados[0]!;
        assert.deepEqual([d.regla, d.registro_tabla, d.registro_id, d.puesto_id, d.persona_origino_pnc, d.origen, d.estado], ["TARDIA_SIN_RELEVO", "c_marca_dia", 321, 40, "E100 - Ana Soto", "automatico", "abierto"]);
        assert.equal(d.registro_origen, "Marca de entrada #321 · 25 nov 06:25");
        assert.equal(d.tipo_servicio_no_conforme, "Tardía sin relevo");
        assert.match(d.descripcion, /25 minutos después del inicio de las 06:00/);
        assert.match(d.descripcion, /\(#9\) salió a las 05:50/);
    });

    it("busca la marca anterior de la MISMA plaza, la de antes de esta, sin la propia", async () => {
        const { pnc, relevo, estado } = fakes();
        await pncTardiaSinRelevo(pnc, relevo, entrada());
        assert.equal(estado.consultasAnterior.length, 1);
        const p = estado.consultasAnterior[0];
        assert.deepEqual([p.plazaId, p.fecha, p.excluirId], [7, "2026-11-25", 321]);
        assert.equal(p.horaInicio.toISOString(), "1970-01-01T06:00:00.000Z");
    });

    it("con relevo no crea nada: por reemplazo, por la salida del turno anterior o por una entrega de puesto", async () => {
        const a = fakes();
        assert.deepEqual(await pncTardiaSinRelevo(a.pnc, a.relevo, entrada({ empleadoReemplaza_id: 55 })), { status: "con_relevo", motivo: "reemplazo" });
        const b = fakes({ anterior: async () => ({ id: 9, salidaMs: T("06:40") }) });
        assert.deepEqual(await pncTardiaSinRelevo(b.pnc, b.relevo, entrada()), { status: "con_relevo", motivo: "marca_anterior" });
        const c = fakes({ entrega: true });
        assert.deepEqual(await pncTardiaSinRelevo(c.pnc, c.relevo, entrada()), { status: "con_relevo", motivo: "entrega" });
        assert.equal(a.estado.creados.length + b.estado.creados.length + c.estado.creados.length, 0);
    });

    it("la entrega de puesto solo se consulta si hasta ahora no hay relevo; se le pasa la marca, la anterior y el límite con la tolerancia", async () => {
        const conReemplazo = fakes();
        await pncTardiaSinRelevo(conReemplazo.pnc, conReemplazo.relevo, entrada({ empleadoReemplaza_id: 55 }));
        assert.equal(conReemplazo.estado.consultasEntrega, 0);
        const llamadas: any[] = [];
        const { pnc, relevo } = fakes({ tolerancia: 5, anterior: async () => ({ id: 9, salidaMs: T("05:50") }), relevo: { hayEntregaDePuesto: async (p) => (llamadas.push(p), false) } });
        await pncTardiaSinRelevo(pnc, relevo, entrada());
        assert.deepEqual(llamadas, [{ puestoId: 40, marcaId: 321, anteriorId: 9, hastaMs: T("06:30") }]);
    });

    it("no duplica: si ya hay un PNC abierto de la misma regla y marca devuelve el existente", async () => {
        const { pnc, relevo, estado } = fakes({ abierto: { id: 77 } });
        assert.deepEqual(await pncTardiaSinRelevo(pnc, relevo, entrada()), { status: "duplicado", id: 77 });
        assert.equal(estado.creados.length, 0);
    });

    it("una marca sin puesto es inválida; una plaza sin id no busca marca anterior", async () => {
        const a = fakes();
        assert.equal((await pncTardiaSinRelevo(a.pnc, a.relevo, entrada({ puesto_id: null }))).status, "invalido");
        assert.equal((await pncTardiaSinRelevo(a.pnc, a.relevo, entrada({ id: 0 }))).status, "invalido");
        const b = fakes();
        await pncTardiaSinRelevo(b.pnc, b.relevo, entrada({ plaza_id: null }));
        assert.equal(b.estado.consultasAnterior.length, 0);
        assert.equal(b.estado.creados.length, 1, "sin plaza no hay quién haya relevado: se registra");
    });

    it("NUNCA lanza: la base caída se devuelve como error; sin la tolerancia se usa 0", async () => {
        const caida = fakes({ relevo: { marcaAnterior: async () => { throw new Error("BD caída"); } } });
        assert.deepEqual(await pncTardiaSinRelevo(caida.pnc, caida.relevo, entrada()), { status: "error", motivo: "BD caída" });
        const sinTol = fakes({ tolerancia: async () => { throw new Error("sin variables"); }, anterior: async () => ({ id: 9, salidaMs: T("06:20") }) });
        assert.equal((await pncTardiaSinRelevo(sinTol.pnc, sinTol.relevo, entrada())).status, "creado");
        assert.equal((await pncTardiaSinRelevo(fakes().pnc, fakes().relevo, null as any)).status, "error");
    });
});

describe("#232 · el marcado de entrada", () => {
    it("lo evalúa solo si la entrada fue tardía, sin esperar el resultado y con los datos de la marca", () => {
        const s = leer("app/api/attendance/[id]/route.ts");
        assert.match(s, /import \{ reportError \} from "\.\.\/\.\.\/\.\.\/\.\.\/utils\/reportError"; import \{ pncTardiaSinRelevoDesdeRuta \} from "\.\.\/\.\.\/\.\.\/\.\.\/utils\/pnc\/pncAutomaticoDeps";/);
        assert.match(s, /if \(is_late\) \{\s*void pncTardiaSinRelevoDesdeRuta\(req, \{\s*marca: \{ id: marcaDia\.id, plaza_id: marcaDia\.plaza_id, puesto_id: marcaDia\.puesto_id, fecha: marcaDia\.fecha, hora_inicio: marcaDia\.hora_inicio, empleadoReemplaza_id: marcaDia\.empleadoReemplaza_id \},\s*llegadaMs: new Date\(horaAccion\)\.getTime\(\),/);
        // después de marcar la entrada en Planillas y antes de las demás tareas posteriores: el marcado ya no depende de esto
        assert.ok(s.indexOf("Marcamos entrada en Planillas") < s.indexOf("void pncTardiaSinRelevoDesdeRuta"));
        assert.ok(s.indexOf("void pncTardiaSinRelevoDesdeRuta") < s.indexOf("Entrega de documentos (issue #154)"));
    });

    it("las dependencias reales usan la capa de marcas y la entrega de puesto, y la tolerancia se lee de `relevo_tolerancia_minutos`", () => {
        const d = leer("utils/pnc/pncAutomaticoDeps.ts");
        assert.match(d, /marcaAnteriorDeLaPlaza\(prisma as any, \{ plazaId, fecha, horaInicio, excluirId \}\)/);
        assert.match(d, /VARIABLE_RELEVO_TOLERANCIA = "relevo_tolerancia_minutos"/);
        assert.match(d, /table: "e_registro_entrega_puesto"[\s\S]*?OR: \[\{ marca_recibe_id: marcaId \}, \.\.\.\(anteriorId \? \[\{ marca_entrega_id: anteriorId \}\] : \[\]\)\]/);
    });

    it("el PUT de la entrada sigue en la misma línea (131): los imports nuevos van en una línea existente", () => {
        const lineas = leer("app/api/attendance/[id]/route.ts").split("\n");
        assert.match(lineas[130]!, /^export async function PUT/);
    });
});
