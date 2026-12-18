/**
 * Producto no conforme AUTOMÁTICO (#230): reglas, estados y configuración. Módulo puro (sin base de datos): se prueba en Node.
 *
 * Una regla de MonitoreApp registra el PNC sola (`crearPncAutomatico`), con el registro que lo causó como evidencia. Nace `abierto`, con «Sistema MonitoreApp»
 * como quien lo identificó, y queda `cerrado` cuando Administrativo o Supervisor lo completa con la acción implementada, la fecha de solución y su firma.
 */

/** Código de la regla → texto que ve la persona y Guardify (`regla` del reporte `producto_no_conforme`). */
export const REGLAS_PNC = {
    INV_ESTADO: "Inventario en mal estado",
    INV_FALTANTE: "Inventario con faltante",
    TARDIA_SIN_RELEVO: "Tardía sin relevo",
    SALIDA_ANTICIPADA_SIN_RELEVO: "Salida anticipada sin relevo",
    PUESTO_NO_CUBIERTO: "Puesto no cubierto",
    SUPERVISION_FUERA_FRECUENCIA: "Supervisión fuera de frecuencia",
    RONDA_OMITIDA: "Ronda omitida o incompleta",
} as const;
export type ReglaPnc = keyof typeof REGLAS_PNC;
export const esReglaPnc = (v: unknown): v is ReglaPnc => typeof v === "string" && Object.prototype.hasOwnProperty.call(REGLAS_PNC, v);

export const PERSONA_SISTEMA_PNC = "Sistema MonitoreApp";
export const ORIGENES_PNC = { manual: "Manual", automatico: "Automático" } as const;
export const ESTADOS_PNC = { abierto: "Abierto", en_analisis: "En análisis", cerrado: "Cerrado" } as const;
export type EstadoPnc = keyof typeof ESTADOS_PNC;
/** Estados en los que el PNC sigue sin resolverse (no se crea otro igual mientras tanto). */
export const ESTADOS_PNC_ABIERTOS: readonly EstadoPnc[] = ["abierto", "en_analisis"];

const clave = (v: unknown) => String(v ?? "").trim().toLowerCase();
/** `manual` / `automatico` → «Manual» / «Automático». Lo desconocido o vacío es un PNC de antes: «Manual». */
export const origenPncTexto = (v: unknown): string => (clave(v) === "automatico" ? ORIGENES_PNC.automatico : ORIGENES_PNC.manual);
/** `abierto` / `en_analisis` / `cerrado` → texto. Sin valor (PNC de antes de la columna): «Cerrado» si tiene fecha de solución, «Abierto» si no. */
export function estadoPncTexto(v: unknown, fechaSolucion?: unknown): string {
    const k = clave(v) as EstadoPnc;
    if (k in ESTADOS_PNC) return ESTADOS_PNC[k];
    return fechaSolucion != null && String(fechaSolucion).trim() !== "" ? ESTADOS_PNC.cerrado : ESTADOS_PNC.abierto;
}
/** Texto de la regla por su código; null si es un PNC manual o la regla ya no existe. */
export const reglaPncTexto = (v: unknown): string | null => (esReglaPnc(v) ? REGLAS_PNC[v] : null);

/** Clave única de un PNC automático: la misma regla no registra dos veces el mismo registro el mismo día (`ymd` = fecha de Costa Rica). */
export const claveUnicaPnc = (regla: ReglaPnc, tabla: string, registroId: number, ymd: string): string => `${regla}|${tabla}|${registroId}|${ymd}`;

// ---------------------------------------------------------------------------------------------------------------------------------
// Configuración (n_mobile_variables)

export const VARIABLE_PNC_NOTIFICAR = "pnc_auto_notificar";
export const variablePncTipoServicio = (regla: ReglaPnc): string => `pnc_tipo_servicio_${regla.toLowerCase()}`;
export const MAX_TIPO_SERVICIO = 50;

export type ConfigPnc = { notificar: boolean; tipoServicio: Partial<Record<ReglaPnc, string>> };
export const CONFIG_PNC_DEFECTO: ConfigPnc = { notificar: true, tipoServicio: {} };
export const variablesPnc = (): string[] => [VARIABLE_PNC_NOTIFICAR, ...(Object.keys(REGLAS_PNC) as ReglaPnc[]).map(variablePncTipoServicio)];

const NO = new Set(["0", "false", "no", "off", "n", "falso"]);

/** `pnc_auto_notificar` (por defecto sí) y, por regla, el «tipo de servicio no conforme» que se escribe (por defecto, el nombre de la regla). */
export function parseConfigPnc(rows: ReadonlyArray<{ variable_name?: unknown; variable_value?: unknown }>): ConfigPnc {
    const v = new Map(rows.map((r) => [String(r.variable_name ?? "").trim(), String(r.variable_value ?? "").trim()] as const));
    const tipoServicio: Partial<Record<ReglaPnc, string>> = {};
    for (const regla of Object.keys(REGLAS_PNC) as ReglaPnc[]) {
        const t = v.get(variablePncTipoServicio(regla));
        if (t) tipoServicio[regla] = t.slice(0, MAX_TIPO_SERVICIO);
    }
    const n = v.get(VARIABLE_PNC_NOTIFICAR);
    return { notificar: n ? !NO.has(n.toLowerCase()) : true, tipoServicio };
}

export const tipoServicioDeRegla = (regla: ReglaPnc, cfg: ConfigPnc): string => cfg.tipoServicio[regla] ?? REGLAS_PNC[regla];

// ---------------------------------------------------------------------------------------------------------------------------------
// Cierre

const lleno = (v: unknown): boolean => {
    const s = String(v ?? "").trim();
    return s !== "" && s.toLowerCase() !== "null";
};
/** ¿Con estos datos el PNC queda resuelto? Hace falta la acción implementada, la fecha de solución y la firma del responsable. */
export function pncSeCierra(datos: { accion_implementada?: unknown; fecha_solucion?: unknown; firma_responsable?: unknown }): boolean {
    return lleno(datos.accion_implementada) && lleno(datos.fecha_solucion) && lleno(datos.firma_responsable);
}
