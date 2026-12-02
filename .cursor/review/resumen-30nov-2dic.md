## Resumen de cambios del lunes 30 de noviembre al 2 de diciembre de 2026

Cubre los 7 commits del 1 y 2 de diciembre (`9ec113f` a `b69f1c0`, rama `servidor`): 333 archivos, +10 939 / −3 640 líneas. Las notas de versión están en lite 1.0.9 y prod 1.0.8 (sin subir versión). Nada se ha enviado a `production-branch` hasta el E2E (#202).

Las propuestas de cierre son mías; la decisión final es de quien revisa.

## Resumen rápido

| Issue | Estado | ¿Se puede cerrar? |
|---|---|---|
| #229 «cuando aplica» | Hecho | Sí, tras prueba en dispositivo |
| #242 contrato de la API de Planillas (F0) | Hecho | Sí |
| #240 formularios como actividad | Casi completo | Tras confirmar 2 asteriscos con el cliente |
| #230 a #234 PNC automático | Código hecho | Tras desplegar y configurar |
| #235, #237 supervisión | Código hecho | Tras cargar frecuencias y desplegar |
| #236 bitácora | Parcial | No (falta la muestra del libro físico) |
| #238 % de cumplimiento | Parcial | No (decisión de marcado manual) |
| #241 rondas | Servidor listo | No (contrato con Vigicontrol) |
| #218 fechas 6 h | Código hecho | No (datos y APK nueva pendientes) |
| #243 a #247 desacople | Cimientos | No (bloqueados por Guardify) |
| #239 vacaciones | Sin trabajar | No (bloqueado) |

## Por issue

### #240 · Formularios como actividad del puesto
**Qué se hizo**
- Catálogo de 23 tipos de formulario (el issue pedía 10; se amplió con las respuestas del cliente).
- Al guardar un formulario, la actividad se cumple sola, con el turno y la hora de la acción (`cumplirDesdeRuta`).
- `uso_llaves` equivale a `movimiento_llaves`.
- La actividad manual de un formulario se rechaza con 409.
- Contador «Realizada N veces en este turno», botón «Llenar formulario» y registro N.º.
- Reportes de Guardify: columnas de tipo y enlace.

**Decisiones**
- Se cumple por plaza y turno.
- Aplica a Supervisor.
- «Marcar ingreso/salida» queda fuera, porque las actividades solo se hacen con el ingreso ya marcado.
- «Registrar su uso» para llaves y vehículos detenidos según la imagen del cliente.

**Falta:** confirmar con el cliente los asteriscos de «Vehículos detenidos*» y «Uso de llaves*».
**Cierre:** casi completo.

### #229 · Frecuencia «cuando aplica»
**Qué se hizo:** corrección de la vigencia, selector de frecuencia deshabilitado con mensaje y corrección de la fecha al editar. Orden alfabético en el selector.
**Cierre:** se puede cerrar tras una prueba en dispositivo.

### #230 a #234 · PNC automático
**Qué se hizo**
- Base de PNC automático, reglas y `crearPncAutomatico`.
- Reglas de inventario, tardía sin relevo, salida anticipada sin relevo y puestos no cubiertos.
- Endpoints `/api/pnc-automatico/{revision,rondas,simulacion-supervision}` con llave `x-pnc-key`.
- Configuración en `n_mobile_variables` (18 variables).

**Falta (operación):** aplicar las migraciones del dynamic-api, correr `variables-pnc-y-asistencia.sql`, definir `PNC_REVISION_KEY` y programar el cron.
**Cierre:** el código está listo; cerrar cuando se despliegue y se configure.

### #235 y #237 · Supervisión según contrato
**Qué se hizo**
- Reportes `frecuencias_supervision` y `puestos_sin_frecuencia`.
- Carga de frecuencias por Guardify (`imports/frecuencias-supervision`).
- Simulación de «Supervisión fuera de frecuencia» (no crea ni avisa).

**Falta:** cargar `n_frecuencia_supervision` y desplegar.
**Cierre:** tras la carga y el despliegue.

### #236 · Bitácora digital
**Qué se hizo:** módulo `bitacoraPuesto` en los reportes de Guardify.
**Falta:** una muestra del libro físico para ajustar el formato.
**Decisión pendiente:** del cliente. **No cerrar.**

### #238 · % de cumplimiento de actividades
**Qué se hizo:** reportes `cumplimientoActividades` y `ejecuciones_sin_turno`.
**Falta:** definir cómo se cuenta el marcado manual.
**Decisión pendiente:** del cliente. **No cerrar.**

### #241 · PNC de rondas (Vigicontrol)
**Qué se hizo:** endpoint `POST /api/pnc-automatico/rondas`, con un PNC por ronda sin duplicados. MonitoreApp no calcula si la ronda se omitió; eso lo decide Vigicontrol.
**Falta:** acordar el contrato con Vigicontrol. **No cerrar.**

### #242 · Desacople F0
**Qué se hizo:** `docs/planillas/contrato-api-planillas.md` con los 16 endpoints, contrastado con la documentación oficial.
**Cierre:** se puede cerrar.

### #243 a #247 · Desacople de Planillas (F2 a F6)
**Qué se hizo:** rol base en un solo archivo, capa de lectura de personas y estructura (~180 lecturas migradas), freno a las lecturas directas (544 pendientes) y zona horaria en un solo lugar.
**Decisión:** F3 (login, estructura y asistencia) se inició y se retiró.
**Falta:** todo lo que depende de Guardify (login, turnos y marcas, credencial de sistema, base propia). **No cerrar.**

### #218 · Fechas 6 horas adelantadas
**Qué se hizo**
- El servidor es independiente de `TZ`.
- `/api/server-time` devuelve `epoch`, `zona` y `desfase_ms`.
- `horaDePared` convierte las horas que llegan adelantadas.
- La app usa la hora de pared como respaldo.
- Consultas de diagnóstico y de corrección con `ROLLBACK` por defecto.

- Diagnóstico corrido y datos corregidos en la base de **pruebas**: 1 permiso y 3 mutuos (4 registros) y 7 filas de historial, con respaldo (`bak_218_*`) y ensayo con `ROLLBACK` previo. Verificación posterior: 0 sospechosos. Script: `docs/diagnosticos/fechas-218-aplicar.sql`.

**Falta:** desplegar el servidor y generar una APK nueva, crear un permiso y un mutuo nuevos para confirmar que la hora coincide, y repetir la corrección en producción (con aviso previo y respaldo completo). Los 11 registros sin evidencia (julio a septiembre) quedan sin tocar hasta decidir con el cliente.
**Cierre:** tras el despliegue, la prueba con registros nuevos y la corrección en producción.

### #239 · Vacaciones
No se trabajó (bloqueado).

## Otros cambios
- Se retiró «Rutas y Giras».
- Las notas de versión se agregaron a lite 1.0.9 y prod 1.0.8.
- Guardify apagado funciona: la app lo tiene apagado por defecto y el servidor responde 503 sin llave.

## Pendiente de operación
Migraciones del dynamic-api, SQL de variables, `PNC_REVISION_KEY` y cron, despliegue del servidor y una APK nueva (hay un APK de 32 bits: `armeabi-v7a`).

## Problema abierto
Se reportó que al iniciar sesión la app vuelve a mostrar el login. No está relacionado con estos commits según la revisión, y falta el log de Railway para encontrar la llamada que falla.
