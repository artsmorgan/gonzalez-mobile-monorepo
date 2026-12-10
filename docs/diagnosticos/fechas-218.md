# Diagnóstico de #218: fechas con 6 horas de adelanto

**Qué pasó.** Cuando la app mandaba `hora_accion` (acciones hechas sin conexión y sincronizadas después), el servidor guardaba la hora en UTC como si fuera hora de Costa Rica: el registro quedaba **6 horas adelantado**. Sin `hora_accion` guardaba bien. El arreglo del código ya existe (`utils/horaAccion.ts`); este diagnóstico dice qué registros quedaron mal **antes** de desplegarlo.

**Es de solo lectura.** [fechas-218.sql](fechas-218.sql) tiene solo `SELECT`: no cambia nada. La corrección de datos es un paso aparte, con respaldo previo, y solo después de revisar estos resultados.

## Cómo se detecta

Cada alta deja una fila en `c_evidencia_registro` con `capturado_en`: la hora **real** de la acción. Un registro bien guardado tiene `created_at` casi igual a `capturado_en`; uno afectado tiene `created_at` ≈ `capturado_en` **+ 6 horas**. La consulta marca como **sospechoso** una diferencia de 300 a 420 minutos (5 a 7 horas): la firma de captura y `hora_accion` pueden diferir unos minutos. Ejemplo del issue: guardado `17:30:51`, firma `11:56:46` → diferencia de 334 minutos → sospechoso.

Tablas que cubre: `c_solicitud_permiso` (solicitudes de permiso) y `e_mutuos_acuerdos` (mutuos acuerdos), más su historial en `c_cambios_apps_modules`.

## Cómo usarlo

1. Ejecútalo **primero en el servidor de pruebas**, una consulta a la vez, en un cliente de base de datos.
2. **Consulta 1 (resumen):** por tabla, cuántos registros con evidencia, cuántos normales y cuántos sospechosos.
3. **Consulta 4 (distribución):** debe verse un grupo grande en **0 horas** y, si hay afectados, otro en **5 o 6**. Si aparece un grupo en otra cantidad de horas, el método **no aplica** a esos registros: no corregirlos sin revisarlos.
4. **Consulta 2 (detalle):** la lista de registros sospechosos, para revisar algunos a mano contra lo que la persona hizo.
5. **Consulta 3 (sin evidencia):** los registros que no se pueden comparar, por mes. Si hubo sincronizaciones sin conexión en esos meses, habría que revisarlos de otra forma.
6. **Consulta 5 (historial):** cuántas filas de `c_cambios_apps_modules` arrastran la misma hora y tendrían que corregirse junto con el registro.

## Lo que este método no cubre

- **Registros sin evidencia** (anteriores a #151 o creados sin ella): no se pueden comparar.
- **Otras rutas del issue** que leen `hora_accion` (`activities/equipo/[id]`, `checklist-supervision/[id]`, `articulo-mantenimiento`): guardan la hora en columnas o JSON sin evidencia comparable. En el servidor ya quedaron corregidas hacia adelante; los datos viejos de esas rutas habría que revisarlos por separado si el cliente lo pide.
- **Las acciones aprobadas o rechazadas desde Guardify** (`aprobar-permiso`, `aprobar-mutuo`) escribieron su historial con la misma hora (`env.nowIso`); la consulta 5 cuenta ese historial para los registros sospechosos.

## Después del diagnóstico

1. **Desplegar primero el arreglo del código**, para que no se siga ensuciando.
2. Decidir con los resultados qué se corrige (probablemente: restar 6 horas a `created_at` de los sospechosos y a su historial).
3. Respaldo de las tablas, corrección en pruebas, verificación y recién entonces producción, **avisando antes**.

## La corrección

[fechas-218-correccion.sql](fechas-218-correccion.sql) hace el respaldo, muestra una vista previa y corrige en una transacción que termina en `ROLLBACK` hasta que confirmes los conteos. Solo toca registros con evidencia que estén entre 5 y 7 horas de diferencia; lo demás (aceptaciones de mutuos, historial posterior, registros sin evidencia) queda listado para revisar a mano.

## Corrección de la causa (2 de diciembre)

Al revisar la app y el servidor desplegado (`/api/server-time` devuelve la hora **de pared**, no el instante real) se vio que el diagnóstico original estaba incompleto: la app manda `hora_accion` en **hora de pared** cuando tiene la hora del servidor, y el **instante real** solo en el respaldo (equipo sin conexión desde el inicio, o `Date.now()`). Por eso el servidor ahora guarda la `hora_accion` **tal cual** y solo convierte la que llegue adelantada respecto de la hora de pared de ahora (un instante real mal etiquetado); y la app ya no usa el instante real como respaldo.

**Consecuencia para los datos:** si el servidor desplegado tenía la primera versión del arreglo (que convertía toda `hora_accion`), los registros guardados con hora de pared quedaron **6 horas atrasados**. La consulta 6 de [fechas-218.sql](fechas-218.sql) los lista; se corrigen sumando 6 horas, no restando.
