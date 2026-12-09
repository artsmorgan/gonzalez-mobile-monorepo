import { aplicarCambiosDocumentos, ejecutarCambio, type ResultadoCambio } from "./planillasDocumentos";

/**
 * Los cambios a documentos que viajan con el checklist: `{ token, empleado_id, cambios[] }`. Devuelve el resultado de cada cambio (o null si no había nada).
 * Nunca lanza: si falta el token o Planillas falla, el checklist ya está creado y se informa por cambio.
 */
export async function aplicarDocumentosPlanillas(raw: unknown): Promise<{ aplicados: number; fallidos: number; resultados: ResultadoCambio[] } | null> {
    try {
        const d = raw as { token?: unknown; empleado_id?: unknown; cambios?: unknown } | null | undefined;
        const cambios = Array.isArray(d?.cambios) ? d!.cambios : [];
        if (!cambios.length) return null;
        const token = String(d?.token ?? "").trim();
        const empleadoId = Number(d?.empleado_id);
        if (!token || !(empleadoId > 0)) {
            const resultados = cambios.map((c: any) => ({ documentoId: Number(c?.documentoId) || 0, tipo: String(c?.tipo ?? ""), ok: false, message: "Falta el acceso a Planillas o el empleado" }));
            return { aplicados: 0, fallidos: resultados.length, resultados };
        }
        const resultados = await aplicarCambiosDocumentos(cambios, (c) => ejecutarCambio(token, empleadoId, c));
        return { aplicados: resultados.filter((r) => r.ok).length, fallidos: resultados.filter((r) => !r.ok).length, resultados };
    } catch (e) {
        console.error("[planillas-documentos] no se pudieron aplicar los cambios:", e instanceof Error ? e.message : e);
        return null;
    }
}
