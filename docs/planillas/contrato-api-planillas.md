# Contrato de la API de Planillas que usa MonitoreApp (#242)

Base del adaptador de Guardify (F5 del desacople). Se armó leyendo el código del servidor y se contrastó con la documentación oficial de la API («Integra CorpGlez – API de Marcaje»): `https://planilla.corporaciongonzalez.net:10443/testing/api-docs`. La documentación es del ambiente de **pruebas**; los ejemplos de respuesta reales hay que sacarlos de una llamada de prueba con credenciales de pruebas, que este documento no incluye.

## Reglas comunes

- **Base:** la documentación publica las rutas como `/api/v1/…` y el código llama `${PLANILLAS_URL}/marcas`, `${PLANILLAS_URL}/login`…, así que `PLANILLAS_URL` debe incluir ese prefijo. `apps/server/.env.example` trae `.../api` de ejemplo: confirmar el valor real de cada ambiente.
- **Autenticación:** todas menos `login`, `forgot-password`, `recover-password` y `recover-password/validate` llevan `Authorization: Bearer <token de Planillas de la persona>`. Hoy es el **token personal** que se guarda al iniciar sesión (`a_mobile_token_for_planillas`, cabecera `Planillas-Token` desde la app). F5 lo cambia por una credencial de sistema.
- **Envoltorio de la respuesta:** `{ "success": true, "data": … }`. Un error trae `{ "error": { "code", "message" } }` (p. ej. `INVALID_CREDENTIALS`, `BUSINESS_RULE`, `EMPLEADO_NOT_FOUND`).
- **Códigos que el código maneja:** `409` (regla de negocio: día libre, sin turno, tardía o salida anticipada por decidir) se devuelve a la persona con el `message` de Planillas tal cual (`utils/planillasConflict.ts`); `401` con `INVALID_CREDENTIALS` es contraseña incorrecta.
- **Horas:** las de pared de Costa Rica, sin zona (`HH:MM`, `YYYY-MM-DD`).

## Los 16 endpoints (11 de escritura y 5 de consulta)

### Escritura (11)

| # | Método y ruta | Quién la llama | Cuerpo que se envía | Qué se usa de la respuesta |
|---|---|---|---|---|
| 1 | `POST /marcas/entrada` | `attendance/[id]` (entrada) | `marca_id`, `hora_entrada` (`HH:MM`), `empleado_codigo` (cédula), `generar_tard` | `success`; `409` si la regla de negocio lo impide |
| 2 | `POST /marcas/salida` | `attendance/[id]` (salida) | `marca_id`, `hora_salida`, `empleado_codigo`; si es anticipada: `salida_anticipada: true`, `motivo`, `is_puesto_no_cubierto: false` | `success`; `409` por tiempo de gracia o decisión pendiente |
| 3 | `POST /marcas/revertir` | `attendance/[id]/revert-leaving` | `marca_id`, `tipo: "salida"`, `empleado_codigo` | `success` |
| 4 | `POST /cdg` | acción de Guardify «aprobar mutuo» (`aprobar-mutuo.ts`) | `tipo: "MUT"`, `empleado_reemplaza_id`, `fecha_reemplaza`, `empleado_ausente_id`, `fecha_ausente`, `coordinado_por_id` (fijo 3), `coordinador_id` | `success`, `data.id` (el cambio de guardia creado) |
| 5 | `POST /acciones/permisos` | acción de Guardify «aprobar permiso» (`aprobar-permiso.ts`) | `tipo` (`PCG` con goce o `PSG` sin goce), `empleado_id`, `fecha_inicio`, `fecha_fin`, `comentarios`, `reemplazo_id`, `coordinado_por_id` (fijo 3), `coordinador_id` | `success` |
| 6 | `POST /acciones/{id}/archivo` | `traslado-plaza/[id]/upload-file` | `archivo_base64`, `nombre`, `extension`, `tipo` (`image`, `video`, `audio` o `file`) | `success`; un solo archivo por acción, máximo 10 MB (`409` si ya tiene) |
| 7 | `POST /articulos-puesto/carga-masiva` | acción de Guardify de inventario (`guardifyActions/inventario.ts`) | `items[]`: `codigo_puesto`, `numero_articulo`, `cantidad`, `marca`, `serie`, `modelo`, `fecha_entrega` | resumen por ítem; no duplica ni actualiza |
| 8 | `PUT /empleados/{id}/ejecutivo-cuenta` | `nomenclatorsEmpleadoEjecutivo.ts` | `{ supervisor_id }` (id de `n_ejecutivo_cuenta`, o `null` para quitar) | `success` |
| 9 | `PUT /puestos/{id}/coordenadas` | `puestos/[id]/ubicacion` | `{ lat, lng }` como texto, o ambos `null` para borrar | `success` |
| 10 | `PUT /horarios/{id}/minutos-almuerzo` | `lunch-time/horario/[id]/minutos-almuerzo` | `{ minutos_almuerzo }` (entero ≥ 0) | `success` |
| 11 | `POST /recover-password` | `password/recover-password/[token]` | `correo_usuario`, `codigo` (6 dígitos), `password`, `repeat_password` | `success`; las sesiones abiertas quedan revocadas |

