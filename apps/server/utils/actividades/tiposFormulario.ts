/**
 * Formularios que pueden ser una actividad del puesto (#240), según la lista del cliente.
 *
 *  - `inventario`: grupo a–j, «como una actividad igual que Inventario»: se cumplen al guardar el formulario, con la frecuencia que se les dé.
 *  - `cuando_aplica`: lista de 14 formularios con frecuencia «cuando aplica»: se cumplen cada vez que se guarda el formulario, sin esperado.
 *
 * `conectado` indica si el servidor ya cumple la actividad al guardar ese formulario. Solo se pueden crear actividades de los conectados: una actividad
 * de formulario no se marca a mano, así que de un formulario sin conectar quedaría pendiente para siempre.
 */
export type GrupoFormulario = "inventario" | "cuando_aplica";

export type TipoFormulario = { id: string; etiqueta: string; grupo: GrupoFormulario; conectado: boolean };

export const TIPOS_FORMULARIO: readonly TipoFormulario[] = [
    { id: "acta_entrega_productos", etiqueta: "Entrega de productos – Acta de entrega de productos", grupo: "inventario", conectado: false },
    { id: "control_asistencia", etiqueta: "Control de asistencia", grupo: "inventario", conectado: false },
    { id: "registro_personas", etiqueta: "Registro de personas", grupo: "inventario", conectado: false },
    { id: "registro_vehiculos", etiqueta: "Registro de vehículos", grupo: "inventario", conectado: false },
    { id: "tiempo_alimentacion", etiqueta: "Tiempo de alimentación", grupo: "inventario", conectado: true },
    { id: "visitas_vehiculos", etiqueta: "Visitas de vehículos", grupo: "inventario", conectado: false },
    { id: "vehiculos_detenidos", etiqueta: "Vehículos detenidos", grupo: "inventario", conectado: false },
    { id: "entrega_puesto", etiqueta: "Entrega de puesto", grupo: "inventario", conectado: true },
    { id: "marca_ingreso_salida", etiqueta: "Marcar ingreso / salida", grupo: "inventario", conectado: false },
    { id: "checklist_supervision", etiqueta: "Checklist de supervisión", grupo: "inventario", conectado: false },
    { id: "agenda_minuta", etiqueta: "Agenda minuta", grupo: "cuando_aplica", conectado: false },
    { id: "apreciacion_vulnerabilidad", etiqueta: "Apreciación de vulnerabilidad", grupo: "cuando_aplica", conectado: false },
    { id: "apertura_cierre_puesto", etiqueta: "Apertura / cierre de puesto", grupo: "cuando_aplica", conectado: false },
    { id: "documentos_entregados", etiqueta: "Documentos entregados al cliente", grupo: "cuando_aplica", conectado: false },
    { id: "encuesta_clientes", etiqueta: "Encuesta a clientes", grupo: "cuando_aplica", conectado: false },
    { id: "evaluacion_personal", etiqueta: "Evaluación al personal", grupo: "cuando_aplica", conectado: false },
    { id: "incidentes", etiqueta: "Incidentes", grupo: "cuando_aplica", conectado: false },
    { id: "movimiento_llaves", etiqueta: "Movimiento de llaves", grupo: "cuando_aplica", conectado: false },
    { id: "uso_llaves", etiqueta: "Uso de llaves", grupo: "cuando_aplica", conectado: false },
    { id: "maestro_quejas", etiqueta: "Maestro de quejas y reclamos", grupo: "cuando_aplica", conectado: false },
    { id: "producto_no_conforme", etiqueta: "Producto no conforme", grupo: "cuando_aplica", conectado: false },
    { id: "registro_capacitaciones", etiqueta: "Registro de capacitaciones", grupo: "cuando_aplica", conectado: false },
    { id: "induccion_general", etiqueta: "Registro de inducción general", grupo: "cuando_aplica", conectado: false },
    { id: "induccion_recorrido", etiqueta: "Registro de inducción y recorrido", grupo: "cuando_aplica", conectado: false },
];

export function tipoFormulario(id: unknown): TipoFormulario | null {
    const k = String(id ?? "").trim();
    return TIPOS_FORMULARIO.find((t) => t.id === k) ?? null;
}

/** Valida el tipo que llega al crear una actividad: vacío (actividad normal), o un tipo conectado. */
export function validarTipoFormulario(raw: unknown): { ok: true; tipo: string | null } | { ok: false; message: string } {
    const k = String(raw ?? "").trim();
    if (!k) return { ok: true, tipo: null };
    const t = tipoFormulario(k);
    if (!t) return { ok: false, message: `Tipo de formulario desconocido: «${k}».` };
    if (!t.conectado) return { ok: false, message: `El formulario «${t.etiqueta}» todavía no se puede usar como actividad.` };
    return { ok: true, tipo: t.id };
}
