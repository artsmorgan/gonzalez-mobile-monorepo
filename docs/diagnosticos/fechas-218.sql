-- Diagnóstico de #218: registros guardados con la hora 6 horas ADELANTADA (SOLO LECTURA: solo SELECT; no cambia nada).
--
-- Causa: cuando la app mandaba `hora_accion` (acciones hechas sin conexión y sincronizadas después), el servidor guardaba la hora en UTC como si fuera hora de
-- Costa Rica. Sin `hora_accion` guardaba bien (hora de Costa Rica). El arreglo del código ya existe; esto sirve para saber qué registros quedaron mal.
--
-- Cómo se detecta: cada alta deja una fila en `c_evidencia_registro` con `capturado_en` = la hora REAL de la acción (hora de Costa Rica). Un registro bien
-- guardado tiene `created_at` casi igual a `capturado_en`; uno afectado tiene `created_at` ≈ `capturado_en` + 6 horas. Por eso se mira la diferencia en
-- minutos y se marca como SOSPECHOSO la que cae entre 300 y 420 (5 a 7 horas; la firma de captura y `hora_accion` pueden diferir unos minutos).
--
-- Cómo usarlo: ejecútalo primero en el servidor de PRUEBAS, una consulta a la vez, en un cliente de base de datos (Railway → base → Query, DBeaver, etc.).
-- Las tablas son `c_solicitud_permiso` (solicitudes de permiso) y `e_mutuos_acuerdos` (mutuos acuerdos); ambas pasan por `horaDePared` en el arreglo.
-- Los registros anteriores a la evidencia (#151) no tienen con qué compararse: la consulta 3 dice cuántos son.
--
-- Umbrales: se pueden cambiar en cada consulta (300 y 420). Después de revisar los resultados se decide la corrección (otro paso, con respaldo previo).

-- ============================================================================================================================
-- 1) RESUMEN por tabla: cuántos registros con evidencia, cuántos normales, cuántos sospechosos (≈ +6 h) y cuántos «otros».
-- ============================================================================================================================
SELECT
    'c_solicitud_permiso' AS tabla,
    COUNT(*) AS con_evidencia,
    SUM(ABS(TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at)) <= 180) AS normales,
    SUM(TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420) AS sospechosos_6h,
    SUM(NOT (ABS(TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at)) <= 180) AND NOT (TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420)) AS otros
FROM c_solicitud_permiso r
JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
UNION ALL
SELECT
    'e_mutuos_acuerdos',
    COUNT(*),
    SUM(ABS(TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at)) <= 180),
    SUM(TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420),
    SUM(NOT (ABS(TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at)) <= 180) AND NOT (TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420))
FROM e_mutuos_acuerdos r
JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE';

-- ============================================================================================================================
-- 2) DETALLE de los sospechosos: una fila por registro, del más reciente al más antiguo. `diferencia_min` ≈ 360 es el caso típico.
--    `ubicacion_origen` y `dispositivo_id` ayudan a ver si todos vienen de acciones sincronizadas después.
-- ============================================================================================================================
SELECT 'c_solicitud_permiso' AS tabla, r.id AS registro_id, r.created_by, r.created_at AS guardado_como, e.capturado_en AS hora_real,
       TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) AS diferencia_min, e.ubicacion_origen, e.dispositivo_id
FROM c_solicitud_permiso r
JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420
UNION ALL
SELECT 'e_mutuos_acuerdos', r.id, r.created_by, r.created_at, e.capturado_en,
       TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at), e.ubicacion_origen, e.dispositivo_id
FROM e_mutuos_acuerdos r
JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420
ORDER BY guardado_como DESC;

-- ============================================================================================================================
-- 3) SIN EVIDENCIA: registros que no se pueden comparar (anteriores a la evidencia, o creados sin ella). Por mes, para ver desde cuándo hay datos.
--    Estos NO se pueden diagnosticar con este método; si hubo sincronizaciones sin conexión en esos meses, habría que revisarlos a mano.
-- ============================================================================================================================
SELECT 'c_solicitud_permiso' AS tabla, DATE_FORMAT(r.created_at, '%Y-%m') AS mes, COUNT(*) AS sin_evidencia
FROM c_solicitud_permiso r
LEFT JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE e.id IS NULL
GROUP BY mes
UNION ALL
SELECT 'e_mutuos_acuerdos', DATE_FORMAT(r.created_at, '%Y-%m'), COUNT(*)
FROM e_mutuos_acuerdos r
LEFT JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE e.id IS NULL
GROUP BY 2
ORDER BY tabla, mes;

-- ============================================================================================================================
-- 4) DISTRIBUCIÓN de la diferencia en horas (con evidencia): debe verse un grupo grande en 0 (bien guardados) y, si hay afectados, otro en 5 o 6.
--    Si aparece un grupo en otra cantidad de horas, el método no aplica a esos registros: no corregirlos sin revisarlos.
-- ============================================================================================================================
SELECT 'c_solicitud_permiso' AS tabla, FLOOR(TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) / 60) AS horas_de_diferencia, COUNT(*) AS registros
FROM c_solicitud_permiso r
JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
GROUP BY horas_de_diferencia
UNION ALL
SELECT 'e_mutuos_acuerdos', FLOOR(TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) / 60), COUNT(*)
FROM e_mutuos_acuerdos r
JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE'
GROUP BY 2
ORDER BY tabla, horas_de_diferencia;

-- ============================================================================================================================
-- 5) HISTORIAL que arrastra la misma hora: filas de `c_cambios_apps_modules` de los registros sospechosos (alta y, en permisos y mutuos, aprobación o
--    rechazo). Si el registro se corrige, estas filas también tendrían que corregirse. Cuenta por tabla.
-- ============================================================================================================================
SELECT c.nombre_tabla, COUNT(*) AS filas_de_historial
FROM c_cambios_apps_modules c
WHERE (c.nombre_tabla = 'c_solicitud_permiso' AND c.registro_id IN (
          SELECT r.id FROM c_solicitud_permiso r
          JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
          WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420))
   OR (c.nombre_tabla = 'e_mutuos_acuerdos' AND c.registro_id IN (
          SELECT r.id FROM e_mutuos_acuerdos r
          JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE'
          WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420))
GROUP BY c.nombre_tabla;

-- ============================================================================================================================
-- 6) ATRASADOS (≈ -6 h): registros guardados 6 horas ATRASADOS. Pasa si el servidor desplegado tenía la primera versión del arreglo de #218 (que convertía TODA
--    `hora_accion` como si fuera un instante real) cuando la app mandaba la hora de pared: la hora salía 6 horas antes. Si esta consulta devuelve filas, esos
--    registros se corrigen SUMANDO 6 horas (no restando). Revisa las fechas de despliegue antes de tocar nada.
-- ============================================================================================================================
SELECT 'c_solicitud_permiso' AS tabla, r.id AS registro_id, r.created_at AS guardado_como, e.capturado_en AS hora_real, TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) AS diferencia_min
FROM c_solicitud_permiso r
JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN -420 AND -300
UNION ALL
SELECT 'e_mutuos_acuerdos', r.id, r.created_at, e.capturado_en, TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at)
FROM e_mutuos_acuerdos r
JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN -420 AND -300
ORDER BY guardado_como DESC;
