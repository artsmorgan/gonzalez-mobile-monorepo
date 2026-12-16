/**
 * Interruptor de PRUEBAS para forzar un 403 que NO viene de Guardify (issue #211, punto 3): la app no debe sacar la acción de la cola sin conexión ni
 * mostrar el aviso de Guardify. El mensaje NO empieza con `permission_denied|`, igual que los controles de alcance del servidor.
 *
 *   FORZAR_403_PRUEBA=on|off     (sin definir = off)
 *   FORZAR_403_RUTAS=POST:/api/incidents        (opcional; varias separadas por comas; `MÉTODO:/ruta` exacta)
 *
 * Nunca actúa con `APP_MODE=production`. Quitarlo al cerrar el #211. Sin dependencias: se usa desde `middleware.ts`.
 */
export const RUTAS_POR_DEFECTO = "POST:/api/incidents";
export const MENSAJE_403_PRUEBA = "403 forzado para pruebas (FORZAR_403_PRUEBA): no tiene permiso para esta operación.";

export function debeForzar403(metodo: string, ruta: string, env: Record<string, string | undefined> = process.env): boolean {
    if (String(env.FORZAR_403_PRUEBA ?? "").trim().toLowerCase() !== "on") return false;
    if (String(env.APP_MODE ?? "").trim().toLowerCase() === "production") return false;
    const limpiar = (r: string) => r.trim().replace(/\/+$/, "");
    const rutas = String(env.FORZAR_403_RUTAS ?? "").trim() || RUTAS_POR_DEFECTO;
    return rutas.split(",").some((par) => {
        const i = par.indexOf(":");
        return i > 0 && par.slice(0, i).trim().toUpperCase() === metodo.toUpperCase() && limpiar(par.slice(i + 1)) === limpiar(ruta);
    });
}

export const cuerpo403DePrueba = () => ({ status: false, code: "permission_denied", message: MENSAJE_403_PRUEBA });
