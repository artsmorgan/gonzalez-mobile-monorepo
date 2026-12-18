#!/usr/bin/env node
/**
 * Prueba del #253 (bitácora del puesto) contra la BASE DE PRUEBAS, con evidencia para adjuntar al ticket. Solo LEE.
 * La lectura la hace `probarBitacora253.ts` (en proceso, con el mismo acceso a datos que usa la app: la base espejo por Prisma y la API dinámica local para
 * el resto); este archivo tiene las comprobaciones y el informe. Con la API dinámica en marcha (`SERVER_URL`, p. ej. http://localhost:3001), desde `apps/server`:
 *
 *   npx tsx --env-file=.env scripts/probarBitacora253.ts --alcance puesto:15 --desde 2026-12-14 --hasta 2026-12-19
 *   (opcional) --empresa   --salida docs/pruebas
 *
 * - No hace falta el servidor de Next ni la llave de Guardify: se llama al mismo manejador de reportes con una llave inventada en cada corrida.
 * - `--alcance`: nodo de la estructura (`puesto:ID`, `contrato:ID`…). Con alcance se prueba el filtro por puesto del bloque 4.
 * - `--desde` incluido y `--hasta` EXCLUIDO, como los reportes de Guardify.
 * - `--empresa`: además consulta el mismo periodo SIN alcance (toda la empresa) para medir cuánto tardaba antes y comprobar que da las mismas filas del
 *   puesto. Puede ser lento y pesado: úsalo con un periodo corto.
 *
 * Compara la bitácora con los reportes de origen (incidentes, supervisiones, control de asistencia, cumplimiento de actividades) y con la evidencia.
 * Escribe `evidencia-253-<desde>.md` y `.json` SIN datos personales: solo conteos, tiempos y enlaces `tabla#id` (el repositorio del ticket es público).
 * Cada corrida es un proceso nuevo, así que los tiempos son de lectura real (sin la caché del servidor).
 */
import fs from "node:fs";
import path from "node:path";

export const COLUMNAS_NUEVAS = ["registrado_por", "registrado_por_cedula", "turno", "estado", "modificado", "modificado_por", "dispositivo", "latitud", "longitud", "firma", "cedula"];
/** Tipos de evento cuyo módulo guarda quién lo registró. */
export const CON_AUTOR = ["Novedad", "Entrega de puesto", "Apertura de puesto", "Cierre de puesto", "Vehículo detenido", "Incidente", "Tiempo de alimentación", "Supervisión", "Control de asistencia", "Ingreso", "Salida", "Turno planificado"];
/** Tipos de evento cuyo módulo NO guarda quién lo registró: nunca debe salir un autor inventado. */
export const SIN_AUTOR = ["Movimiento de llave", "Uso de llavero"];
const GENERICO_ENTREGA = "Entrega y recibo del puesto entre turnos";

const ok = (bloque, comprobacion, detalle) => ({ bloque, comprobacion, resultado: "PASA", detalle });
const falla = (bloque, comprobacion, detalle) => ({ bloque, comprobacion, resultado: "FALLA", detalle });
const aviso = (bloque, comprobacion, detalle) => ({ bloque, comprobacion, resultado: "AVISO", detalle });
const omite = (bloque, comprobacion, detalle) => ({ bloque, comprobacion, resultado: "OMITIDO", detalle });
const dia = (f) => String(f ?? "").slice(0, 10);
const lleno = (v) => v !== null && v !== undefined && String(v).trim() !== "";
const pct = (n, total) => (total ? `${Math.round((n / total) * 100)} %` : "—");

/** Conteos por tipo de evento (solo números). */
export function resumirPorTipo(rows) {
    const por = new Map();
    for (const r of rows) {
        const t = por.get(r.tipo_evento) ?? { tipo: r.tipo_evento, total: 0, conAutor: 0, conCedulaAutor: 0, conTurno: 0, conEvidencia: 0, modificados: 0 };
        t.total++;
        if (lleno(r.registrado_por)) t.conAutor++;
        if (lleno(r.registrado_por_cedula)) t.conCedulaAutor++;
        if (lleno(r.turno)) t.conTurno++;
        if (lleno(r.firma)) t.conEvidencia++;
        if (lleno(r.modificado)) t.modificados++;
        por.set(r.tipo_evento, t);
    }
    return [...por.values()].sort((a, b) => b.total - a.total);
}

