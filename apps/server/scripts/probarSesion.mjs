#!/usr/bin/env node
/**
 * Prueba de la validez de la sesión (#181). SOLO contra el servidor local o de pruebas. Desde `apps/server`:
 *
 *   $env:PRUEBA_REFRESH_A = "<refreshToken que devuelve el login de la persona de pruebas>"
 *   node scripts/probarSesion.mjs --servidor http://localhost:3000 --a <id de la persona>
 *
 * Tarda algo más de 2 minutos (el margen de gracia del refresh). CIERRA TODAS las sesiones de esa persona, también la del teléfono.
 * Los tokens no se imprimen ni se guardan.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { idDelToken } from "./probarAlcance.mjs";

export const MARGEN_MS = 125_000;

export async function probarSesion({ refresh, personaId, enviar, esperar = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    const filas = [];
    const anotar = (caso, esperado, ok, status) => filas.push({ caso, esperado, resultado: ok ? "pasa" : "FALLA", detalle: `HTTP ${status}` });
    const renovar = (refreshToken) => enviar({ metodo: "POST", ruta: "/api/auth/refresh-token", cuerpo: { refreshToken, deviceName: "prueba-181" } });
    const consultar = (token) => enviar({ metodo: "GET", ruta: `/api/check-permissions?id=${personaId}`, token });
    const rechazado = (s) => s === 401 || s === 403;

    const primero = await renovar(refresh);
    anotar("Renovar con un refresh vigente", "aceptado", primero.status === 200, primero.status);
    if (primero.status !== 200) return filas;
    let { newAccessToken: acceso, newRefreshToken: vigente } = primero.body;

    const falso = await renovar(`${refresh}x`);
    anotar("Renovar con un refresh alterado", "rechazado", rechazado(falso.status), falso.status);

    await esperar(MARGEN_MS);
    const viejo = await renovar(refresh);
    anotar("Renovar con el refresh ya usado, pasado el margen", "rechazado", rechazado(viejo.status), viejo.status);

    const segundo = await renovar(vigente);
    anotar("Renovar con el refresh actual", "aceptado", segundo.status === 200, segundo.status);
    if (segundo.status === 200) ({ newAccessToken: acceso, newRefreshToken: vigente } = segundo.body);

    const alterado = await consultar(`${acceso}x`);
    anotar("Usar un token de acceso alterado", "rechazado", rechazado(alterado.status), alterado.status);

    const salida = await enviar({ metodo: "POST", ruta: "/api/auth/logout", cuerpo: { refreshToken: vigente }, token: acceso });
    anotar("Cerrar sesión", "aceptado", salida.status === 200, salida.status);

    const trasSalir = await renovar(vigente);
    anotar("Renovar después de cerrar sesión", "rechazado", rechazado(trasSalir.status), trasSalir.status);

    // Hallazgo ya documentado: el token de acceso solo se valida por firma y vencimiento. Se anota lo que pasa, sin aprobar ni reprobar.
    const despues = await consultar(acceso);
    filas.push({ caso: "Usar el token de acceso después de cerrar sesión", esperado: "se anota", resultado: "observado", detalle: rechazado(despues.status) ? `rechazado (HTTP ${despues.status})` : `sigue aceptado (HTTP ${despues.status})` });
    return filas;
}

export async function main(argv, env = process.env) {
    const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
    const servidor = arg("--servidor");
    const personaId = Number(arg("--a"));
    const refresh = String(env.PRUEBA_REFRESH_A ?? "").trim();
    if (!servidor || !Number.isInteger(personaId) || personaId <= 0) { console.error("Uso: node scripts/probarSesion.mjs --servidor URL --a ID"); return 2; }
    if (!refresh) { console.error("Define la variable de entorno PRUEBA_REFRESH_A (refreshToken del login)."); return 2; }
    if (idDelToken(refresh) !== personaId) { console.error("PRUEBA_REFRESH_A no es de la persona indicada en --a."); return 2; }
    const enviar = async ({ metodo, ruta, cuerpo, token }) => {
        const res = await fetch(new URL(ruta, servidor), {
            method: metodo,
            headers: { "Content-Type": "application/json", "ngrok-skip-browser-warning": "69420", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        });
        return { status: res.status, body: await res.json().catch(() => null) };
    };
    console.log("Probando la sesión (algo más de 2 minutos)…");
    let filas;
    try { filas = await probarSesion({ refresh, personaId, enviar }); }
    catch (e) { console.error(`No se pudo conectar: ${e instanceof Error ? e.message : e}`); return 2; }
    console.log(["", "| Caso | Esperado | Resultado | Detalle |", "|---|---|---|---|", ...filas.map((f) => `| ${f.caso} | ${f.esperado} | ${f.resultado} | ${f.detalle} |`)].join("\n"));
    return filas.some((f) => f.resultado === "FALLA") ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) process.exit(await main(process.argv.slice(2)));
