/**
 * Motor de frecuencias de actividades (#238): decide si una actividad con su frecuencia (JSON `{type: daily|weekly|...}`) ocurre en un día.
 * Sale de `createActivities.ts` sin cambiar su lógica, para usarlo también en el cálculo del cumplimiento. No escribe logs: se llama por cada
 * actividad y día de un periodo.
 */
const log = (..._args: unknown[]): void => {};

function validateJSON(jsonString: string) {
    try {
        const config = JSON.parse(jsonString);

        // Validaciones básicas
        if (!config.type) {
            throw new Error('Tipo de repetición requerido');
        }

        if (config.type === 'custom') {
            if (!config.unit) {
                throw new Error('Unidad requerida para tipo personalizado');
            }
            if (!config.interval || config.interval < 1) {
                throw new Error('Intervalo debe ser mayor a 0');
            }
        }

        if (config.endType === 'date' && !config.endDate) {
            throw new Error('Fecha de finalización requerida');
        }

        return { valid: true, config };
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Error desconocido";
        log(errorMessage);
        return { valid: false, error: errorMessage };
    }
}

export function validateDates(
    startDate: Date,
    currentDate: Date,
    jsonString: string,
    fechaFinActividad?: Date | null
) {

    const jsonValidation = validateJSON(jsonString);

    if (!jsonValidation.valid) {
        return false;
    }

    const isValid = isEventDate(startDate, currentDate, jsonValidation.config, fechaFinActividad);

    return isValid;
}


function isEventDate(start: Date, current: Date, config: any, fechaFinActividad?: Date | null) {

    // Si la fecha actual es anterior a la fecha de inicio, no es válida
    if (current < start) {
        log('Fecha actual es anterior a fecha de inicio');
        return false;
    }

    // Verificar si la fecha actual coincide con la configuración de repetición
    let result = false;
    switch (config.type) {
        case 'daily':
            result = isDailyMatch(start, current, config);
            break;

        case 'weekly':
            result = isWeeklyMatch(start, current, config);
            break;

        case 'monthly-weekday':
            result = isMonthlyWeekdayMatch(start, current, config);
            break;

        case 'monthly-last':
            result = isMonthlyWeekdayMatch(start, current, config);
            break;

        case 'yearly':
            result = isYearlyMatch(start, current, config);
            break;

        case 'weekdays':
            result = isWeekdaysMatch(start, current, config);
            break;

        case 'custom':
            result = isCustomMatch(start, current, config);
            break;

        case 'on-demand':
            // Nunca "toca" por fecha: getActivities la trata aparte (esCuandoAplica) y la deja siempre disponible.
            result = false;
            break;

        default:
            result = false;
    }

    // Verificar condiciones de finalización
    if (result) {
        const endConditionsValid = checkEndConditions(current, config, fechaFinActividad);
        if (!endConditionsValid) {
            log('Condiciones de finalización no cumplidas');
            result = false;
        }
    }

    // Log de depuración
    log(`Validación ${config.type}:`, {
        startDate: start.toDateString(),
        currentDate: current.toDateString(),
        config: config,
        result: result
    });

    return result;
}