/** Bloques 1, 2 y 3 sobre las filas de la bitácora y los reportes de origen (`origen[modulo]` = filas, o `null` si no se pudo leer). */
export function verificarBitacora({ filas, origen, desde, hasta, hoy, muestrasEvidencia = [] }) {
    const v = [];
    const tipos = resumirPorTipo(filas);
    const de = (t) => filas.filter((r) => r.tipo_evento === t);
    if (!filas.length) return [omite("General", "Hay filas que revisar", "La bitácora no devolvió filas en ese periodo y alcance: prueba con otro puesto o fechas.")];

    // ---- Bloque 1
    const sinColumnas = COLUMNAS_NUEVAS.filter((c) => filas.some((r) => !(c in r)));
    v.push(sinColumnas.length ? falla("1", "Las columnas nuevas llegan en cada fila", `Faltan: ${sinColumnas.join(", ")}`) : ok("1", "Las columnas nuevas llegan en cada fila", `${COLUMNAS_NUEVAS.length} columnas en las ${filas.length} filas`));

    const sinAutorMal = SIN_AUTOR.flatMap((t) => de(t).filter((r) => lleno(r.registrado_por) || lleno(r.registrado_por_cedula)).map(() => t));
    v.push(sinAutorMal.length ? falla("1", "Donde el módulo no guarda quién registró, el campo queda vacío", `${sinAutorMal.length} fila(s) de llaves traen un autor`) : ok("1", "Donde el módulo no guarda quién registró, el campo queda vacío", `${SIN_AUTOR.reduce((s, t) => s + de(t).length, 0)} fila(s) de llaves y llaveros, todas sin autor`));

    const sinAutor = tipos.filter((t) => CON_AUTOR.includes(t.tipo) && t.conAutor === 0);
    const conAutor = tipos.filter((t) => CON_AUTOR.includes(t.tipo));
    v.push(
        !conAutor.length ? omite("1", "Quién registró aparece donde el módulo lo guarda", "No hay filas de esos módulos en el periodo")
            : sinAutor.length ? aviso("1", "Quién registró aparece donde el módulo lo guarda", `Ninguna fila trae autor en: ${sinAutor.map((t) => t.tipo).join(", ")} (puede ser que esos registros no tengan autor guardado)`)
            : ok("1", "Quién registró aparece donde el módulo lo guarda", conAutor.map((t) => `${t.tipo} ${pct(t.conAutor, t.total)}`).join(" · ")),
    );

    const turnosMalos = filas.filter((r) => lleno(r.turno) && !["D", "M", "N"].includes(String(r.turno)));
    const conTurno = filas.filter((r) => lleno(r.turno)).length;
    v.push(turnosMalos.length ? falla("1", "El turno es D, M, N o vacío", `${turnosMalos.length} fila(s) con otro valor`) : ok("1", "El turno es D, M, N o vacío", `${conTurno} de ${filas.length} filas (${pct(conTurno, filas.length)}) traen turno`));

    const modSinAutor = filas.filter((r) => lleno(r.modificado) && !lleno(r.modificado_por));
    const modificados = filas.filter((r) => lleno(r.modificado)).length;
    v.push(!modificados ? omite("1", "Las correcciones traen quién y cuándo", "Ningún registro del periodo fue editado") : modSinAutor.length ? aviso("1", "Las correcciones traen quién y cuándo", `${modSinAutor.length} de ${modificados} editados no traen quién`) : ok("1", "Las correcciones traen quién y cuándo", `${modificados} registro(s) editados, todos con quién`));

    if (!muestrasEvidencia.length) {
        v.push(omite("1", "La evidencia de la fila coincide con la del registro de origen", filas.some((r) => lleno(r.firma)) ? "No se pudo consultar la evidencia" : "Ninguna fila del periodo tiene evidencia (hace falta un registro hecho desde la app con la versión que la envía)"));
    } else {
        const malas = muestrasEvidencia.filter((m) => !m.coincide);
        v.push(malas.length ? falla("1", "La evidencia de la fila coincide con la del registro de origen", `No coincide en: ${malas.map((m) => m.enlace).join(", ")}`) : ok("1", "La evidencia de la fila coincide con la del registro de origen", `${muestrasEvidencia.length} muestra(s): ${muestrasEvidencia.map((m) => `${m.enlace}${m.valida === false ? " (firma sin validar)" : ""}`).join(", ")}`));
    }

    // ---- Bloque 2
    const entregas = de("Entrega de puesto");
    const genericas = entregas.filter((r) => r.resumen === GENERICO_ENTREGA).length;
    v.push(!entregas.length ? omite("2", "La entrega de puesto dice quién entrega, quién recibe y el turno", "Sin entregas de puesto en el periodo") : genericas ? aviso("2", "La entrega de puesto dice quién entrega, quién recibe y el turno", `${entregas.length - genericas} con datos y ${genericas} con el texto genérico (registros sin nombres guardados)`) : ok("2", "La entrega de puesto dice quién entrega, quién recibe y el turno", `${entregas.length} entrega(s), todas con datos; ${entregas.filter((r) => lleno(r.turno)).length} con turno`));

    const incidentes = de("Incidente");
    if (!incidentes.length) v.push(omite("2", "Los incidentes traen su estado y coincide con el reporte de incidentes", "Sin incidentes en el periodo"));
    else {
        const raros = incidentes.filter((r) => !["Abierto", "Cerrado"].includes(r.estado));
        const rep = origen.incidentes;
        const difieren = rep ? incidentes.filter((r) => { const o = rep.find((x) => Number(x.id) === Number(r.registro_id)); return o && (o.estado === "Solucionado" ? "Cerrado" : "Abierto") !== r.estado; }) : [];
        const sinPar = rep ? incidentes.filter((r) => !rep.some((x) => Number(x.id) === Number(r.registro_id))).length : 0;
        v.push(raros.length || difieren.length ? falla("2", "Los incidentes traen su estado y coincide con el reporte de incidentes", `${raros.length} con estado inválido, ${difieren.length} distintos del reporte`) : ok("2", "Los incidentes traen su estado y coincide con el reporte de incidentes", `${incidentes.length} incidente(s): ${incidentes.filter((r) => r.estado === "Cerrado").length} cerrados y ${incidentes.filter((r) => r.estado === "Abierto").length} abiertos${rep ? `; ${incidentes.length - sinPar} cotejados con el reporte` : "; reporte de incidentes no disponible"}`));
    }
    const movLlave = de("Movimiento de llave");
    const T_LLAVES = "Las llaves indican si se devolvieron (casilla opcional)";
    if (!movLlave.length) v.push(omite("2", T_LLAVES, "Sin movimientos de llave en el periodo"));
    else {
        const devuelta = movLlave.filter((r) => r.estado === "Devuelta").length, noDevuelta = movLlave.filter((r) => r.estado === "No devuelta").length, sinIndicar = movLlave.filter((r) => r.estado == null || r.estado === "").length;
        const raros = movLlave.length - devuelta - noDevuelta - sinIndicar;
        const incoherentes = movLlave.filter((r) => /llave devuelta$/.test(String(r.resumen)) !== (r.estado === "Devuelta") || /llave no devuelta$/.test(String(r.resumen)) !== (r.estado === "No devuelta")).length;
        const detalle = `${movLlave.length} movimiento(s): ${devuelta} devueltas, ${noDevuelta} no devueltas, ${sinIndicar} sin indicar`;
        if (raros || incoherentes) v.push(falla("2", T_LLAVES, `${detalle}; ${raros} con estado inválido, ${incoherentes} cuyo resumen no coincide con el estado`));
        else if (devuelta + noDevuelta === 0) v.push(omite("2", T_LLAVES, `${detalle}: ninguno trae la casilla (son anteriores a la columna o la migración no está aplicada)`));
        else v.push(ok("2", T_LLAVES, detalle));
    }

    // ---- Bloque 3
    for (const [tipo, modulo] of [["Supervisión", "checklist_supervision"], ["Control de asistencia", "control_asistencia"]]) {
        const rep = origen[modulo];
        const n = de(tipo).length;
        v.push(!rep ? omite("3", `${tipo}: la bitácora coincide con el reporte ${modulo}`, "No se pudo leer el reporte de origen") : rep.length === n ? ok("3", `${tipo}: la bitácora coincide con el reporte ${modulo}`, `${n} registro(s) en ambos`) : falla("3", `${tipo}: la bitácora coincide con el reporte ${modulo}`, `la bitácora trae ${n} y el reporte ${rep.length}`));
    }

    const faltan = de("Actividad no cumplida");
    const cump = origen.cumplimiento_actividades;
    const sinDatos = faltan.filter((r) => !lleno(r.turno) || !lleno(r.resumen));
    if (!cump) v.push(omite("3", "Las actividades no cumplidas coinciden con `faltantes` del cumplimiento", "No se pudo leer el reporte de cumplimiento"));
    else {
        const esperado = cump.filter((r) => dia(r.fecha) < hoy).reduce((s, r) => s + Number(r.faltantes ?? 0), 0);
        v.push(faltan.length !== esperado ? falla("3", "Las actividades no cumplidas coinciden con `faltantes` del cumplimiento", `la bitácora trae ${faltan.length} y el cumplimiento suma ${esperado} (días ya terminados)`) : sinDatos.length ? falla("3", "Cada actividad no cumplida trae actividad y turno", `${sinDatos.length} fila(s) sin turno o sin nombre`) : ok("3", "Las actividades no cumplidas coinciden con `faltantes` del cumplimiento", `${faltan.length} actividad(es) no cumplidas, todas con actividad y turno`));
    }
    const fuera = de("Actividad cumplida").filter((r) => dia(r.fecha) < desde || dia(r.fecha) >= hasta);
    v.push(!de("Actividad cumplida").length ? omite("3", "Las actividades cumplidas se ubican por la hora en que se marcaron", "Sin actividades cumplidas en el periodo") : fuera.length ? falla("3", "Las actividades cumplidas se ubican por la hora en que se marcaron", `${fuera.length} fila(s) con fecha fuera del periodo`) : ok("3", "Las actividades cumplidas se ubican por la hora en que se marcaron", `${de("Actividad cumplida").length} fila(s), todas dentro del periodo`));
    return v;
}

