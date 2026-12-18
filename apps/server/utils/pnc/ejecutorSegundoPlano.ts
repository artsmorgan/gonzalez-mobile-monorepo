/**
 * Ejecuta una tarea larga en segundo plano, de una en una (revisión programada del PNC automático).
 *
 * Por qué: el proxy de Railway corta cada petición HTTP a los 5 minutos (el log lo muestra como 499 y el cron recibe 502). La revisión puede tardar más
 * que eso (la primera vez recorre turnos atrasados), así que la ruta ya no espera: arranca la tarea, responde 202 y el estado queda aquí para consultarlo.
 *
 * - Una sola ejecución a la vez: si llega otra llamada mientras corre, no arranca otra (la revisión es idempotente, pero dos a la vez duplicarían trabajo).
 * - Si una ejecución lleva más de `maxMs` (por defecto 30 minutos) se la da por colgada y se permite arrancar otra.
 * - Nunca lanza hacia afuera: un error de la tarea queda en el estado.
 *
 * Funciona en un servidor que sigue vivo después de responder (Railway, `next start`). En un entorno sin estado entre peticiones (serverless) no serviría.
 */
export type EstadoEjecucion<T> = {
    corriendo: boolean;
    iniciada_en: string | null;
    terminada_en: string | null;
    duracion_ms: number | null;
    resultado: T | null;
    error: string | null;
    /** Cuántas ejecuciones se han arrancado desde que inició el servidor. */
    ejecuciones: number;
};

export type ResultadoInicio = { iniciada: boolean; motivo?: "en_curso" };

export function crearEjecutorSegundoPlano<T>(opciones: { ahora?: () => number; maxMs?: number } = {}) {
    const ahora = opciones.ahora ?? (() => Date.now());
    const maxMs = opciones.maxMs ?? 30 * 60_000;
    let estado: EstadoEjecucion<T> = { corriendo: false, iniciada_en: null, terminada_en: null, duracion_ms: null, resultado: null, error: null, ejecuciones: 0 };
    let inicioMs = 0;
    let actual: Promise<void> | null = null;
    let generacion = 0;

    const iso = (ms: number) => new Date(ms).toISOString();

    function iniciar(tarea: () => Promise<T>): ResultadoInicio {
        if (estado.corriendo && ahora() - inicioMs < maxMs) return { iniciada: false, motivo: "en_curso" };
        const mia = ++generacion;
        inicioMs = ahora();
        estado = { ...estado, corriendo: true, iniciada_en: iso(inicioMs), terminada_en: null, duracion_ms: null, resultado: null, error: null, ejecuciones: estado.ejecuciones + 1 };
        actual = (async () => {
            let resultado: T | null = null;
            let error: string | null = null;
            try {
                resultado = await tarea();
            } catch (e) {
                error = e instanceof Error ? e.message : String(e);
            }
            // Si mientras tanto se arrancó otra (la anterior se dio por colgada), esta ya no escribe el estado.
            if (mia !== generacion) return;
            const fin = ahora();
            estado = { ...estado, corriendo: false, terminada_en: iso(fin), duracion_ms: fin - inicioMs, resultado, error };
        })();
        return { iniciada: true };
    }

    return {
        iniciar,
        estado: (): EstadoEjecucion<T> => ({ ...estado }),
        /** Promesa de la ejecución en curso (para quien quiera esperarla: pruebas o llamadas manuales con `?esperar=1`). */
        esperar: async (): Promise<EstadoEjecucion<T>> => {
            await actual;
            return { ...estado };
        },
    };
}
