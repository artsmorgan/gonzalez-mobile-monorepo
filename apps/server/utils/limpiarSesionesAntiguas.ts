/**
 * Limpieza automática de las tablas de sesión: se conservan los días que diga `n_mobile_variables` (90 si la variable no existe) y se borra lo
 * anterior. Un valor que no sea un entero de 7 o más no borra nada de esa tabla: ante la duda, se conserva.
 *  - `refresh_token`: solo filas ya vencidas (un refresh token dura 7 días), así que no cierra ninguna sesión.
 *  - `c_login_marca_almuerzo`: solo inicios y renovaciones de sesión que nunca se ligaron a un turno ni a un almuerzo. Las filas con marca son el
 *    historial de ingresos, salidas y ubicaciones: no se borran.
 * Sin tarea programada: la disparan el inicio y la renovación de sesión, como mucho una vez al día por proceso, así limpia la misma base donde
 * se crean las filas.
 *
 * Módulo sin Next ni Prisma importados. Debe ser idéntico en `gonzalez-mobile-monorepo` (`apps/server/utils`) y en `gonzalez-mobile-dynamic-api`
 * (`utils`).
 */
export const VARIABLE_DIAS_REFRESH_TOKEN = "limpieza_refresh_token_dias";
export const VARIABLE_DIAS_LOGIN_MARCA = "limpieza_login_marca_dias";
export const DIAS_DE_HISTORIAL = 90;
/** Menos de lo que dura un refresh token no tiene sentido: casi siempre sería un error al escribir el valor. */
export const DIAS_MINIMOS = 7;

const DIA_MS = 24 * 60 * 60 * 1000;
/** Por tandas, para no bloquear la tabla con un borrado enorme la primera vez. */
const TANDA = 1000;
const MAX_TANDAS = 20;
/** Si quedó atraso (o falló), se continúa a los pocos minutos y no al día siguiente. */
const ESPERA_CON_ATRASO_MS = 5 * 60 * 1000;

let proximaMs = 0;

/** Borra por tandas lo que cumple `where`; `atraso` indica que quedó más por borrar. */
async function borrarPorTandas(tabla: any, where: Record<string, unknown>): Promise<{ borradas: number; atraso: boolean }> {
    let borradas = 0;
    for (let i = 0; i < MAX_TANDAS; i++) {
        const filas: { id: number }[] = await tabla.findMany({ where, select: { id: true }, orderBy: { id: "asc" }, take: TANDA });
        if (filas.length === 0) return { borradas, atraso: false };
        // Se repite `where`: una fila que se ligó a un turno entre la lectura y el borrado ya no se borra.
        const r = await tabla.deleteMany({ where: { ...where, id: { in: filas.map((f) => f.id) } } });
        borradas += r.count;
        if (filas.length < TANDA) return { borradas, atraso: false };
    }
    return { borradas, atraso: true };
}

/** Días a conservar: 90 sin variable; `null` (no borrar) si el valor no sirve. */
export function diasDeHistorial(valor: unknown): number | null {
    if (valor === undefined) return DIAS_DE_HISTORIAL;
    const texto = String(valor).trim();
    const dias = /^\d+$/.test(texto) ? Number(texto) : NaN;
    return Number.isSafeInteger(dias) && dias >= DIAS_MINIMOS && dias <= 36_500 ? dias : null;
}

/** Devuelve cuántas filas borró de cada tabla. Nunca lanza: la sesión es lo primero. */
export async function limpiarSesionesAntiguas(prisma: any, ahora: Date = new Date()): Promise<{ tokens: number; logins: number }> {
    const borradas = { tokens: 0, logins: 0 };
    const ms = ahora.getTime();
    if (ms < proximaMs) return borradas;
    proximaMs = ms + DIA_MS; // se aparta el turno antes de esperar: dos peticiones a la vez no limpian dos veces
    let variables: { variable_name: string; variable_value: string }[];
    try {
        variables = await prisma.n_mobile_variables.findMany({
            where: { variable_name: { in: [VARIABLE_DIAS_REFRESH_TOKEN, VARIABLE_DIAS_LOGIN_MARCA] } },
            orderBy: { id: "asc" },
        });
    } catch (error) {
        // Sin saber cuántos días conservar no se borra nada.
        proximaMs = ms + ESPERA_CON_ATRASO_MS;
        console.warn("No se pudo leer la configuración de la limpieza de sesiones:", error);
        return borradas;
    }
    const valorDe = new Map(variables.map((v) => [v.variable_name, v.variable_value]));
    const limpiezas = [
        ["tokens", "refresh_token", VARIABLE_DIAS_REFRESH_TOKEN, (corte: Date) => ({ createdAt: { lt: corte }, expiresAt: { lt: ahora } })],
        ["logins", "c_login_marca_almuerzo", VARIABLE_DIAS_LOGIN_MARCA, (corte: Date) => ({ fecha_hora: { lt: corte }, marca_id: null, hora_inicio_almuerzo: null, hora_fin_almuerzo: null })],
    ] as const;
    for (const [clave, tabla, variable, filtro] of limpiezas) {
        const dias = diasDeHistorial(valorDe.get(variable));
        if (dias === null) {
            console.warn(`La variable ${variable} no es un entero de ${DIAS_MINIMOS} o más: no se limpia ${tabla}.`);
            continue;
        }
        try {
            const r = await borrarPorTandas(prisma[tabla], filtro(new Date(ms - dias * DIA_MS)));
            borradas[clave] = r.borradas;
            if (r.atraso) proximaMs = ms + ESPERA_CON_ATRASO_MS;
        } catch (error) {
            proximaMs = ms + ESPERA_CON_ATRASO_MS;
            console.warn(`No se pudieron limpiar las filas antiguas de ${tabla}:`, error);
        }
    }
    return borradas;
}

/** Solo para pruebas. */
export function reiniciarLimpiezaDeSesiones(): void {
    proximaMs = 0;
}
