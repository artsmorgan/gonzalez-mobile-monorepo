import { NextRequest, NextResponse } from "next/server";

import { reportError } from "../../../utils/reportError";
import dotenv from "dotenv";
import { ZONA_HORARIA, aPared, desfaseMs } from "../../../utils/zonaHoraria";
dotenv.config();

/**
 * Hora del servidor para la app. Contrato (desfase de 6 horas):
 *  - `current_time`: la hora de PARED de la zona de la empresa como epoch (milisegundos cuyos campos UTC son el reloj de Costa Rica). Es la hora con la que trabaja la
 *    app y la que el servidor guarda tal cual: el mismo valor en la app y en el servidor. NO depende de la zona del servidor (`TZ`): antes salía de `toZonedTime` y con otra
 *    zona devolvía el instante real. Las versiones anteriores de la app solo leen este campo y no cambian.
 *  - `epoch`: el instante REAL (UTC) en milisegundos, para quien necesite el instante exacto.
 *  - `zona` y `desfase_ms`: la zona de la empresa y cuánto se adelanta o atrasa la hora de pared del instante real (Costa Rica: -21 600 000).
 */
export async function GET(req: NextRequest) {
    try {
        const ahora = new Date();
        return NextResponse.json(
            { status: true, current_time: aPared(ahora).getTime(), epoch: ahora.getTime(), zona: ZONA_HORARIA, desfase_ms: desfaseMs(ahora) },
            { status: 200 },
        );
    } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : "Error desconocido";
        await reportError(req, "api/server-time", "GET", 500, errorMessage);
        return NextResponse.json({ status: false, message: errorMessage }, { status: 500 });
    }
}
