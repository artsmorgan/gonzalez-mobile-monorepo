/**
 * Prueba de permisos de Guardify en todas las escrituras protegidas (#212). SOLO para el servidor de pruebas. Desde `apps/server`:
 *
 *   $env:PRUEBA_SERVIDOR = "https://<servidor-de-pruebas>"
 *   $env:PRUEBA_TOKEN = "<token de acceso de la persona de pruebas>"
 *   npx tsx scripts/probarPermisosRutas.ts              # envía las peticiones
 *   npx tsx scripts/probarPermisosRutas.ts --lista      # solo muestra qué enviaría
 *   npx tsx scripts/probarPermisosRutas.ts --comparar logs.txt   # cruza los logs `guardify_permission` con las rutas (sin enviar nada)
 *
 * Opcional: `PRUEBA_APP_VERSION` (si el servidor exige la última versión de la app). El token no se imprime ni se guarda.
 */
import fs from "node:fs";
import path from "node:path";
import { CUERPO_INVALIDO, pruebasDeArchivo, rutasRegistradas, type PruebaRuta } from "../utils/pruebaPermisos";

const apiRoot = path.resolve(__dirname, "..", "app", "api");

function archivos(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) archivos(p, out);
        else if (e.name === "route.ts") out.push(p);
    }
    return out;
}

const pruebas: PruebaRuta[] = archivos(apiRoot).flatMap((f) => pruebasDeArchivo(path.relative(apiRoot, f), fs.readFileSync(f, "utf8")));

function comparar(archivo: string) {
    const vistas = rutasRegistradas(fs.readFileSync(archivo, "utf8"));
    const sinRegistro = pruebas.filter((p) => !vistas.has(`${p.metodo} ${p.ruta}`));
    const otroPermiso = pruebas.filter((p) => (vistas.get(`${p.metodo} ${p.ruta}`) ?? p.permiso) !== p.permiso);
    console.log(`Con registro: ${pruebas.length - sinRegistro.length} de ${pruebas.length}`);
    for (const p of otroPermiso) console.log(`PERMISO DISTINTO  ${p.metodo} ${p.ruta}: ${vistas.get(`${p.metodo} ${p.ruta}`)} (se esperaba ${p.permiso})`);
    console.log("\nSin registro (la persona tiene el permiso, o la ruta no pasó por el control):");
    for (const permiso of [...new Set(sinRegistro.map((p) => p.permiso))].sort()) {
        console.log(`  ${permiso}`);
        for (const p of sinRegistro.filter((x) => x.permiso === permiso)) console.log(`    ${p.metodo} ${p.ruta}`);
    }
}

async function enviar() {
    const base = (process.env.PRUEBA_SERVIDOR ?? "").trim().replace(/\/+$/, "");
    const token = (process.env.PRUEBA_TOKEN ?? "").trim();
    if (!base || !token) throw new Error("Faltan PRUEBA_SERVIDOR y/o PRUEBA_TOKEN.");
    const version = (process.env.PRUEBA_APP_VERSION ?? "").trim();

    console.log(`Servidor: ${base}\nPeticiones: ${pruebas.length}\n`);
    let denegadas = 0;
    for (const p of pruebas) {
        const res = await fetch(base + p.ruta, {
            method: p.metodo,
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "ngrok-skip-browser-warning": "69420", ...(version ? { "X-App-Version": version } : {}) },
            body: CUERPO_INVALIDO,
        });
        const body = (await res.json().catch(() => ({}))) as { message?: unknown; expired?: unknown };
        const mensaje = String(body.message ?? "");
        // Con estos casos la prueba no vale: mejor parar que enviar las demás.
        if (res.status === 401 || body.expired === true) throw new Error("El token venció o no es válido: genere uno nuevo.");
        if (res.status === 426) throw new Error("El servidor exige otra versión de la app: defina PRUEBA_APP_VERSION.");
        if (mensaje.startsWith("device_not_approved")) throw new Error("El control de equipos (Guardify) rechazó la petición: " + mensaje);
        if (mensaje === `permission_denied|${p.permiso}`) denegadas++;
        console.log(`${res.status}  ${p.metodo.padEnd(6)} ${p.ruta}  [${p.permiso}]${mensaje ? "  " + mensaje.slice(0, 80) : ""}`);
    }
    console.log(`\nDenegadas por permiso: ${denegadas} de ${pruebas.length}.`);
    console.log("En `observe` es normal que sea 0: el resultado está en los logs `guardify_permission` del servidor (use --comparar).");
}

const [opcion, archivo] = process.argv.slice(2);

(async () => {
    if (opcion === "--lista") {
        for (const p of pruebas) console.log(`${p.metodo.padEnd(6)} ${p.ruta}  [${p.permiso}]`);
        console.log(`\n${pruebas.length} peticiones.`);
    } else if (opcion === "--comparar" && archivo) comparar(archivo);
    else if (!opcion) await enviar();
    else throw new Error("Opción no reconocida. Use --lista o --comparar <archivo>.");
})().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
});
