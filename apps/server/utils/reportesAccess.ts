/**
 * Control de acceso por operación de `/api/reportes` (issue #169).
 *
 * `executeReportesOperation` solo comprobaba que el JWT fuera válido: cualquier empleado podía ejecutar CUALQUIER operación, incluidas las de
 * administración (`purgeOldReports`, `previewUserLoginRefreshTokens`). Ahora cada operación tiene una entrada EXPLÍCITA en esta tabla y lo que
 * no está en ella se **deniega** (una operación nueva sin entrada queda cerrada hasta que alguien decida quién la puede usar).
 *
 * - `authenticated`: cualquier empleado con sesión válida (el comportamiento de siempre para los reportes y búsquedas).
 * - `admin`: solo administración = empleados de `n_employees_superadmin` (el mismo criterio que Nomencladores y Módulos liberados).
 */
export type ReportesAccess = "authenticated" | "admin" | "permission";

/**
 * `permission`: además de la sesión, hace falta el permiso de Guardify de la pantalla de Reportes (#248). Sin Guardify (o si no tiene a la persona)
 * sigue como siempre: cualquier empleado con sesión. Solo crear reportes y las vistas previas; las búsquedas y utilidades siguen abiertas
 * porque otras pantallas las comparten.
 */
export const PERM_REPORTES = "administracion.reportes";

export const REPORTES_OPERATIONS: Readonly<Record<string, ReportesAccess>> = {
    // Administración
    purgeOldReports: "admin",
    previewUserLoginRefreshTokens: "admin",

    // Búsquedas y utilidades de las pantallas de reportes
    searchEmployees: "authenticated",
    searchActaStructure: "authenticated",
    searchAlmuerzoCedulas: "authenticated",
    searchCorporateVehicles: "authenticated",
    listReports: "authenticated",
    mobileReportUploadsPath: "authenticated",
    createReportJob: "permission",
    createReportePuesto: "authenticated",
    listReportesPuesto: "authenticated",

    // Vistas previas de cada módulo
    previewAccionesPersonales: "permission",
    previewActaEntregaProductos: "permission",
    previewActividades: "permission",
    previewAgendaMinuta: "permission",
    previewAperturaCierrePuesto: "permission",
    previewArticulosPuesto: "permission",
    previewBitacoraNovedades: "permission",
    previewCambiosUbicacionPuesto: "permission",
    previewChecklistSupervision: "permission",
    previewControlAsistencia: "permission",
    previewDocumentosEntregados: "permission",
    previewEncuestaSatisfaccion: "permission",
    previewEntregaPuesto: "permission",
    previewEvaluacionPersonal: "permission",
    previewIncidentes: "permission",
    previewInduccionRecorrido: "permission",
    previewLlaveros: "permission",
    previewLlaves: "permission",
    previewLoginMarca: "permission",
    previewMaestroQuejas: "permission",
    previewMantenimientoArticulos: "permission",
    previewManualesPuesto: "permission",
    previewMutuosAcuerdos: "permission",
    previewNotasVoz: "permission",
    previewProductoNoConforme: "permission",
    previewRegistroCapacitaciones: "permission",
    previewRegistroInduccionGeneral: "permission",
    previewRegistroVehiculosCorporativos: "permission",
    previewRegistroVisitas: "permission",
    previewRevisionVehiculos: "permission",
    previewSolicitudesPermiso: "permission",
    previewTiempoAlmuerzo: "permission",
    previewVisitasVehiculos: "permission",
    previewVulnerabilidad: "permission",
};

/** Error de `/api/reportes` con el código HTTP que le corresponde (403 por permiso, no un 500 genérico). */
export class ReportesApiError extends Error {
    constructor(
        message: string,
        public readonly httpStatus: number,
    ) {
        super(message);
        this.name = "ReportesApiError";
    }
}

export type ReportesAuthorization = { ok: true } | { ok: false; httpStatus: 403; message: string };

/** `isAdmin` es perezoso: solo se consulta (a la base) cuando la operación lo exige. */
export type ReportesActor = {
    empleadoId: number;
    isAdmin: () => Promise<boolean>;
    /** ¿Tiene el permiso de Reportes (`PERM_REPORTES`)? Perezoso. Si falta, las operaciones con `permission` se deniegan. */
    hasPermission?: () => Promise<boolean>;
};

/** ¿Puede este empleado ejecutar la operación? Lo que no está en la tabla se deniega. */
export async function authorizeReportesOperation(operation: string, actor: ReportesActor): Promise<ReportesAuthorization> {
    const op = String(operation ?? "").trim();
    const required = Object.prototype.hasOwnProperty.call(REPORTES_OPERATIONS, op) ? REPORTES_OPERATIONS[op] : undefined;
    if (!required) {
        return { ok: false, httpStatus: 403, message: "Operación no permitida" };
    }
    if (required === "authenticated") {
        return Number.isFinite(actor.empleadoId) && actor.empleadoId > 0 ? { ok: true } : { ok: false, httpStatus: 403, message: "Operación no permitida" };
    }
    if (required === "permission") {
        let allowed = false;
        try {
            allowed = Number.isFinite(actor.empleadoId) && actor.empleadoId > 0 && !!actor.hasPermission && (await actor.hasPermission());
        } catch {
            allowed = false; // ante cualquier fallo al consultar el permiso se deniega
        }
        return allowed ? { ok: true } : { ok: false, httpStatus: 403, message: `permission_denied|${PERM_REPORTES}` };
    }
    let admin = false;
    try {
        admin = Number.isFinite(actor.empleadoId) && actor.empleadoId > 0 && (await actor.isAdmin());
    } catch {
        admin = false; // ante cualquier fallo al consultar el rol se deniega
    }
    return admin ? { ok: true } : { ok: false, httpStatus: 403, message: "No tienes permiso para esta operación" };
}
