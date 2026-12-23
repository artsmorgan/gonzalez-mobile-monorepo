import { puestosDeReglas } from "../../supervision/cumplimiento";
import { normalizarReglas, ORIGEN_TEXTO } from "../../supervision/frecuencia";
import { findByIds } from "../enrich";
import type { OutRow } from "../listing";
import { fmtDt } from "../mappers";
import type { GuardifyReportModule } from "../types";

/**
 * Frecuencias de supervisión vigentes (`frecuencias_supervision`, #235 y #237): una fila por REGLA de `n_frecuencia_supervision` (contrato, sucursal o puesto), con
 * lo que cada una pide (cantidad por puesto y periodo, tolerancia), si está activa y a cuántos puestos activos alcanza. Sirve para revisar lo que se cargó con
 * la carga masiva `frecuencias-supervision` sin entrar a la base. No filtra por periodo ni por alcance de estructura: es la configuración completa.
 */
const txt = (v: unknown): string | null => {
    const s = String(v ?? "").trim();
    return s || null;
};
const conCodigo = (codigo: unknown, nombre: unknown): string | null => {
    const n = txt(nombre);
    if (!n) return null;
    const c = txt(codigo);
    return c ? `${c} - ${n}` : n;
};

export async function buildFrecuenciasRows(db: any): Promise<OutRow[]> {
    let rows: any[] = [];
    try {
        rows = await db.n_frecuencia_supervision.findMany({});
    } catch (e) {
        console.warn("[guardifyReports] frecuencias_supervision: la tabla no está disponible (¿migración sin aplicar?)", (e as Error)?.message);
        return [];
    }
    if (!rows.length) return [];
    const ids = (nivel: string) => rows.filter((r) => txt(r.nivel)?.toLowerCase() === nivel).map((r) => r.referencia_id);
    const [puestos, sucursales, contratos] = await Promise.all([
        findByIds<any>(db, "e_estructura_puesto", ids("puesto"), { codigo: true, nombre: true }),
        findByIds<any>(db, "e_estructura_sucursal", ids("sucursal"), { nro_sucursal: true, nombre: true }),
        findByIds<any>(db, "e_estructura_contrato", ids("contrato"), { nro_contrato: true, nombre: true }),
    ]);
    const out: OutRow[] = [];
    for (const r of rows) {
        const nivel = (txt(r.nivel) ?? "").toLowerCase() as "puesto" | "sucursal" | "contrato";
        const ref = Number(r.referencia_id);
        const referencia =
            nivel === "puesto" ? conCodigo(puestos.get(ref)?.codigo, puestos.get(ref)?.nombre)
            : nivel === "sucursal" ? conCodigo(sucursales.get(ref)?.nro_sucursal, sucursales.get(ref)?.nombre)
            : conCodigo(contratos.get(ref)?.nro_contrato, contratos.get(ref)?.nombre);
        // A cuántos puestos activos alcanza (solo se calcula para reglas válidas y activas).
        const valida = normalizarReglas([r])[0];
        let alcanza: number | null = null;
        if (valida) {
            try {
                alcanza = (await puestosDeReglas(db, [valida])).length;
            } catch {
                alcanza = null;
            }
        }
        out.push({
            id: Number(r.id),
            nivel: ORIGEN_TEXTO[nivel] ?? txt(r.nivel),
            referencia,
            periodo: txt(r.periodo) === "mensual" ? "Mensual" : txt(r.periodo) === "semanal" ? "Semanal" : txt(r.periodo),
            cantidad: Number(r.cantidad),
            tolerancia: Number(r.tolerancia ?? 0),
            activo: r.activo === false || r.activo === 0 ? "No" : "Sí",
            valida: valida ? "Sí" : "No",
            puestos_alcanzados: alcanza,
            creado: fmtDt(r.created_at),
            modificado: fmtDt(r.updated_at),
        });
    }
    return out.sort((a, b) => String(a.nivel).localeCompare(String(b.nivel)) || String(a.referencia ?? "").localeCompare(String(b.referencia ?? "")));
}

export const frecuenciasSupervision: GuardifyReportModule = {
    id: "frecuencias_supervision",
    supportsScope: false,
    searchKeys: ["referencia", "nivel"],
    filterKeys: ["nivel", "periodo", "activo", "valida"],
    sortKeys: ["nivel", "referencia", "periodo", "cantidad", "tolerancia", "activo", "puestos_alcanzados", "modificado"],
    defaultSort: "nivel",
    async load(db) {
        return buildFrecuenciasRows(db);
    },
};
