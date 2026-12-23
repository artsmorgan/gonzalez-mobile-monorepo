/**
 * Zona horaria de la empresa y hora «de pared», en UN solo lugar (#247, F6; desfase de 6 horas).
 *
 * CONVENCIÓN DE LA BASE: el servidor guarda la hora de reloj de la zona de la empresa (hoy Costa Rica) DENTRO de campos UTC; la misma convención de Planillas. Una fecha guardada
 * como `2026-12-01T12:30:00Z` es «las 12:30 de Costa Rica», no las 12:30 UTC. Para pasar de un instante real a esa hora de pared se usa `aPared`, y para volver, `dePared`.
 *
 * Antes se hacía con `toZonedTime(fecha, zona).toISOString()`, que solo daba lo esperado si el servidor corría en UTC: con otra zona (`TZ`) devolvía el instante real y todo
 * se guardaba con 6 horas de adelanto. `aPared` y `dePared` usan `Intl` con la zona de la empresa, así que dan lo mismo en cualquier servidor, y cubren una zona con horario de
 * verano (Costa Rica es UTC-6 todo el año y no tiene).
 */
export const ZONA_HORARIA = "America/Costa_Rica";

type Partes = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const formateadores = new Map<string, Intl.DateTimeFormat>();
function formateador(zona: string): Intl.DateTimeFormat {
    let f = formateadores.get(zona);
    if (!f) {
        f = new Intl.DateTimeFormat("en-CA", { timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
        formateadores.set(zona, f);
    }
    return f;
}

function partesEnZona(instante: Date, zona: string): Partes {
    const p: Record<string, number> = {};
    for (const x of formateador(zona).formatToParts(instante)) if (x.type !== "literal") p[x.type] = Number(x.value);
    return { year: p.year!, month: p.month!, day: p.day!, hour: p.hour! % 24, minute: p.minute!, second: p.second! };
}

/** Milisegundos que la hora de pared se adelanta o atrasa del instante real en ese momento (Costa Rica: -21 600 000). */
export function desfaseMs(instante: Date, zona: string = ZONA_HORARIA): number {
    const p = partesEnZona(instante, zona);
    const ms = instante.getTime() - Math.floor(instante.getTime() / 1000) * 1000;
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, ms) - instante.getTime();
}

/**
 * Instante real → hora de pared de la zona de la empresa, como una fecha cuyos campos UTC son el reloj de esa zona (lo que se guarda en la base).
 * Con un instante inválido devuelve una fecha inválida, igual que `new Date(NaN)`.
 */
export function aPared(instante: Date, zona: string = ZONA_HORARIA): Date {
    if (!(instante instanceof Date) || Number.isNaN(instante.getTime())) return new Date(NaN);
    return new Date(instante.getTime() + desfaseMs(instante, zona));
}

/** Hora de pared de ahora (o de `ahora`), lista para guardar. */
export const ahoraPared = (ahora: Date = new Date(), zona: string = ZONA_HORARIA): Date => aPared(ahora, zona);

/** Lo inverso de `aPared`: una hora de pared guardada (campos UTC = reloj de la zona) → el instante real. */
export function dePared(pared: Date, zona: string = ZONA_HORARIA): Date {
    if (!(pared instanceof Date) || Number.isNaN(pared.getTime())) return new Date(NaN);
    // Se afina dos veces: cerca de un cambio de horario de verano el desfase del primer intento puede ser el del otro lado.
    let instante = new Date(pared.getTime() - desfaseMs(pared, zona));
    instante = new Date(pared.getTime() - desfaseMs(instante, zona));
    return instante;
}

/** `YYYY-MM-DD` de hoy en la zona de la empresa (o del instante dado). */
export function hoyEnZona(ahora: Date = new Date(), zona: string = ZONA_HORARIA): string {
    return aPared(ahora, zona).toISOString().slice(0, 10);
}

/**
 * Fecha y hora de pared (`2026-12-01` + `14:30:00`) como `Date`: sus campos UTC son esa hora de reloj, que es como se guardan y comparan las marcas. Una cadena
 * `AAAA-MM-DDTHH:mm:ss` SIN `Z` la lee JavaScript como hora LOCAL del servidor, así que con otra `TZ` daba otro instante; aquí siempre se lee como UTC.
 * Acepta la hora con o sin segundos, con fracción o con `Z`/desfase (se ignoran: ya es hora de pared).
 */
export function fechaHoraPared(fecha: string | Date | null | undefined, hora: string | Date | null | undefined): Date {
    // Un `Date` de la base (columna DATE o TIME) trae la fecha o la hora en sus campos UTC.
    const f = (fecha instanceof Date ? (Number.isNaN(fecha.getTime()) ? "" : fecha.toISOString().slice(0, 10)) : String(fecha ?? "").trim()).slice(0, 10);
    let h = (hora instanceof Date ? (Number.isNaN(hora.getTime()) ? "" : hora.toISOString().slice(11, 19)) : String(hora ?? "").trim()).replace(/\.\d+/, "").replace(/(Z|[+-]\d{2}:?\d{2})$/, "");
    if (/^\d{1,2}:\d{2}$/.test(h)) h = `${h}:00`;
    if (/^\d:/.test(h)) h = `0${h}`;
    return new Date(`${f}T${h}Z`);
}

/**
 * Fecha pedida como texto (`2026-12-01`, `2026-12-01 08:30:00`, `2026-12-01T08:30`) en un filtro de reporte. Las fechas de la base son hora de pared, así que un texto SIN
 * `Z` ni desfase se lee como UTC (JavaScript lo leería como hora LOCAL del servidor y con otra `TZ` el filtro quedaría corrido). Con `Z` o desfase se respeta.
 */
export function fechaDeTextoPared(texto: string): Date {
    const s = String(texto ?? "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s);
    const iso = s.includes("T") ? s : s.replace(" ", "T");
    return new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`);
}