/** Bloque 4: el filtro por puesto. `empresa` = la misma consulta sin alcance (opcional). */
export function verificarRendimiento({ conAlcance, empresa }) {
    const v = [];
    v.push(ok("4", "La consulta con alcance responde", `${conAlcance.rows.length} fila(s) en ${conAlcance.ms} ms`));
    if (!empresa) { v.push(omite("4", "Mismas filas que sin filtrar, y más rápido", "No se pidió (`--empresa`)")); return v; }
    if (!empresa.ok) { v.push(omite("4", "Mismas filas que sin filtrar, y más rápido", `La consulta de toda la empresa no respondió (HTTP ${empresa.status})`)); return v; }
    const clave = (r) => `${r.tabla}#${r.registro_id}#${r.tipo_evento}`;
    const del = new Set(conAlcance.rows.map(clave));
    const todas = new Set(empresa.rows.map(clave));
    const faltan = [...del].filter((k) => !todas.has(k)).length;
    const puestos = new Set(conAlcance.rows.map((r) => r.puesto));
    // De la consulta de toda la empresa, las filas de los puestos del alcance deben ser exactamente las del alcance.
    const mismas = empresa.rows.filter((r) => puestos.has(r.puesto)).map(clave).sort();
    const iguales = mismas.length === conAlcance.rows.length && mismas.join("|") === [...conAlcance.rows.map(clave)].sort().join("|");
    v.push(faltan === 0 && iguales ? ok("4", "Mismas filas que sin filtrar", `${conAlcance.rows.length} fila(s) del alcance idénticas a las de toda la empresa (${empresa.rows.length} filas)`) : falla("4", "Mismas filas que sin filtrar", `con alcance ${conAlcance.rows.length}, sin alcance ${mismas.length} de ese puesto; ${faltan} de las del alcance no están en la empresa`));
    v.push(conAlcance.ms <= empresa.ms ? ok("4", "Con filtro es más rápido que toda la empresa", `${conAlcance.ms} ms con alcance frente a ${empresa.ms} ms sin él`) : aviso("4", "Con filtro es más rápido que toda la empresa", `${conAlcance.ms} ms con alcance frente a ${empresa.ms} ms sin él (revisa la caché del servidor o el volumen de datos)`));
    return v;
}

