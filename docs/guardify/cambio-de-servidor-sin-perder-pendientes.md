# Cambio de servidor sin perder lo pendiente (#214)

La app usa el servidor que le entrega Guardify en la política del equipo (validado contra la lista fija de dominios del build). Cuando esa URL **cambia**, los datos locales (cachés y colas sin conexión) son del servidor anterior y no sirven con el nuevo.

## Qué pasaba antes

Al detectar el cambio la app cerraba la sesión y **borraba todo lo local de inmediato**, incluidas las acciones hechas sin conexión que todavía no se habían sincronizado. Esas acciones se perdían.

## Qué pasa ahora

Se aplica la **misma regla del borrado remoto** (`WIPE`):

1. Al detectar el cambio, la app cuenta las acciones pendientes en las colas `*_actions` (todas las del equipo, no solo las del usuario con sesión; el desregistro de notificaciones no cuenta).
2. **Sin pendientes:** cierra la sesión, borra los datos locales y pasa al servidor nuevo, como antes.
3. **Con pendientes:** **sigue trabajando con el servidor anterior** (la sesión no se cierra) y empuja la sincronización. Las colas se envían contra el servidor anterior, que es el dueño de esos datos.
4. Cada 15 segundos (aunque no haya conexión) vuelve a evaluar. Cuando la cola queda **vacía** cambia de servidor: cierra la sesión, borra lo local y la persona entra de nuevo contra el servidor nuevo.
5. **Tope de 72 horas:** si pasado ese plazo todavía queda algo (el equipo no vuelve a conectarse, o el servidor anterior ya no acepta las acciones), cambia de todos modos. Para entonces la coherencia con el servidor nuevo pesa más que lo pendiente.

El momento en que empezó la espera se guarda en `guardify.server_switch_pending` (almacén de Guardify, que el borrado conserva), así que **sobrevive a reinicios de la app** y el plazo de 72 horas no se reinicia. Si Guardify vuelve a la URL anterior mientras se espera, el cambio se cancela y se quita lo guardado.

## Lo que hay que saber

- **El servidor anterior tiene que seguir aceptando las acciones.** Si el equipo apunta a un servidor que ya se apagó, la espera dura las 72 horas completas. Conviene mantener el servidor anterior un tiempo después de cambiar la política.
- Mientras se espera, una persona que **entre** a la app lo hace contra el servidor anterior.
- Esto cambia el comportamiento de la app: **hace falta un APK nuevo**.
- Código: `apps/mobile/hooks/serverSwitchPending.ts` (la decisión, pura) y `applyServerUrlOnce` en `apps/mobile/hooks/guardifyClient.ts`. Pruebas: `apps/server/utils/cambioDeServidorPendiente.test.ts`.
