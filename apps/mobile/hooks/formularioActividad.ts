/**
 * Actividades de formulario (#240): una actividad que se cumple sola al llenar un formulario del módulo (no se marca a mano).
 * Es la lista de la ficha del cliente y debe coincidir con `utils/actividades/tiposFormulario.ts` del servidor (una prueba del servidor lo comprueba).
 *  - `inventario`: grupo a–j, «como Inventario»: con la frecuencia que se le dé a la actividad.
 *  - `cuando_aplica`: la actividad lleva siempre la frecuencia «Cuando aplica» (sin esperado): se cumple cada vez que se guarda el formulario.
 * `ruta` es la pantalla del módulo, para el botón «Llenar formulario».
 */
export type GrupoFormulario = 'inventario' | 'cuando_aplica';
export type TipoFormularioActividad = { id: string; etiqueta: string; grupo: GrupoFormulario; ruta: string };

export const FORMULARIOS_ACTIVIDAD: readonly TipoFormularioActividad[] = [
  { id: 'acta_entrega_productos', etiqueta: 'Entrega de productos – Acta de entrega de productos', grupo: 'inventario', ruta: 'ActaEntregaProductos' },
  { id: 'control_asistencia', etiqueta: 'Control de asistencia', grupo: 'inventario', ruta: 'AttendanceControl' },
  { id: 'registro_personas', etiqueta: 'Registro de personas', grupo: 'inventario', ruta: 'Visitors' },
  { id: 'registro_vehiculos', etiqueta: 'Registro de vehículos', grupo: 'inventario', ruta: 'CorporateVehicles' },
  { id: 'tiempo_alimentacion', etiqueta: 'Tiempo de alimentación', grupo: 'inventario', ruta: 'LunchTime' },
  { id: 'visitas_vehiculos', etiqueta: 'Visitas de vehículos', grupo: 'inventario', ruta: 'Vehicles' },
  // «Vehículos detenidos*» del cliente = pantalla «Revisión de vehículos», «cuando aplica» (2 de diciembre de 2026).
  { id: 'vehiculos_detenidos', etiqueta: 'Revisión de vehículos (vehículos detenidos)', grupo: 'cuando_aplica', ruta: 'BitacoraVehiculosDetenidos' },
  { id: 'entrega_puesto', etiqueta: 'Entrega de puesto', grupo: 'inventario', ruta: 'EntregaPuestos' },
  { id: 'checklist_supervision', etiqueta: 'Checklist de supervisión', grupo: 'inventario', ruta: 'ChecklistSupervision' },
  { id: 'agenda_minuta', etiqueta: 'Agenda minuta', grupo: 'cuando_aplica', ruta: 'PhysicalMinuteAgenda' },
  { id: 'apreciacion_vulnerabilidad', etiqueta: 'Apreciación de vulnerabilidad', grupo: 'cuando_aplica', ruta: 'ApreciacionVulnerabilidad' },
  { id: 'apertura_cierre_puesto', etiqueta: 'Apertura / cierre de puesto', grupo: 'cuando_aplica', ruta: 'OpeningClosingPosition' },
  { id: 'documentos_entregados', etiqueta: 'Documentos entregados al cliente', grupo: 'cuando_aplica', ruta: 'DocumentosEntregados' },
  { id: 'encuesta_clientes', etiqueta: 'Encuesta a clientes', grupo: 'cuando_aplica', ruta: 'SatisfactionSurveys' },
  { id: 'evaluacion_personal', etiqueta: 'Evaluación al personal', grupo: 'cuando_aplica', ruta: 'StaffEvaluations' },
  { id: 'incidentes', etiqueta: 'Incidentes', grupo: 'cuando_aplica', ruta: 'Incidents' },
  { id: 'movimiento_llaves', etiqueta: 'Movimiento de llaves', grupo: 'cuando_aplica', ruta: 'Llaves' },
  { id: 'uso_llaves', etiqueta: 'Uso de llaves', grupo: 'cuando_aplica', ruta: 'Llaves' },
  { id: 'maestro_quejas', etiqueta: 'Maestro de quejas y reclamos', grupo: 'cuando_aplica', ruta: 'ComplaintsMaster' },
  { id: 'producto_no_conforme', etiqueta: 'Producto no conforme', grupo: 'cuando_aplica', ruta: 'NonConformingProduct' },
  { id: 'registro_capacitaciones', etiqueta: 'Registro de capacitaciones', grupo: 'cuando_aplica', ruta: 'Trainings' },
  { id: 'induccion_general', etiqueta: 'Registro de inducción general', grupo: 'cuando_aplica', ruta: 'GeneralInductionRegister' },
  { id: 'induccion_recorrido', etiqueta: 'Registro de inducción y recorrido', grupo: 'cuando_aplica', ruta: 'InductionTourRecord' },
];

export function formularioActividad(id: string | null | undefined): TipoFormularioActividad | null {
  return FORMULARIOS_ACTIVIDAD.find((f) => f.id === id) ?? null;
}

/** Valor del selector de «Tipo de actividad»: `Normal`, `Inventario` o `form:<tipo>`. */
export const PREFIJO_FORMULARIO = 'form:';

/** `tipo_formulario` que se manda al servidor para el valor del selector (null si no es de formulario). */
export function tipoFormularioDeSeleccion(seleccion: string): string | null {
  return seleccion.startsWith(PREFIJO_FORMULARIO) ? seleccion.slice(PREFIJO_FORMULARIO.length) : null;
}

/** ¿El valor del selector es un formulario «cuando aplica»? Su frecuencia queda fija en «Cuando aplica». */
export function seleccionEsCuandoAplica(seleccion: string): boolean {
  return formularioActividad(tipoFormularioDeSeleccion(seleccion))?.grupo === 'cuando_aplica';
}

/** Valor del selector para una actividad ya creada. */
export function seleccionDeActividad(a: { es_revision_equipo?: boolean; tipo_formulario?: string | null }): string {
  if (a.tipo_formulario && formularioActividad(a.tipo_formulario)) return PREFIJO_FORMULARIO + a.tipo_formulario;
  return a.es_revision_equipo ? 'Inventario' : 'Normal';
}

/** Para el selector: en orden alfabético por nombre (después de «Normal» e «Inventario», que van primero). */
export const FORMULARIOS_ACTIVIDAD_ORDENADOS: readonly TipoFormularioActividad[] = [...FORMULARIOS_ACTIVIDAD].sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es'));