/** Informe en Markdown sin datos personales: solo números y enlaces `tabla#id`. */
export function construirInforme({ verificaciones, filas, tiempos, desde, hasta, alcance, generado }) {
    const cuenta = (r) => verificaciones.filter((v) => v.resultado === r).length;
    const t = resumirPorTipo(filas);
    const celda = (s) => String(s).replace(/\|/g, "\\|");
    return [
        `## Prueba del #253: bitácora del puesto`,
        ``,
        `- Generado: ${generado} · Periodo: ${desde} a ${hasta} (hasta excluido) · Alcance: \`${alcance}\` · Servidor local, datos de la base de pruebas`,
        `- Resultado: **${cuenta("PASA")} pasan**, **${cuenta("FALLA")} fallan**, ${cuenta("AVISO")} avisos, ${cuenta("OMITIDO")} omitidas`,
        `- No se incluyen nombres, cédulas, firmas, equipos ni coordenadas: solo conteos.`,
        ``,
        `### Comprobaciones`,
        ``,
        `| Bloque | Comprobación | Resultado | Detalle |`,
        `|---|---|---|---|`,
        ...verificaciones.map((v) => `| ${v.bloque} | ${celda(v.comprobacion)} | ${{ PASA: "✅ pasa", FALLA: "❌ falla", AVISO: "⚠️ aviso", OMITIDO: "⏭️ omitida" }[v.resultado]} | ${celda(v.detalle)} |`),
        ``,
        `### Filas por tipo de evento`,
        ``,
        `| Tipo | Filas | Con quién registró | Con cédula | Con turno | Con evidencia | Editadas |`,
        `|---|---|---|---|---|---|---|`,
        ...t.map((x) => `| ${celda(x.tipo)} | ${x.total} | ${pct(x.conAutor, x.total)} | ${pct(x.conCedulaAutor, x.total)} | ${pct(x.conTurno, x.total)} | ${pct(x.conEvidencia, x.total)} | ${x.modificados} |`),
        ``,
        `### Tiempos`,
        ``,
        ...tiempos.map((x) => `- ${x.nombre}: ${x.ms} ms${x.filas != null ? `, ${x.filas} fila(s)` : ""}`),
        ``,
    ].join("\n");
}

