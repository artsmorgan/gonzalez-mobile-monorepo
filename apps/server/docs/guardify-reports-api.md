# API de reportes para Guardify

Guardify (consola web de permisos, roles y reportes) construye la pantalla de reportes y pide a MonitoreApp **solo los
datos**. MonitoreApp sigue siendo dueño de ellos: Guardify no los guarda, los consulta cuando alguien ejecuta un reporte.

Es una API **de solo lectura, de servidor a servidor**, aditiva: no toca ninguna ruta, tabla ni pantalla existente, y
queda **deshabilitada** (503) mientras no se defina la variable de entorno.

## Activarla

| Variable | Qué es |
|---|---|
| `GUARDIFY_REPORTS_API_KEY` | Llave compartida con Guardify (mínimo 24 caracteres, aleatoria). Se configura igual en Guardify (Apps → conexión de reportes). Sin ella la API responde 503. |

Guardify la manda en `Authorization: Bearer <llave>` (o en el encabezado `x-guardify-key`) y, además, `x-guardify-user`
con el correo de quien ejecuta (solo para los registros del servidor).

## Contrato

```
GET /api/guardify/reports/{modulo}
    ?from=YYYY-MM-DD        inicio inclusivo
    &to=YYYY-MM-DD          fin EXCLUSIVO (el día siguiente al último que se quiere ver)
    &page=1&pageSize=50     pageSize máximo 1000
    &sort=<columna>&dir=asc|desc
    &q=<texto>              busca en las columnas de búsqueda del reporte
    &f.<columna>[.<op>]=<valor>   filtros sobre cualquier columna de las filas (ver «Filtros (protocolo v2)»)
    &scope=nivel:id,nivel:id   alcance por estructura (ver abajo); sin el parámetro = toda la empresa
→ 200 { "rows": [ { "<columna>": texto | número | null, … } ], "total": 123 }

GET /api/guardify/reports/{modulo}/options?dimension=<columna>&from&to&scope&q&limit&<filtros>
→ 200 { "values": ["…", "…"] }     valores existentes para una lista de filtro
```

Errores (siempre JSON `{ error, message }`): `401 unauthorized`, `503 not_configured`, `404 report_not_found`,
`400 bad_request`, `400 unsupported_filter`, `403 scope_unsupported`, `500 internal`.

- Las fechas con hora son la hora «de pared» de la base, sin zona: `YYYY-MM-DDTHH:mm:ss`.
- El periodo máximo es de 400 días.
- Cada módulo trae como máximo 50 000 filas del periodo (el mismo tope que sus Excel); búsqueda, orden y paginación se
  aplican en memoria sobre ese conjunto.

### Filtros (protocolo v2)

La especificación es el contrato de Guardify (`docs/protocolo-reportes.md` en el repositorio de Guardify); esta app lo
implementa sobre las columnas que devuelve cada reporte, sin declarar nada por módulo. Cada filtro es sobre **una columna
de las filas** (`^[a-z][a-z0-9_]*$`): `f.<columna>` o `f.<columna>.<operador>`. Varios filtros se combinan con **Y**
(así se arma un rango: `ge` + `lt`).

| Parámetro | Significa | Ejemplo |
|---|---|---|
| `f.<col>=v` | igual a (igualdad exacta del texto o número) | `f.estado=Aprobado` |
| `f.<col>.in=v` (repetible) | uno de estos valores (máx. 100) | `f.estado.in=Aprobado&f.estado.in=Pendiente` |
| `f.<col>.ge=v` | mayor o igual | `f.creado.ge=2026-09-01T00:00:00` |
| `f.<col>.lt=v` | menor que (cota superior exclusiva) | `f.creado.lt=2026-10-01T00:00:00` |
| `f.<col>.le=v` | menor o igual (cota superior inclusiva) | `f.minutos.le=45` |
| `f.<col>.tge=HH:MM` | la **hora del día** es mayor o igual | `f.entrada_real.tge=06:00` |
| `f.<col>.tle=HH:MM` | la **hora del día** es menor o igual | `f.entrada_real.tle=14:00` |
| `f.<col>.contains=texto` | contiene (sin distinguir mayúsculas ni tildes) | `f.empleado.contains=ronald` |

- `ge`, `lt` y `le` comparan como número si el valor del filtro y el de la fila son numéricos, y como texto si no.
- Una fila con la columna vacía (`null`) no cumple ninguna comparación, rango, hora ni `contains`.
- `tge`/`tle` usan las posiciones 11 a 15 de `YYYY-MM-DDTHH:mm:ss` (inclusivos); sin ese formato la fila no cumple.
- Una columna que no existe en las filas (se comprueba con la primera fila; sin filas no se valida), una columna mal
  formada o un operador desconocido responden `400 { "error": "unsupported_filter" }`. Valores vacíos se ignoran y los de
  más de 200 caracteres se recortan.
- `sort` acepta cualquier columna de las filas (si no existe, `400 bad_request`); `q` busca en las columnas de búsqueda del módulo.
- `options?dimension=<col>` acepta cualquier columna de las filas (si no, `400 unsupported_filter`), aplica los filtros
  recibidos **excepto los de la propia columna**, y admite `q` (contiene, sin tildes) y `limit` (por defecto y tope 200).
