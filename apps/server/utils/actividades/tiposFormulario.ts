import { esCuandoAplica } from "../frecuenciaCuandoAplica";

/**
 * Formularios que pueden ser una actividad del puesto (#240), según la lista del cliente.
 *
 *  - `inventario`: grupo a–j, «como una actividad igual que Inventario»: se cumplen al guardar el formulario, con la frecuencia que se les dé.
 *  - `cuando_aplica`: lista de 14 formularios con frecuencia «cuando aplica»: se cumplen cada vez que se guarda el formulario, sin esperado.
 *
 * `conectado` indica si el servidor ya cumple la actividad al guardar ese formulario. Solo se pueden crear actividades de los conectados: una actividad
 * de formulario no se marca a mano, así que de un formulario sin conectar quedaría pendiente para siempre.
 *
 * «Marcar ingreso / salida» se descartó (decisión del cliente): las actividades solo existen con el ingreso ya marcado. «Registro de vehículos» es el USO de un
 * vehículo corporativo. «Movimiento de llaves» es el de una llave y «Uso de llaves», el de un llavero. Las actividades de supervisor (checklist, control de
 * asistencia, acta) viven en el puesto del supervisor y las cumple él durante su turno, aunque el registro apunte a otro puesto (el supervisado).
 */
export type GrupoFormulario = "inventario" | "cuando_aplica";

export type TipoFormulario = { id: string; etiqueta: string; grupo: GrupoFormulario; conectado: boolean };

export const TIPOS_FORMULARIO: readonly TipoFormulario[] = [
    { id: "acta_entrega_productos", etiqueta: "Entrega de productos – Acta de entrega de productos", grupo: "inventario", conectado: true },
    { id: "control_asistencia", etiqueta: "Control de asistencia", grupo: "inventario", conectado: true },
    { id: "registro_personas", etiqueta: "Registro de personas", grupo: "inventario", conectado: true },
    { id: "registro_vehiculos", etiqueta: "Registro de vehículos", grupo: "inventario", conectado: true },
    { id: "tiempo_alimentacion", etiqueta: "Tiempo de alimentación", grupo: "inventario", conectado: true },
    { id: "visitas_vehiculos", etiqueta: "Visitas de vehículos", grupo: "inventario", conectado: true },
    // «Vehículos detenidos*» de la lista del cliente es la pantalla «Revisión de vehículos», con frecuencia «cuando aplica» (respuesta del cliente, 2 de diciembre de 2026).
    { id: "vehiculos_detenidos", etiqueta: "Revisión de vehículos (vehículos detenidos)", grupo: "cuando_aplica", conectado: true },
    { id: "entrega_puesto", etiqueta: "Entrega de puesto", grupo: "inventario", conectado: true },
    { id: "checklist_supervision", etiqueta: "Checklist de supervisión", grupo: "inventario", conectado: true },
    { id: "agenda_minuta", etiqueta: "Agenda minuta", grupo: "cuando_aplica", conectado: true },
    { id: "apreciacion_vulnerabilidad", etiqueta: "Apreciación de vulnerabilidad", grupo: "cuando_aplica", conectado: true },
    { id: "apertura_cierre_puesto", etiqueta: "Apertura / cierre de puesto", grupo: "cuando_aplica", conectado: true },
    { id: "documentos_entregados", etiqueta: "Documentos entregados al cliente", grupo: "cuando_aplica", conectado: true },
    { id: "encuesta_clientes", etiqueta: "Encuesta a clientes", grupo: "cuando_aplica", conectado: true },
    { id: "evaluacion_personal", etiqueta: "Evaluación al personal", grupo: "cuando_aplica", conectado: true },
    { id: "incidentes", etiqueta: "Incidentes", grupo: "cuando_aplica", conectado: true },
    { id: "movimiento_llaves", etiqueta: "Movimiento de llaves", grupo: "cuando_aplica", conectado: true },
    { id: "uso_llaves", etiqueta: "Uso de llaves", grupo: "cuando_aplica", conectado: true },
    { id: "maestro_quejas", etiqueta: "Maestro de quejas y reclamos", grupo: "cuando_aplica", conectado: true },
    { id: "producto_no_conforme", etiqueta: "Producto no conforme", grupo: "cuando_aplica", conectado: true },
    { id: "registro_capacitaciones", etiqueta: "Registro de capacitaciones", grupo: "cuando_aplica", conectado: true },
    { id: "induccion_general", etiqueta: "Registro de inducción general", grupo: "cuando_aplica", conectado: true },
    { id: "induccion_recorrido", etiqueta: "Registro de inducción y recorrido", grupo: "cuando_aplica", conectado: true },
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

/**
 * Valida el formulario de una actividad junto con su frecuencia: un tipo conectado y, si es de los «cuando aplica», con esa frecuencia (no tienen esperado).
 * Lo usan la creación y la edición de actividades.
 */
export function validarActividadDeFormulario(raw: unknown, frecuencia: unknown): { ok: true; tipo: string | null } | { ok: false; message: string } {
    const v = validarTipoFormulario(raw);
    if (!v.ok || !v.tipo) return v;
    const t = tipoFormulario(v.tipo);
    if (t?.grupo === "cuando_aplica" && !esCuandoAplica(frecuencia)) {
        return { ok: false, message: `La actividad del formulario «${t.etiqueta}» debe tener la frecuencia «Cuando aplica».` };
    }
    return v;
}

/**
 * Formularios que se cumplen con el mismo registro. «Uso de llaves» se trata como «Movimiento de llaves» (préstamo y devolución con firmas, SEG-F-030) mientras el cliente
 * no diga otra cosa (decisión del 25 de noviembre, #229): un movimiento de una llave o de un llavero cumple las actividades de CUALQUIERA de los dos.
 */
const EQUIVALENTES: readonly (readonly string[])[] = [["movimiento_llaves", "uso_llaves"]];

/** El tipo y los que se cumplen con el mismo registro (siempre incluye al propio). */
export function tiposEquivalentes(id: string): string[] {
    const grupo = EQUIVALENTES.find((g) => g.includes(id));
    return grupo ? [...grupo] : [id];
}
