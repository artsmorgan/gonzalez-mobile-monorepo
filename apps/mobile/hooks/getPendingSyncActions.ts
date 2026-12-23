import AsyncStorage from '@react-native-async-storage/async-storage';

export interface PendingAction {
    id: string;
    type?: string;
    action?: string;
    [key: string]: any;
}

export interface PendingSyncActions {
    [storageKey: string]: PendingAction[];
}

/**
 * Obtiene todas las variables AsyncStorage que terminan en "_actions"
 * y que contienen acciones pendientes de sincronización
 */
export async function getPendingSyncActions(): Promise<PendingSyncActions> {
    const result: PendingSyncActions = {};

    // Lista de todas las variables AsyncStorage que terminan en "_actions"
    const actionStorageKeys = [
        'job_manuals_actions',
        'visitors_actions',
        'vehicles_actions',
        'bitacora_vehiculo_detenido_actions',
        'llaves_actions',
        'movimientos_llaves_actions',
        'llaveros_actions',
        'movimientos_llaveros_actions',
        'movimientos_activos_mantenimiento_actions',
        'articulo_mantenimiento_actions',
        'articulos_puesto_cambios_actions',
        'articulo_mantenimiento_delete_archivo_actions',
        'movimientos_articulos_mantenimiento_actions',
        'activo_mantenimiento_actions',
        'documentos_entregados_actions',
        'apreciacion_vulnerabilidad_actions',
        'notifications_actions',
        'lunchtime_actions',
        'lunch_time_horario_actions',
        'notes_actions',
        'activities_actions',
        'incidents_actions',
        'incident_contributions_actions',
        'evaluations_actions',
        'checklist_supervision_actions',
        'surveys_actions',
        'trainings_actions',
        'evaluations_staff_actions',
        'voice_notes_actions',
        'attendance_actions',
        'entrega_puestos_actions',
        'archivos_acciones_actions',
        'push_device_actions',
    ];

    // Obtener todas las acciones pendientes
    for (const key of actionStorageKeys) {
        try {
            const actionsStr = await AsyncStorage.getItem(key);
            if (actionsStr) {
                const actions = JSON.parse(actionsStr);
                if (Array.isArray(actions) && actions.length > 0) {
                    result[key] = actions;
                }
            }
        } catch (error) {
            console.error(`Error reading ${key}:`, error);
        }
    }

    return result;
}

/** Identificador estable para listar/eliminar (checklist create no tiene `id`). */
export function pendingActionRowId(storageKey: string, action: any, index: number): string {
    if (storageKey === 'checklist_supervision_actions' && action && typeof action === 'object') {
        return `checklist|${action.type || ''}|${action.id_local || ''}|${action.id ?? ''}`;
    }
    // Cola mixta: el mismo `id` numérico puede repetirse entre distintos `type` (p. ej. registro 7 OCP y otra evaluación 7).
    if (storageKey === 'evaluations_actions' && action && typeof action === 'object') {
        const t = String(action.type ?? '');
        const act = String(action.action ?? '');
        const id = action.id != null && action.id !== '' ? String(action.id) : '';
        const idLocal = action.id_local != null && action.id_local !== '' ? String(action.id_local) : '';
        return `eval|${t}|${act}|${id}|${idLocal}|i${index}`;
    }
    // Cola mixta: `sign`/`auto_visualizacion`/`visualizacion_field_update`/`quiz_result` pueden compartir
    // el mismo `id` de manual (p. ej. varias acciones pendientes del manual 13).
    if (storageKey === 'job_manuals_actions' && action && typeof action === 'object') {
        const t = String(action.type ?? '');
        const id = action.id != null && action.id !== '' ? String(action.id) : '';
        const manualLocalId = action.manualLocalId != null ? String(action.manualLocalId) : '';
        const manualId = action.manualId != null ? String(action.manualId) : '';
        const actionQueueId = action.action_queue_id != null ? String(action.action_queue_id) : '';
        const field = action.field != null ? String(action.field) : '';
        const empleadoId = action.empleadoId != null ? String(action.empleadoId) : '';
        return `jm|${t}|${id}|${manualLocalId}|${manualId}|${actionQueueId}|${field}|${empleadoId}`;
    }
    if (action?.uid) return String(action.uid);
    if (action?.id != null && action.id !== '') return String(action.id);
    if (action?.id_local) return String(action.id_local);
    return `${storageKey}-${index}`;
}