/** Ejecuta la prueba. `leer(modulo, {from,to,scope})` → `{ ok, status, rows, ms }`; `leerEvidencia(tabla, id)` → filas de evidencia o `null`. */
export async function ejecutar({ leer, leerEvidencia, desde, hasta, alcance, hoy, conEmpresa = false }) {
    const bit = await leer("bitacora_puesto", { from: desde, to: hasta, scope: alcance });
    if (!bit.ok) throw new Error(`La bitácora respondió HTTP ${bit.status}`);
    const tiempos = [{ nombre: `bitacora_puesto con alcance ${alcance}`, ms: bit.ms, filas: bit.rows.length }];
    const origen = {};
    for (const modulo of ["incidentes", "checklist_supervision", "control_asistencia", "cumplimiento_actividades"]) {
        const r = await leer(modulo, { from: desde, to: hasta, scope: alcance });
        origen[modulo] = r.ok ? r.rows : null;
        tiempos.push({ nombre: `${modulo} (reporte de origen)`, ms: r.ms, filas: r.ok ? r.rows.length : null });
    }
    // Evidencia: hasta tres filas con firma, de tablas distintas, contra el endpoint de evidencia.
    const muestrasEvidencia = [];
    const vistas = new Set();
    for (const r of bit.rows.filter((x) => lleno(x.firma))) {
        if (vistas.has(r.tabla) || muestrasEvidencia.length >= 3) continue;
        vistas.add(r.tabla);
        const ev = await leerEvidencia(r.tabla, r.registro_id).catch(() => null);
        const ultima = ev?.[0];
        muestrasEvidencia.push({ enlace: `${r.tabla}#${r.registro_id}`, coincide: !!ultima && ultima.firma === r.firma && (ultima.dispositivo ?? null) === (r.dispositivo ?? null), valida: ultima?.valida });
    }
    const verificaciones = verificarBitacora({ filas: bit.rows, origen, desde, hasta, hoy, muestrasEvidencia });
    let empresa = null;
    if (conEmpresa) {
        empresa = await leer("bitacora_puesto", { from: desde, to: hasta, scope: null });
        tiempos.push({ nombre: "bitacora_puesto SIN alcance (toda la empresa)", ms: empresa.ms, filas: empresa.ok ? empresa.rows.length : null });
    }
    verificaciones.push(...verificarRendimiento({ conAlcance: bit, empresa }));
    return { verificaciones, filas: bit.rows, tiempos };
}