- Los filtros se aplican en memoria después de la caché por (módulo, periodo, alcance).
- **Diagnóstico** (`?debug=1`, solo `cumplimiento_actividades` por ahora): la tabla responde `{ debug: {…} }` en vez de las filas, con el mismo acceso por llave y sin cambiar datos. Con `f.plaza_id=<id>` explica esa plaza: la variable de vigencia, los turnos del periodo (y por qué cada uno genera o no fila), qué actividades del puesto se esperan y por qué, y qué devuelve la lectura de ejecuciones marcadas (incluido el error si falla). Sirve para entender por qué una plaza no aparece o sus realizadas salen en 0.


### Alcance por estructura

`scope` es la **unión** de nodos de la estructura de González: `empresa`, `cliente`, `division`, `contrato`, `corpo`
(sucursal) y `puesto`, p. ej. `scope=contrato:12,puesto:340`. Una fila se ve si coincide con alguno.

- `scope=` (vacío) = la persona tiene restricción pero ningún nodo mapeado: no se ve **nada** (falla cerrado).
- Los módulos que no saben ubicar sus filas en la estructura responden `403 scope_unsupported` si llega un alcance;
  Guardify entonces exige permiso sobre toda la empresa para ese reporte.

## Reportes disponibles (v1)

| `modulo` | Tabla | Alcance | Columnas |
|---|---|---|---|
| `login_marca` | `c_login_marca_almuerzo` | sí (por puesto → sucursal → contrato → cliente/empresa/división) | id, fecha, cedula, empleado, puesto, entrada_teorica, entrada_real, salida_teorica, salida_real, inicio_almuerzo, fin_almuerzo |
| `tiempo_almuerzo` | `c_empleado_almuerzo` | sí (columnas de estructura de cada fila) | id, inicio, fin, empleado, cedula, minutos, empresa, cliente, division, contrato, sucursal, puesto, pausas, **pausas_detalle** (texto JSON `[{inicio, fin, motivo}]`, fechas de pared; `null` si el registro no trae la lista), manual |
| `ingresos_usuario` | `refresh_token` | no | id, creado, expira, empleado, cedula, id_sesion, dispositivos, revocado |

Lo que **no** se expone a propósito: el token de refresco (`ingresos_usuario`), la firma del empleado
(`tiempo_almuerzo`) y el dispositivo y las coordenadas (`login_marca`).

### `producto_no_conforme` (`c_producto_no_conforme`) — PNC automático, #230

Además de las columnas de siempre trae cuatro nuevas (los registros anteriores salen como `Manual`):

| Columna | Valores |
|---|---|
| `origen` | `Manual` o `Automático` |
| `regla` | `Inventario en mal estado`, `Inventario con faltante`, `Tardía sin relevo`, `Salida anticipada sin relevo`, `Puesto no cubierto`, `Supervisión fuera de frecuencia`, `Ronda omitida o incompleta` (vacío si es manual) |
| `estado` | `Abierto`, `En análisis` o `Cerrado` (los manuales de antes: `Cerrado` si tienen fecha de solución) |
| `registro_origen` | Texto legible del registro que lo causó, por ejemplo «Entrega de puesto #1234 · 25 nov 06:10» |

Son filtros y orden (`origen`, `regla`, `estado`) y `registro_origen` es de búsqueda. En un PNC automático, `creado_por` es «Sistema MonitoreApp». Si la migración
todavía no se aplicó, el reporte sigue funcionando y todo sale como manual.

**Cómo nace y se cierra.** `utils/pnc/crearPncAutomatico.ts` lo registra desde una regla de MonitoreApp: abierto, sin fecha de solución ni firma del responsable, con la
evidencia (`registro_tabla`, `registro_id`) y una clave única (regla + registro + día). No crea otro de la misma regla y el mismo registro mientras haya uno abierto, y avisa
por push a Administrativo y Supervisor de la sucursal. Queda `Cerrado` cuando se edita con la acción implementada, la fecha de solución y la firma del responsable.

**Reglas de inventario (#231).** `Inventario en mal estado` (algún artículo con estado distinto de «Bueno») e `Inventario con faltante` (cantidad real menor que la requerida por el
contrato) se evalúan donde se revisa el inventario del puesto: al registrar una **entrega de puesto**, al registrar o actualizar un **checklist de supervisión** y al marcar una
**actividad de inventario**. Es **un PNC por registro y por regla**, que lista los artículos en la descripción (hasta 30); `registro_origen` dice cuál fue, por ejemplo «Entrega de puesto #1234 · 25 nov 06:10».
Un artículo sin cantidad real contada, o sin cantidad requerida, no se acusa como faltante; uno en estado «No está» con 0 de 2 sale en las dos reglas. Volver a marcar o editar el mismo
registro no crea otro mientras el anterior siga abierto. El mantenimiento del artículo que ya se creaba no cambia, y un fallo de esta regla nunca hace fallar la entrega, el checklist ni el marcado.