function checklistActionMatchesMarker(action: any, marker: string): boolean {
    if (!marker.startsWith('checklist|')) return false;
    const parts = marker.split('|');
    const type = parts[1] ?? '';
    const id_local = parts[2] ?? '';
    const id = parts[3] ?? '';
    return (
        String(action?.type || '') === type &&
        String(action?.id_local || '') === id_local &&
        String(action?.id ?? '') === id
    );
}

function evaluationsActionMatchesIndexMarker(action: any, marker: string, index: number): boolean {
    if (!marker.startsWith('eval|')) return false;
    const parts = marker.split('|');
    if (parts.length < 6) return false;
    const t = parts[1] ?? '';
    const act = parts[2] ?? '';
    const id = parts[3] ?? '';
    const idLocal = parts[4] ?? '';
    const idxPart = parts[5] ?? '';
    if (!idxPart.startsWith('i') || String(index) !== idxPart.slice(1)) return false;
    return (
        String(action?.type ?? '') === t &&
        String(action?.action ?? '') === act &&
        String(action?.id ?? '') === id &&
        String(action?.id_local ?? '') === idLocal
    );
}

function jobManualsActionMatchesMarker(action: any, marker: string): boolean {
    if (!marker.startsWith('jm|')) return false;
    const parts = marker.split('|');
    if (parts.length < 8) return false;
    const t = parts[1] ?? '';
    const id = parts[2] ?? '';
    const manualLocalId = parts[3] ?? '';
    const manualId = parts[4] ?? '';
    const actionQueueId = parts[5] ?? '';
    const field = parts[6] ?? '';
    const empleadoId = parts[7] ?? '';
    return (
        String(action?.type ?? '') === t &&
        String(action?.id ?? '') === id &&
        String(action?.manualLocalId ?? '') === manualLocalId &&
        String(action?.manualId ?? '') === manualId &&
        String(action?.action_queue_id ?? '') === actionQueueId &&
        String(action?.field ?? '') === field &&
        String(action?.empleadoId ?? '') === empleadoId
    );
}

/**
 * Elimina una acción específica de su variable AsyncStorage
 */
export async function removePendingAction(
    storageKey: string,
    actionId: string
): Promise<boolean> {
    try {
        const actionsStr = await AsyncStorage.getItem(storageKey);
        if (!actionsStr) return false;

        const actions = JSON.parse(actionsStr);
        if (!Array.isArray(actions)) return false;

        // La fila se identifica igual que al listarla: varias colas (actividades, entre ellas) no tienen `id`.
        const updatedActions = actions.filter((action: any, index: number) => {
            if (storageKey === 'checklist_supervision_actions' && actionId.startsWith('checklist|')) {
                return !checklistActionMatchesMarker(action, actionId);
            }
            if (storageKey === 'evaluations_actions' && actionId.startsWith('eval|')) {
                return !evaluationsActionMatchesIndexMarker(action, actionId, index);
            }
            if (storageKey === 'job_manuals_actions' && actionId.startsWith('jm|')) {
                return !jobManualsActionMatchesMarker(action, actionId);
            }
            return pendingActionRowId(storageKey, action, index) !== String(actionId);
        });

        if (updatedActions.length === actions.length) return false;

        // Si no quedan acciones, eliminar la clave, sino actualizarla
        if (updatedActions.length === 0) {
            await AsyncStorage.removeItem(storageKey);
        } else {
            await AsyncStorage.setItem(storageKey, JSON.stringify(updatedActions));
        }

        return true;
    } catch (error) {
        console.error(`Error removing action from ${storageKey}:`, error);
        return false;
    }
}