/** ¿La URL es de esta máquina o de pruebas? Con `SERVER_URL` local, la API dinámica es la local (la de la base de pruebas). */
export const esLocal = (u) => { try { const h = new URL(u).hostname; return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1" || h.endsWith(".localhost") || h.endsWith(".test"); } catch { return false; } };
const hoyCR = (ahora = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Costa_Rica", year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);

/** `deps`: `{ leer, leerEvidencia }` (ver `probarBitacora253.ts`). Devuelve el código de salida. */
export async function main(argv, deps) {
    const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
    const alcance = arg("--alcance"), desde = arg("--desde"), hasta = arg("--hasta");
    if (!alcance || !/^[a-z]+:\d+$/.test(alcance) || !/^\d{4}-\d{2}-\d{2}$/.test(desde ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(hasta ?? "")) { console.error("Uso: npx tsx --env-file=.env scripts/probarBitacora253.ts --alcance puesto:ID --desde AAAA-MM-DD --hasta AAAA-MM-DD [--empresa] [--salida carpeta]"); return 2; }
    if (!deps?.leer || !deps?.leerEvidencia) { console.error("Este archivo se ejecuta con scripts/probarBitacora253.ts."); return 2; }
    console.log(`Probando la bitácora (${alcance}, ${desde} a ${hasta})…`);
    let r;
    try { r = await ejecutar({ leer: deps.leer, leerEvidencia: deps.leerEvidencia, desde, hasta, alcance, hoy: hoyCR(), conEmpresa: argv.includes("--empresa") }); }
    catch (e) { console.error(`No se pudo probar: ${e instanceof Error ? e.message : e}`); return 2; }
    const informe = construirInforme({ ...r, desde, hasta, alcance, generado: new Date().toISOString().slice(0, 16).replace("T", " ") });
    const carpeta = path.resolve(arg("--salida") ?? path.join("docs", "pruebas"));
    fs.mkdirSync(carpeta, { recursive: true });
    const base = path.join(carpeta, `evidencia-253-${desde}`);
    fs.writeFileSync(`${base}.md`, informe, "utf8");
    fs.writeFileSync(`${base}.json`, JSON.stringify({ desde, hasta, alcance, verificaciones: r.verificaciones, porTipo: resumirPorTipo(r.filas), tiempos: r.tiempos }, null, 2), "utf8");
    console.log(informe);
    console.log(`\nEvidencia escrita en ${base}.md y .json (sin datos personales; revísala antes de publicarla).`);
    return r.verificaciones.some((v) => v.resultado === "FALLA") ? 1 : 0;
}