**Tardía sin relevo (#232).** Al registrar una entrada **tardía** (la misma regla que ya genera `generar_tard`: después del inicio más `monitoring_post_minutes`) se busca relevo; si no lo hay se
registra un PNC `Tardía sin relevo` de la marca (`registro_origen`: «Marca de entrada #321 · 25 nov 06:25»). Hay **relevo** si se cumple cualquiera de estas condiciones:

1. la marca tiene reemplazo;
2. la marca anterior de la **misma plaza** tiene la salida digitada igual o posterior a la hora de llegada (con la tolerancia `relevo_tolerancia_minutos`, por defecto 0);
3. hay una entrega de puesto registrada, hasta la llegada, que recibe esa marca o entrega la anterior.

Una marca anterior **sin salida registrada no cuenta** como relevo (no hay evidencia de que el puesto estuviera cubierto). La entrada se marca igual y no espera el resultado: la regla nunca la retrasa
ni la hace fallar. Limitación: una entrega de puesto que se registre **después** de la llegada no se ve en ese momento; el PNC queda abierto y se cierra desde la app.

**Salida anticipada sin relevo (#233, abandono del puesto).** El relevo puede llegar minutos después de la salida, así que **no se evalúa al marcarla** sino en una **revisión programada**:
`POST /api/pnc-automatico/revision`, que un proceso programado (un cron) debe llamar **cada 5 a 10 minutos**. Revisa las salidas anticipadas de hoy y de los dos días anteriores y registra un PNC
`Salida anticipada sin relevo` (`registro_origen`: «Marca de salida #501 · 25 nov 12:00») cuando, pasada la ventana de espera (`relevo_espera_minutos`, por defecto **30**), no hubo relevo.
Hay **relevo** si, dentro de esa ventana: otra marca **del mismo puesto** (de su plaza o de otra) tiene la entrada digitada y sigue en el puesto (sin salida, o con salida igual o posterior a la de quien
se fue), o hay una entrega de puesto registrada de esa marca con quien recibe. Mientras la ventana no termina, la marca queda **pendiente**. Repetir la revisión no duplica: la clave única es la de la marca
(no la del día de la revisión), así que un PNC ya cerrado no se vuelve a crear.

**Puestos no cubiertos (#234).** La misma revisión programada mira los turnos de **hoy y de ayer sin entrada digitada** y registra un PNC `Puesto no cubierto` (un PNC por marca;
`registro_origen`: «Turno sin cubrir #501 · 25 nov 06:00») por dos vías, según `no_cubierto_fuente` (por defecto **`ambas`**):

- `planillas`: Planillas lo registró (`is_puesto_no_cubierto` de la marca o una fila de `m_puesto_no_cubierto` sin borrar). Cuenta **de inmediato**.
- `marca`: la falta de marca. Hay titular, no hay entrada, ya pasó el inicio más `no_cubierto_tolerancia_minutos` (por defecto **60**) y no hay reemplazo en la marca.

Nunca cuenta si alguien lo cubrió: una entrada digitada, un refuerzo (`m_refuerzo`) o un comodín (`is_cubierto_como_comodin`). Un día de excepción, un día libre o una plaza sin titular y sin
registro de Planillas no se acusan. Los dos valores por defecto son supuestos a confirmar con el cliente: se cambian en `n_mobile_variables` sin tocar el código.

La respuesta de la ruta es `{ status, salidaAnticipada: {…}, puestosNoCubiertos: { revisadas, creados, duplicados, cubiertos, pendientes, errores, detalle } }`.

**Supervisión fuera de frecuencia (#237).** Está **apagada por defecto** (`supervision_pnc_activo` en `n_mobile_variables`, valor «sí» para encenderla). Encendida, la misma revisión evalúa el **último periodo cerrado**
(la semana pasada y/o el mes pasado, según las frecuencias cargadas) y registra un PNC `Supervisión fuera de frecuencia` por **puesto** que quedó por debajo de lo esperado, más allá de su tolerancia
(`registro_origen`: «Supervisiones del 16 al 22 nov (1 de 2)»). `supervision_pnc_exceso = sí` también acusa pasarse de las esperadas. No crea otro PNC del puesto mientras haya uno abierto, y la clave única
es la del fin del periodo, así que repetir la revisión no duplica. Sin frecuencias cargadas no hace nada. La respuesta de la ruta suma `supervisionFueraFrecuencia: { activo, revisados, creados, duplicados, cumplidos, errores, detalle }`.

- **Llave:** la variable `PNC_REVISION_KEY` del servidor (24 caracteres o más); la ruta la pide como `Authorization: Bearer <llave>` o `x-pnc-key`. **Sin la variable la ruta responde 503** y no hace nada.
- **Respuesta: `202` enseguida, la revisión corre en segundo plano.** El proxy de Railway corta cada petición a los 5 minutos (el log lo muestra como 499 y el cron recibe 502) y la revisión puede tardar más, sobre todo la primera vez. Por eso el `POST` arranca la revisión y responde `202 { status: true, iniciada, en_curso, mensaje }` sin esperar. Una sola revisión a la vez: si ya hay una corriendo, responde `202` con `iniciada: false, en_curso: true` y no arranca otra (una corrida de más de 30 minutos se da por colgada). El cron debe aceptar `202` como éxito (`curl -fsS` lo hace).
- **Resultado:** `GET /api/pnc-automatico/revision` (misma llave) devuelve `{ status, corriendo, iniciada_en, terminada_en, duracion_ms, resultado, error, ejecuciones }`. `resultado` trae `{ status, salidaAnticipada: {…}, puestosNoCubiertos: {…}, supervisionFueraFrecuencia: {…} }` (`status: false` si hubo errores en cualquiera). El estado vive en la memoria del servidor: se pierde al reiniciar o desplegar. El log del servidor imprime `[pnc-automatico] revisión terminada en N s`.
- **Pruebas manuales:** `POST …/revision?esperar=1` espera el resultado y responde `200` con él (`409` si ya hay una corriendo). Solo sirve si la revisión termina antes de los 5 minutos del proxy.
- **Ejemplo de cron** (Railway u otro): `curl -fsS -X POST -H "x-pnc-key: $PNC_REVISION_KEY" https://<servidor>/api/pnc-automatico/revision` cada 10 minutos.
- **Hasta que se programe, estas reglas (salida anticipada, puesto no cubierto y supervisión fuera de frecuencia) no registran nada.** Las otras (inventario y tardía) no dependen de ella.

**Configuración** (`n_mobile_variables`): `pnc_auto_notificar` (sí por defecto) y `pnc_tipo_servicio_<regla>` (por ejemplo `pnc_tipo_servicio_inv_estado`), el «tipo de servicio no
conforme» que se escribe; por defecto, el nombre de la regla.

**Despliegue.** Aplicar primero la migración `20261130120001_pnc_automatico` de `dynamic-api` y después el servidor. Los valores por defecto de las columnas nuevas (`origen = manual`,
`estado = cerrado`) hacen que la creación manual de siempre funcione igual antes y después.

### `cumplimiento_supervisiones` (`c_checklist_supervision` + `n_frecuencia_supervision`) — #235

Una fila por **puesto y periodo** (semana de lunes a domingo, o mes calendario, según la frecuencia que le toca) con las supervisiones esperadas y las realizadas. Solo lectura; alcance por la estructura del puesto.
Columnas: `id`, `periodo` (`Semanal` o `Mensual`), `periodo_inicio`, `periodo_fin`, `frecuencia_origen` (`Puesto`, `Sucursal` o `Contrato`), `tolerancia`, **`esperadas`**, **`realizadas`**, **`cumplidas`**,
`faltantes`, `excedentes`, `estado` (`Cumplido`, `Incompleto` o `En curso`), `empresa`, `cliente`, `division`, `contrato`, `sucursal` y `puesto`.

El tablero calcula el % con `/aggregate`: `sum` de `cumplidas` entre `sum` de `esperadas`, agrupado por `division` o `contrato`. `cumplidas` son las realizadas sin pasarse de las esperadas. Un periodo que todavía
no termina sale como `En curso`: para el % hay que **filtrar `estado` distinto de `En curso`**. Un puesto sin frecuencia no aparece y, **sin frecuencias cargadas, el reporte sale vacío** (no se inventa ninguna meta).

**La frecuencia** vive en `n_frecuencia_supervision` (`dynamic-api`; migración `20261130130001_frecuencia_supervision`): una regla por contrato, sucursal o puesto (`nivel` + `referencia_id`), con `periodo`
(`semanal` o `mensual`), `cantidad`, `tolerancia` y `activo`. Para un puesto manda la más específica: puesto, luego sucursal, luego contrato. **`cantidad` es POR PUESTO y por periodo** (cada puesto del
contrato debe recibir esa cantidad). `tolerancia` es cuántas supervisiones pueden faltar sin considerarlo incumplimiento. Los puestos dados de baja no cuentan. Estos supuestos están por confirmar con el cliente:
la tabla se puede llenar o corregir sin tocar el código.

### `cumplimiento_actividades` (`c_marca_dia` + `e_actividades*`) — #238

Una fila por **plaza y día** (`fecha`) con las actividades **esperadas** según su frecuencia y las **realizadas**. Columnas: `plaza_id`, `turnos`, `esperadas`, `realizadas`, `cumplidas`, `faltantes`, `estado` (`Cumplido`, `Parcial`, `Sin ejecutar`, `En curso` el día de hoy), más la estructura (`empresa`… `puesto`). El % del tablero sale de `/aggregate`: `sum(cumplidas)` entre `sum(esperadas)` filtrando `estado` ≠ `En curso`.

- **Esperadas**: por cada turno (marca) de la plaza ese día, las actividades del puesto cuya frecuencia ocurre ese día y que aplican al tipo de turno (D/M/N). «Cuando aplica» no cuenta. Solo cuentan los turnos en los que el empleado **puede marcar Ingreso y Salida** (respuesta del cliente): no esperan nada los días **libres** (tipo `L` o marca sin datos), los de **día de excepción** ni los de **ausencia con motivo** (una entrada con **tardía**, motivo `TARD`, no es ausencia: el turno cuenta).
- **Realizadas**: ejecuciones marcadas en ese turno, a mano o al llenar un formulario (cuentan igual, respuesta del cliente). Al marcar, la app guarda `marca_id`, `marcada_por` y `marcada_at` en `e_actividades_puesto_plaza`.
- **Desde cuándo** (respuesta del cliente: a partir de la fecha de despliegue): no hay filas de días anteriores. El primer día que cuenta es la variable de entorno `CUMPLIMIENTO_ACTIVIDADES_DESDE` (`AAAA-MM-DD`) o, si no existe, el día de la primera ejecución guardada con turno. Mientras no haya ninguna ejecución con turno ni la variable, el reporte sale vacío. Para fijar la fecha exacta del despliegue, define la variable.
- Requiere la migración `20261201120001_actividad_marca` de dynamic-api **antes** de desplegar el servidor.

### PNC «Ronda omitida o incompleta» (Vigicontrol) — #241

Las rondas **no viven en MonitoreApp**: son de Vigicontrol (la app de rondas de Guardify). MonitoreApp solo registra el PNC cuando Vigicontrol le dice que una ronda no se cumplió; no calcula nada de la programación.

`POST /api/pnc-automatico/rondas` con la llave `x-pnc-key` (`PNC_REVISION_KEY`, la misma de la revisión programada; sin la variable responde 503). Hasta 500 rondas por envío:

```json
{ "rondas": [ { "ronda_id": 1234, "puesto_id": 40, "estado": "omitida", "programada_para": "2026-12-01T22:00:00", "nombre": "Ronda perimetral", "detalle": "Faltaron 2 de 6 puntos" } ] }
```

- `estado`: `omitida`, `incompleta` o `fuera_de_frecuencia`. `ronda_id` y `puesto_id` son obligatorios; `programada_para` es la hora de pared de Costa Rica.
- Crea **un PNC por ronda** (regla `RONDA_OMITIDA`, `origen = Automático`, registro `vigicontrol_ronda` + `ronda_id`). Un segundo envío de la misma ronda no duplica el PNC.
- Responde `{ status, recibidas, creados, duplicados, invalidos: [{ indice, motivo }], errores }`; una ronda inválida no impide las demás.
- Es una **propuesta de contrato**: se ajusta cuando Vigicontrol defina cómo entrega las rondas incumplidas. Mostrar las rondas en la bitácora del puesto (#236) también depende de eso: la línea de tiempo `bitacora_puesto` no las trae porque no se guardan en MonitoreApp.

### `frecuencias_supervision` y `puestos_sin_frecuencia` — #235 y #237

- **`frecuencias_supervision`**: una fila por regla de `n_frecuencia_supervision` (contrato, sucursal o puesto). Columnas: `nivel`, `referencia` («código - nombre»), `periodo`, `cantidad`, `tolerancia`, `activo`, `valida` (`No` si el nivel, el periodo o la cantidad están mal cargados: esa regla no se aplica), `puestos_alcanzados` (cuántos puestos activos cubre), `creado` y `modificado`. Es la configuración completa: no filtra por periodo y **no admite alcance** (con un alcance responde `scope_unsupported`).
- **`puestos_sin_frecuencia`**: los puestos **activos** a los que no les aplica ninguna regla; no salen en el tablero de cumplimiento de supervisiones ni se acusan en el PNC. Columnas: la estructura (`empresa` … `puesto`), `supervisiones_periodo` (checklists del periodo pedido, para detectar puestos supervisados sin regla) y `motivo` («No hay reglas cargadas» o «Ninguna regla le aplica»). Admite alcance.
- Las reglas se cargan con la carga masiva `frecuencias-supervision` (ver `guardify-actions-api.md`).

### `ejecuciones_sin_turno` — #238

Por actividad y puesto, cuántas ejecuciones **marcadas** en el periodo (por la hora en que se marcaron) traen el turno (`marca_id`) y cuántas no. El % de `cumplimiento_actividades` solo cuenta las que traen turno; este reporte dice cuánto del historial queda fuera. Columnas: `actividad`, `tipo_formulario`, `marcadas`, `con_turno`, `sin_turno`, `porcentaje_con_turno`, `ultima_marcada` y la estructura. Ordenado por `sin_turno`. Admite alcance.

### Simulación del PNC «Supervisión fuera de frecuencia» — #237

`POST /api/pnc-automatico/simulacion-supervision` con la llave `x-pnc-key` (`PNC_REVISION_KEY`; sin la variable responde 503). Cuerpo opcional: `{ "exceso": true | false, "hoy": "AAAA-MM-DD" }`.

Hace la misma revisión del último periodo cerrado que la regla real, **como si estuviera encendida y sin crear nada ni avisar a nadie**, para ver cuántos PNC se registrarían antes de poner `supervision_pnc_activo` en «sí». Responde `{ status, simulacion: true, activoEnConfiguracion, exceso, revisados, creados, duplicados, cumplidos, errores, detalle: [{ puestoId, puesto, motivo, resultado }] }`: `creados` son los PNC **nuevos** que se registrarían y `duplicados` los que ya están abiertos.

### `bitacora_puesto` (línea de tiempo del puesto) — #236

Una fila por **evento** de un puesto en el periodo, unida desde los módulos, en orden cronológico. Base del «Libro del puesto» de Guardify (vista por día y turno y PDF con el formato del libro físico).

Columnas: `fecha` (hora del evento), `tipo_evento`, `persona`, `resumen`, `tabla` y `registro_id` (el enlace al registro: nombre de la tabla del módulo y su id), más la estructura (`empresa` … `puesto`) y, desde #253:

- `registrado_por` y `registrado_por_cedula`: quién registró el evento (empleado). Es distinto de `persona`, que puede ser el visitante o el responsable del incidente. Vacíos cuando el módulo no guarda quién lo registró (movimientos de llaves y de llaveros). La columna `cedula` sigue siendo la de la **evidencia** (quien firmó).
- `turno` (`D`, `M` o `N`): el de la marca, o el de la entrega de puesto (el que entrega); en el resto, el turno planificado del puesto que contiene la hora del evento (incluye el turno de noche que empezó el día anterior). Vacío si ningún turno la contiene o si la contienen dos turnos distintos.
- `estado`: en incidentes, `Cerrado` (solucionado) o `Abierto`; en movimientos de llave, `Devuelta` o `No devuelta` (vacío si no se indicó). En el resto de eventos va vacío.
- `modificado` y `modificado_por`: la fecha y quién editó, cuando el registro se editó (`updated_by` con valor). Se muestra como nota: el `resumen` y la `fecha` del registro original no cambian. No aplica a visitantes, vehículos ni alimentación, porque ahí la fecha de actualización cambia al registrar la salida.
- **Evidencia** (`dispositivo`, `latitud`, `longitud`, `firma`, `cedula`): se busca con la `tabla` y el `registro_id` de cada fila. `GET /api/guardify/evidence?report=bitacora_puesto&tabla=<tabla>&registro_id=<id>` también funciona. Filtra por `tipo_evento` para armar la vista por módulo; para «por día y turno» usa `fecha` junto con los eventos «Turno planificado», «Ingreso» y «Salida».

| `tipo_evento` | Fuente |
|---|---|
| Turno planificado, Ingreso, Salida, Ausencia, Puesto no cubierto | `c_marca_dia` (los ingresos y salidas salen de la marca, no de `c_login_marca_almuerzo`, para no contar dos veces el mismo hecho) |
| Novedad | `c_puesto_notas` |
| Entrega de puesto | `e_registro_entrega_puesto` |
| Apertura de puesto, Cierre de puesto | `c_apertura_cierre_puesto` |
| Visitante / Visita de vehículo / Vehículo detenido | `e_registro_personas` / `e_registro_vehiculos` / `c_bitacora_vehiculo_detenido` |
| Movimiento de llave / Uso de llavero | `e_movimiento_llave` / `e_movimiento_llavero` (el puesto sale de la llave o del llavero) |
| Incidente | `c_incidente` |
| Tiempo de alimentación | `c_empleado_almuerzo` |
| Actividad cumplida | `e_actividades_puesto_plaza` marcadas; si la cumplió un formulario, el resumen trae el formulario y su número |
| Supervisión | `c_checklist_supervision` (por su `fecha`; `persona` es el supervisado y `registrado_por` quien supervisó) |
| Control de asistencia | `c_control_asistencia` (por su `fecha`; el resumen trae «presentes de total» y el supervisor, sin nombres ni firmas de los colaboradores) |
| Actividad no cumplida | Una fila por actividad esperada y no cumplida en un turno (ver abajo) |

- Solo el **resumen** de cada módulo: no se exponen firmas, adjuntos ni el contenido completo (se abren con el enlace).
- **Rondas** (Vigicontrol) no existe todavía. El **folio** y las **firmas de apertura y cierre** del libro físico dependen de la muestra del libro de González y no se calculan aquí.
- Una fuente que no se pueda leer sale vacía y no tumba el reporte. Hasta 20 000 eventos por fuente en el periodo.
- Con `scope` se leen solo los puestos del alcance (si son más de 2 000 se lee todo y se filtra después); sin `scope` se lee toda la empresa y puede toparse con el límite de 20 000 por fuente. Las actividades se ubican por la hora en que se marcaron (`marcada_at`), no por `updated_at`.
- **Actividad no cumplida** sigue la misma regla que `faltantes` del reporte `cumplimiento_actividades`: solo turnos que se trabajan (no libres, ni excepción, ni ausencia con motivo), actividades que ocurren ese día y aplican al turno, días **ya terminados** (el de hoy está en curso y no se acusa) y desde la fecha de vigencia (`CUMPLIMIENTO_ACTIVIDADES_DESDE` o la primera ejecución con turno). Cada fila trae el nombre de la actividad en el `resumen`, el `turno` donde faltó, `fecha` = la hora en que terminó el turno, y enlaza al turno (`tabla` = `c_marca_dia`, `registro_id` = id de la marca). Hay una fila por actividad y turno, así que el `id` de la fila no es `registro_id`.
- **«Llave devuelta»** (solo movimientos de llave, no de llavero): casilla opcional de la app, columna `e_movimiento_llave.llave_devuelta` (NULL = no se indicó, 1 = devuelta, 0 = no devuelta). En la bitácora sale en `estado` como `Devuelta` / `No devuelta` y al final del `resumen`; los movimientos anteriores o sin casilla quedan con `estado` vacío (no se inventa «no devuelta»). Requiere aplicar antes la migración `20261218120001_movimiento_llave_devuelta` de la API dinámica.

### `marcas_dia` (`c_marca_dia`, Planillas) — #228

Solo lectura. Una fila por **turno planificado** (no salen los días libres, los de excepción ni las plazas sin titular). El periodo filtra por la fecha del
turno. Alcance por la estructura del puesto. Las marcas se leen únicamente por `utils/proveedorDatos/marcas.ts` (cuando Planillas entregue su API se cambia
solo ese archivo).

Columnas: `id`, `fecha`, `turno` (Diurno, Mixto o Nocturno), `hora_inicio`, `hora_fin`, `empleado` («código - nombre» del titular), `cedula`, `estado`,
`entrada`, `salida`, `minutos_tardia`, `salida_anticipada` (Sí o No), `reemplazo` (código - nombre de quien cubre), `reemplazo_cedula` (su cédula; vacía si nadie cubrió), `motivo_ausencia`, **`esperado`**, **`asistio`**, **`a_tiempo`** (0 o 1),
`empresa`, `cliente`, `division`, `contrato`, `sucursal`, `puesto` y `plaza`.

`estado` es uno de: `Asistió`, `Asistió con tardía`, `Ausente justificado`, `Ausente`, `No cubierto`, `Pendiente`. El tablero suma `esperado`, `asistio` y
`a_tiempo` con `/aggregate` (`sum` agrupado por `division` o `contrato`, y por día sobre `fecha`).

| Regla | Valor por defecto | Se cambia en `n_mobile_variables` |
|---|---|---|
| Asistió | El turno tiene entrada digitada, con o sin tardía. Si lo cubrió un reemplazo que entró, cuenta | `asistencia_cuenta_tardia` (sí) |
| A tiempo | Entrada hasta el inicio más la tolerancia de tardía (la de hoy) | `monitoring_post_minutes` (0) |
| Esperado | Todo turno planificado, salvo ausencias justificadas | `asistencia_excluye_justificadas` (sí) |
| Ausencia justificada | Acción de personal vigente (no revertida) del titular que cubre el día, de tipo PCG, PSG, ICCSS, IINS, VCD, LM o LFT (`c_tipo_accion`), o una ausencia (AUS) registrada como justificada (`c_ausencia.tipo = JUS`) | `asistencia_acciones_justificadas` (lista de códigos separados por coma) |
| Turno aún sin pasar | `Pendiente`, con `esperado = 0`, hasta que pase el inicio más la tolerancia | — |
| Sin entrada | `Ausente` (`No cubierto` si Planillas marcó el puesto como no cubierto), con `esperado = 1` | — |

### `actividades` (`e_actividades` → `e_actividades_puesto`)

Una fila por actividad y puesto. Además de las columnas estándar trae: nombre_actividad, fecha_inicio, fecha_fin, frecuencia, horario,
**tipo_turno**, **horario_diurno**, **horario_mixto**, **horario_nocturno**, revision_equipo, descripcion, plazas y marcadas.

- `tipo_turno`: una actividad puede aplicar a varios turnos, así que puede traer varios valores («Diurno, Mixto»); un filtro por igualdad con
  `Diurno` ya no encuentra una actividad que aplica a Diurno y Mixto. Para filtrar por turno usa los tres campos de abajo.
- `tipo_formulario`, `formularios_cumplidos`, `ultimo_registro_tabla`, `ultimo_registro_id` y `ultimo_registro_fecha` (#240): si la actividad es de un formulario («Incidentes», «Entrega de puesto»…), el texto del formulario (vacío en una actividad normal). Las ejecuciones se cumplen al guardar ese formulario: `formularios_cumplidos` cuenta las que quedaron enlazadas a un registro y `ultimo_registro_*` es el más reciente (nombre de la tabla del registro y su id, para armar el enlace). Las marcadas a mano o antes de este cambio no traen registro y no cuentan. Nunca se expone quién la marcó.
- `horario_diurno`, `horario_mixto`, `horario_nocturno` (#206): `Sí` o `No` según el tipo de turno al que aplica la actividad (los mismos
  tres valores que las columnas «Horario diurno», «Horario mixto» y «Horario nocturno» del Excel). Una actividad sin tipos definidos aplica a los
  tres; una anterior a la tabla de tipos usa su único tipo. Son filtro y orden del módulo.

### `solicitudes_permiso` (`c_solicitud_permiso`)

Alcance por la estructura de la cabecera. Además de las columnas estándar (id, creado, creado_por, modificado,
modificado_por, empresa, cliente, division, contrato, sucursal, puesto) trae: empleado («código - nombre»), cedula,
codigo, ejecutivo_cuenta, tipo_salario, estado, fecha_inicio, fecha_fin, dias, turnos (conteo), motivo, observaciones,
**adjuntos** y tipo_turno.

- `adjuntos`: nombres de los archivos de `c_archivos_solicitud_permiso` (el nombre original o, si viene vacío, el
  guardado) separados por «; »; `null` si la solicitud no tiene archivos. Se carga en lote (`solicitud_id in […]`, una
  consulta por cada 1000 solicitudes del periodo, no una por fila). No es columna de búsqueda, filtro declarado ni orden por defecto.
- Las firmas (`firma_*`) no salen nunca.

## Formularios por registro

```
GET /api/guardify/reports/{modulo}/forms/ids?from&to&<filtros>&scope   → { ids, total }
GET /api/guardify/reports/{modulo}/forms?ids=1,2,3&firmas=1&scope       → { records }   (hasta 50)
GET /api/guardify/reports/{modulo}/forms/{id}/attachments/{attachmentId}?scope → el archivo (binario)
```

Cada registro: `{ id, variante, creado, estructura, valores, listas, firmas, firmasPresentes, evidencia?, adjuntos? }`
(Guardify lo dibuja con su propia definición del formulario). `adjuntos` es opcional:
`[{ id: string, nombre: string, tipo?: string | null, bytes?: number | null }]` (`tipo` = MIME, `null` si no se reconoce).

### Solicitudes de permiso (`solicitudes_permiso`)

`valores` (además de las claves de siempre, que se conservan por compatibilidad: `fecha`, `nombre_colaborador`,
`codigo_colaborador`, `permiso_con_goce`, `permiso_sin_goce`, `motivo`, `cantidad_dias`, `fechas_permiso`,
`observaciones`):

| Clave | Valor |
|---|---|
| `cedula_colaborador` | Cédula del empleado (`c_empleado.cedula`) o `null`. |
| `tipo_permiso` | `"Con goce de salario"` / `"Sin goce de salario"` según `tipo`; `null` si no se reconoce. |
| `fecha_creacion` | `created_at` como `YYYY-MM-DDTHH:mm:ss`. |
| `fecha_desde` / `fecha_hasta` | `fecha_inicio` / `fecha_fin` como `YYYY-MM-DD`. |
| `dias_permiso` | Días calendario entre desde y hasta, ambos inclusive (la misma regla que la columna `dias` de la lista); `null` si falta alguna fecha. |
| `cantidad_turnos` | Cuántos turnos tiene la solicitud (igual que `cantidad_dias`, que el papel llama «cantidad de días»). |

`listas.turnos`: una fila por turno del JSON `turnos`:
`{ fecha: "YYYY-MM-DD" | null, horario: "HH:mm – HH:mm" | null, tipo: "Diurno" | "Nocturno" | "Mixto" | texto | null, reemplazo: "código - nombre" | null }`.
Los reemplazos se buscan en lote en `c_empleado` (en la misma consulta que los empleados de las solicitudes).

`adjuntos`: uno por fila de `c_archivos_solicitud_permiso` de la solicitud: `id` (el id de la fila, como texto),
`nombre` (`original_name`, o `name` si viene vacío), `tipo` (MIME por la extensión: jpg/jpeg, png, webp, gif, pdf, mp3,
m4a, mp4; otro → `null`) y `bytes: null` (la tabla no guarda el tamaño).

### Descarga de un adjunto

`GET /api/guardify/reports/{modulo}/forms/{id}/attachments/{attachmentId}` con la misma llave.

- Solo para los reportes cuyo formulario sabe leer adjuntos (hoy `solicitudes_permiso`). Reporte sin adjuntos, registro
  inexistente o inactivo, o un adjunto que no es de ese registro → `404 { "error": "attachment_not_found" }`.
- `scope` (mismo formato que en los demás): si el registro cae fuera del alcance responde el mismo 404 (no se confirma
  que exista). Un reporte sin alcance responde `403 scope_unsupported` si llega `scope`.
- `200`: el binario, con `content-type` del archivo, `content-disposition: attachment; filename*=UTF-8''<nombre>` y
  `cache-control: no-store`. Más de 25 MB → `413 { "error": "attachment_too_large" }`.
- El archivo se lee del almacenamiento de la app igual que `api/permit-request/[id]/get-file/[file]`
  (`permit-request/<id>/<name>`), con `MOBILE_ACCESS_TOKEN` y sin sesión de usuario (la autorización es la llave).

## Rol base de las personas (para Guardify)

`GET /api/guardify/people/roles?cedulas=<c1>,<c2>,…` (hasta 200, misma llave que los reportes) → `{ people: [{ cedula, found, superAdmin, base, byDivision: [{ divisionId, division, role }] }] }`.

- `role` sale de la categoría de empleado de cada plaza, con el mismo mapeo que `/api/check-permissions` y el menú: `ADM` → `ADMINISTRATIVO`; `SUP`/`COO` → `SUPERVISOR`; el resto → `OPERATIVO`.
- `base` es el de mayor alcance entre sus divisiones (Guardify asigna un rol por app); `null` si no tiene plaza con categoría.
- `superAdmin`: figura en `n_employees_superadmin` y la persona está activa. Los empleados de baja (`estado = BA`) y las cédulas desconocidas se devuelven como `found: false`, `superAdmin: false`, `base: null`, aunque sigan en esa tabla.
- Guardify lo usa para **sugerir** el rol al dar acceso (MonitoreApp es la base; Guardify puede sobrescribirlo). No devuelve nombres ni otros datos personales.

## Agregar un reporte

1. `utils/guardifyReports/modules/<modulo>.ts`: reutiliza la función `queryXxxRows` del reporte (la misma de su Excel)
   y devuelve filas planas (`mappers.ts`). Declara las columnas de búsqueda y si soporta alcance (filtrar y ordenar funciona sobre cualquier columna de las filas).
2. Una línea en `utils/guardifyReports/registry.ts`.
3. La definición del reporte (columnas, filtros) en el manifiesto de MonitoreApp en Guardify, con `source: "api"`.
4. Pruebas en `guardifyReports.test.ts` (`npx tsx --test utils/guardifyReports/guardifyReports.test.ts`).

Los Excel de siempre (`/api/reportes`, con su formato oficial) no cambian.