### Consulta (5)

| # | Método y ruta | Quién la llama | Parámetros | Qué se usa de la respuesta |
|---|---|---|---|---|
| 12 | `POST /login` | `auth/login` y `createTokenPlanillas.ts` | `username` (cédula), `password` | `data.token`, `data.expires_in`; `401 INVALID_CREDENTIALS`, `403 PASSWORD_EXPIRED` |
| 13 | `GET /marcas` | `attendance/[id]`, `attendance/user/[id]` (y `/next`), `getPermitTurnosFromPlanillasRange.ts` | `empleado_codigo`, `fecha` (`YYYY-MM-DD`); se llama **un día a la vez** | `data.marcas[].id` (luego se leen las marcas en la base) |
| 14 | `GET /empleados/{identificador}/foto` | `auth/login`, `entrega-puestos` | `identificador` = cédula o código | `data.imagen.base64`; devuelve una imagen de relleno si no hay foto |
| 15 | `POST /forgot-password` | `password/forgot-password` | `correo_usuario` | envía el correo con el código; `404 EMPLEADO_NOT_FOUND`, `429 TOO_MANY_REQUESTS` |
| 16 | `POST /recover-password/validate` | `password/check-recovery-password-token` | `correo_usuario`, `codigo` | `data.valido`, `data.expires_in` (segundos) |

## Lo que la API ofrece y MonitoreApp no usa (para el adaptador)

`POST /logout`, `POST /refresh` (renovar el token), `GET/PUT/DELETE /cdg`, `GET/PUT/DELETE /acciones/permisos`, `GET /acciones/{id}/archivo` (descarga), `GET /empleados`, `GET /empleados/me/carnets` y `/me/licencias`. `POST /refresh` sería la base de una sesión que no obligue a pedir la contraseña de Planillas cada hora (hoy el token vence a la hora, sin renovación).

## Puntos a decidir en el desacople

1. **`coordinado_por_id: 3`** va fijo en el permiso y en el cambio de guardia. Debe salir de la configuración de la empresa.
2. **Una llamada por día en `GET /marcas`:** la solicitud de permiso consulta el rango día por día. Un adaptador de Guardify debería ofrecer el rango en una sola consulta.
3. **Token personal vs. de sistema:** 10 de las 11 escrituras dependen del token de la persona. Mientras no haya usuario de servicio, una acción de Guardify falla con `planillas_session_required` si la persona no abrió MonitoreApp con su contraseña.
4. **Las marcas se leen en dos pasos:** Planillas da los ids y MonitoreApp lee la base de Planillas (`c_marca_dia`). Esa segunda lectura es la que F3 y F4 mueven a Guardify.
