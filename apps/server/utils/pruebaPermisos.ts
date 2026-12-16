/**
 * Lógica de la prueba de permisos por ruta (#212), usada por `scripts/probarPermisosRutas.ts`.
 *
 * Las peticiones son inválidas a propósito (identificador inexistente y cuerpo mal formado): el permiso se revisa al verificar el token,
 * antes de leer los datos, así que Guardify queda registrado sin crear, cambiar ni borrar datos de negocio.
 */
import { permissionForRoute } from "./guardifyPermissions";

export const ID_INEXISTENTE = "999999999";
export const CUERPO_INVALIDO = "{prueba-de-permisos";

export type PruebaRuta = { metodo: string; ruta: string; permiso: string };

/** Ruta concreta a partir del archivo (`nomenclators/[tipo]/[id]/route.ts` → `/api/nomenclators/no-existe/999999999`). */
export function rutaConcreta(archivoRelativo: string): string {
    const partes = archivoRelativo.replace(/\\/g, "/").replace(/(^|\/)route\.ts$/, "").split("/").filter(Boolean);
    return "/api/" + partes.map((p) => (p === "[tipo]" ? "no-existe" : p.startsWith("[") ? ID_INEXISTENTE : p)).join("/");
}

/** Las escrituras de un archivo de ruta que el servidor protege con un permiso de Guardify. */
export function pruebasDeArchivo(archivoRelativo: string, contenido: string): PruebaRuta[] {
    const ruta = rutaConcreta(archivoRelativo);
    const metodos = [...contenido.matchAll(/export\s+(?:async\s+function|const)\s+(POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]!);
    return metodos.flatMap((metodo) => {
        const permiso = permissionForRoute(ruta, metodo);
        return permiso ? [{ metodo, ruta, permiso }] : [];
    });
}

/** `"MÉTODO /ruta"` de cada registro `guardify_permission` de tipo ruta que aparezca en un texto de logs (una línea por registro). */
export function rutasRegistradas(logs: string): Map<string, string> {
    const vistas = new Map<string, string>();
    for (const linea of logs.split(/\r?\n/)) {
        if (!linea.includes("guardify_permission")) continue;
        const limpia = linea.replace(/\\"/g, '"');
        const campo = (nombre: string) => new RegExp(`"${nombre}":"([^"]*)"`).exec(limpia)?.[1];
        const ruta = campo("route");
        const metodo = campo("method");
        const permiso = campo("permission");
        if (ruta && metodo && permiso) vistas.set(`${metodo} ${ruta}`, permiso);
    }
    return vistas;
}