function isDailyMatch(start: Date, current: Date, config: any) {
    const daysDiff = Math.floor((current.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    return daysDiff >= 0 && daysDiff % config.interval === 0;
}

function isWeeklyMatch(start: Date, current: Date, config: any) {
    const daysDiff = Math.floor((current.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    const targetWeekday = config.weekday !== undefined ? config.weekday : start.getDay();

    // Log de depuración detallado
    log('isWeeklyMatch debug:', {
        startDate: start.toDateString(),
        currentDate: current.toDateString(),
        startWeekday: start.getDay(),
        currentWeekday: current.getDay(),
        targetWeekday: targetWeekday,
        daysDiff: daysDiff,
        config: config
    });

    // Verificar que la fecha actual sea el día de la semana correcto
    if (current.getDay() !== targetWeekday) {
        log('Día de la semana no coincide:', current.getDay(), 'vs', targetWeekday);
        return false;
    }

    // Calcular cuántas semanas han pasado desde el inicio
    const weeksDiff = Math.floor(daysDiff / 7);
    const result = weeksDiff >= 0 && weeksDiff % config.interval === 0;

    log('Cálculo de semanas:', {
        weeksDiff: weeksDiff,
        interval: config.interval,
        result: result
    });

    return result;
}

function isMonthlyWeekdayMatch(start: Date, current: Date, config: any) {
    // Calcular la diferencia de meses
    const monthsDiff = (current.getFullYear() - start.getFullYear()) * 12 +
        (current.getMonth() - start.getMonth());

    if (monthsDiff < 0 || monthsDiff % config.interval !== 0) {
        return false;
    }

    // Usar el día de la semana y ordinal guardados en la configuración
    const targetWeekday = config.weekday !== undefined ? config.weekday : start.getDay();
    const weekOrdinal = config.weekOrdinal !== undefined ? config.weekOrdinal : 4;

    // Log de depuración
    log('isMonthlyWeekdayMatch debug:', {
        startDate: start.toDateString(),
        currentDate: current.toDateString(),
        targetWeekday: targetWeekday,
        weekOrdinal: weekOrdinal,
        monthsDiff: monthsDiff,
        config: config
    });

    let targetDate;
    if (weekOrdinal === 5) {
        // Último día de la semana del mes
        targetDate = getLastWeekdayOfMonth(current.getFullYear(), current.getMonth(), targetWeekday);
    } else {
        // N-ésimo día de la semana del mes
        targetDate = getNthWeekdayOfMonth(current.getFullYear(), current.getMonth(), targetWeekday, weekOrdinal);
    }

    log('Target date calculation:', {
        targetDate: targetDate,
        currentDay: current.getDate(),
        result: targetDate !== null && current.getDate() === targetDate
    });

    // Verificar que el día calculado existe y coincide
    return targetDate !== null && current.getDate() === targetDate;
}


function getLastWeekdayOfMonth(year: number, month: number, weekday: number) {
    const lastDay = new Date(year, month + 1, 0);
    const lastWeekday = lastDay.getDay();
    const daysToSubtract = (lastWeekday - weekday + 7) % 7;
    const targetDate = new Date(year, month + 1, 0 - daysToSubtract);
    return targetDate.getDate();
}

function getNthWeekdayOfMonth(year: number, month: number, weekday: number, n: number) {
    const firstDay = new Date(year, month, 1);
    const firstWeekday = firstDay.getDay();
    const daysToAdd = (weekday - firstWeekday + 7) % 7 + (n - 1) * 7;
    const targetDate = new Date(year, month, 1 + daysToAdd);

    // Verificar que el día esté en el mes correcto
    if (targetDate.getMonth() !== month) {
        return null;
    }

    return targetDate.getDate();
}


function isYearlyMatch(start: Date, current: Date, config: any) {
    const yearsDiff = current.getFullYear() - start.getFullYear();
    const targetMonth = config.month !== undefined ? config.month - 1 : start.getMonth(); // -1 porque getMonth() es 0-indexado
    const targetDay = config.day !== undefined ? config.day : start.getDate();

    // Log de depuración
    log('isYearlyMatch debug:', {
        startDate: start.toDateString(),
        currentDate: current.toDateString(),
        yearsDiff: yearsDiff,
        interval: config.interval,
        targetMonth: targetMonth,
        targetDay: targetDay,
        currentMonth: current.getMonth(),
        currentDay: current.getDate(),
        config: config
    });

    // Verificar que la fecha actual sea el día y mes correctos
    if (current.getMonth() !== targetMonth || current.getDate() !== targetDay) {
        log('Día o mes no coinciden');
        return false;
    }

    // Verificar que sea un año válido según el intervalo
    const result = yearsDiff >= 0 && yearsDiff % config.interval === 0;
    log('Verificación de años:', {
        yearsDiff: yearsDiff,
        interval: config.interval,
        result: result
    });

    return result;
}

function isWeekdaysMatch(start: Date, current: Date, config: any) {
    const daysDiff = Math.floor((current.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    if (daysDiff < 0) return false;

    // Verificar que la fecha actual sea un día laborable
    const dayOfWeek = current.getDay();
    if (dayOfWeek < 1 || dayOfWeek > 5) { // No es lunes a viernes
        return false;
    }

    // Contar solo días laborables desde el inicio hasta la fecha actual
    let weekdaysCount = 0;
    const tempDate = new Date(start);

    while (tempDate <= current) {
        const tempDayOfWeek = tempDate.getDay();
        if (tempDayOfWeek >= 1 && tempDayOfWeek <= 5) { // Lunes a viernes
            weekdaysCount++;
        }
        tempDate.setDate(tempDate.getDate() + 1);
    }

    // Verificar que sea un día laborable válido según el intervalo
    return weekdaysCount > 0 && (weekdaysCount - 1) % config.interval === 0;
}

function isCustomMatch(start: Date, current: Date, config: any) {
    switch (config.unit) {
        case 'day':
            return isDailyMatch(start, current, config);

        case 'week':
            return isCustomWeeklyMatch(start, current, config);

        case 'month':
            if (config.monthOption === 'day-of-month') {
                return isMonthlyDayMatch(start, current, config);
            } else {
                return isMonthlyWeekdayMatch(start, current, config);
            }

        case 'year':
            return isYearlyMatch(start, current, config);

        default:
            return false;
    }
}

function isCustomWeeklyMatch(start: Date, current: Date, config: any) {
    // Log de depuración
    log('isCustomWeeklyMatch debug:', {
        startDate: start.toDateString(),
        currentDate: current.toDateString(),
        config: config
    });

    // Si no hay días de la semana especificados, usar la lógica semanal normal
    if (!config.weekdays || config.weekdays.length === 0) {
        return isWeeklyMatch(start, current, config);
    }

    // Verificar que la fecha actual sea uno de los días de la semana especificados
    const currentWeekday = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][current.getDay()];
    if (!config.weekdays.includes(currentWeekday)) {
        log('Día de la semana no está en la lista:', currentWeekday, 'vs', config.weekdays);
        return false;
    }

    // Calcular cuántas semanas han pasado desde el inicio
    const daysDiff = Math.floor((current.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    const weeksDiff = Math.floor(daysDiff / 7);

    log('Cálculo de semanas personalizado:', {
        daysDiff: daysDiff,
        weeksDiff: weeksDiff,
        interval: config.interval,
        result: weeksDiff >= 0 && weeksDiff % config.interval === 0
    });

    return weeksDiff >= 0 && weeksDiff % config.interval === 0;
}

function isMonthlyDayMatch(start: Date, current: Date, config: any) {
    const monthsDiff = (current.getFullYear() - start.getFullYear()) * 12 +
        (current.getMonth() - start.getMonth());

    // Log de depuración
    log('isMonthlyDayMatch debug:', {
        startDate: start.toDateString(),
        currentDate: current.toDateString(),
        monthsDiff: monthsDiff,
        interval: config.interval,
        config: config
    });

    if (monthsDiff < 0 || monthsDiff % config.interval !== 0) {
        log('Meses no coinciden con el intervalo');
        return false;
    }

    // Usar el día guardado en la configuración si está disponible
    const targetDay = config.day !== undefined ? config.day : start.getDate();
    const result = current.getDate() === targetDay;

    log('Verificación de día:', {
        currentDay: current.getDate(),
        targetDay: targetDay,
        result: result
    });

    return result;
}


function checkEndConditions(currentDate: Date, config: any, fechaFinActividad?: Date | null) {
    const normalizeDate = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const parseFechaFin = (value: Date | null | undefined) => {
        if (!value) return null;
        if (value instanceof Date && !Number.isNaN(value.getTime())) return normalizeDate(value);
        return null;
    };

    const current = normalizeDate(currentDate);
    let endDate: Date | null = null;

    // Si la configuración indica que nunca termina, ignoramos cualquier límite de fecha,
    // incluyendo el campo fecha_fin de la actividad.
    if (config.endType === 'never') {
        return true;
    }

    // Límite proveniente de la configuración de frecuencia
    if (config.endType === 'date' && config.endDate) {
        endDate = createLocalDate(config.endDate.toString());
    }

    // Límite proveniente del campo fecha_fin de la actividad
    const endDateActividad = parseFechaFin(fechaFinActividad);
    if (endDateActividad) {
        endDate = endDate ? new Date(Math.min(endDate.getTime(), endDateActividad.getTime())) : endDateActividad;
    }

    if (endDate) {
        const result = current <= endDate;
        log('Verificación de fecha de finalización:', {
            currentDate: current.toDateString(),
            endDate: endDate.toDateString(),
            result: result
        });
        return result;
    }

    return true;
}


const YMD = /^(\d{4})-(\d{2})-(\d{2})/;

/** `YYYY-MM-DD` (o fecha ISO) → fecha a medianoche LOCAL, para que los días de la semana no dependan de la zona horaria del servidor. */
function aFechaLocal(valor: string | Date): Date | null {
    const texto = valor instanceof Date ? valor.toISOString() : String(valor);
    const m = YMD.exec(texto);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/**
 * ¿La actividad ocurre en ese día (`YYYY-MM-DD`)? `fecha_inicio` y `fecha_fin` se toman como día de calendario (las fechas `@db.Date` llegan a medianoche UTC).
 * Una frecuencia inválida o sin interpretar cuenta como «no ocurre».
 */
export function ocurreEnDia(p: { fechaInicio: string | Date; fechaFin?: string | Date | null; frecuencia: string; dia: string }): boolean {
    const inicio = aFechaLocal(p.fechaInicio);
    const actual = aFechaLocal(p.dia);
    const fin = p.fechaFin ? aFechaLocal(p.fechaFin) : null;
    if (!inicio || !actual) return false;
    try { return !!validateDates(inicio, actual, p.frecuencia, fin); } catch { return false; }
}

function createLocalDate(dateString: string) {
    // "YYYY-MM-DD" → fecha local sin problemas de zona horaria.
    const [year, month, day] = dateString.split('-').map(Number);
    return new Date(year, month - 1, day);
}
