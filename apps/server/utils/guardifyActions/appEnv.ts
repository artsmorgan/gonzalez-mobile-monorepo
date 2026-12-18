import type { NextRequest } from "next/server";
import axios from "axios";

import { callDynamicPrisma } from "../callDynamicPrisma";
import { markInternalRequest } from "../internalRequests";
import { prisma } from "../prismaClient";
import { dynamicIdempotencyStore } from "../idempotencyDynamicStore";
import type { IdempotencyStore } from "../idempotency";
import { reportError } from "../reportError";
import { sendNotificationByEmployee, sendNotificationByPlaza } from "../sendNotification";
import type { ActionEnv } from "./env";
import { makeActionEnv } from "./envFactory";
import { aPared } from "../zonaHoraria";
import { cabecerasDePeticion, conAuditoriaPlanillas } from "../auditoriaPlanillas";

/** Almacén de claves de idempotencia de las acciones: tabla `c_clave_idempotencia` de la API dinámica, por el mismo `call` de la acción. */
export const actionIdempotencyStore = (env: ActionEnv): IdempotencyStore => dynamicIdempotencyStore(env.call);

/** Plazo máximo de una llamada a Planillas: sin él, una Planillas colgada deja la acción esperando mientras Guardify reintenta. */
const PLANILLAS_TIMEOUT_MS = 30_000;

/** Entorno real de las acciones (ver `envFactory.ts`): la misma API dinámica, el mismo Prisma, las mismas notificaciones y la misma hora (Costa Rica) que usan las rutas de la app. */
export function buildActionEnv(req: NextRequest, route: string, method: string, opts: { verifyUser: boolean; /** Persona autenticada en la app (contenido de su token): con ella se arman las cabeceras `X-Audit-*`. */ payload?: unknown }): ActionEnv {
    return makeActionEnv(
        {
            callDynamicPrisma,
            markInternalRequest,
            reportError,
            sendNotificationByEmployee,
            sendNotificationByPlaza,
            prisma,
            planillasPost: async (path, body, token, cabecerasAuditoria) => (await conAuditoriaPlanillas(cabecerasAuditoria ?? {}, (extra) => axios.post(`${process.env.PLANILLAS_URL}${path}`, body, { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...extra }, timeout: PLANILLAS_TIMEOUT_MS }), (e) => reportError(req, route, method, 400, `Planillas rechazó las cabeceras X-Audit: ${e instanceof Error ? e.message : e}`))).data,
            cabecerasAuditoria: (tabla, accion) => cabecerasDePeticion(req, opts.payload, tabla, accion, (m) => console.warn(`[${route}] sin cabeceras X-Audit:`, m)),
            ahoraPared: () => aPared(new Date()),
        },
        req,
        route,
        method,
        opts,
    );
}
