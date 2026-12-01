-- Corrección de #218: restar 6 horas a lo que quedó guardado con la hora ADELANTADA (CAMBIA DATOS).
--
-- NO la corras antes de: (1) desplegar el arreglo del código (si no, se sigue ensuciando), (2) revisar los resultados de fechas-218.sql (consultas 1, 3 y 4) y
-- (3) hacer un respaldo completo de la base. Primero en el servidor de PRUEBAS; para producción hay que avisar antes.
--
-- Qué corrige (solo registros CON evidencia, cuya diferencia con la hora real de la acción está entre 300 y 420 minutos, igual que la consulta 2):
--   · c_solicitud_permiso.created_at y e_mutuos_acuerdos.created_at: se restan 6 horas.
--   · Su alta en c_cambios_apps_modules (la fila cuyo created_at coincide con el alta, ±5 minutos): se restan 6 horas.
-- Qué NO corrige (se lista al final para revisarlo a mano):
--   · e_mutuos_acuerdos.ausente_acepta_at y reemplaza_acepta_at, y filas posteriores del historial (aprobación, rechazo): pudieron guardarse con `hora_accion`
--     o con la hora normal; la evidencia no permite distinguirlo.
--   · Registros sin evidencia (consulta 3 de fechas-218.sql).
--
-- Cómo usarla: ejecuta bloque por bloque. El bloque 3 termina en ROLLBACK a propósito: revisa los conteos y, si son los esperados, repite el bloque con COMMIT.

-- ============================================================================================================================
-- 1) RESPALDO de lo que se va a tocar (no se borra nunca; si todo sale bien se puede eliminar después de unos días).
-- ============================================================================================================================
CREATE TABLE IF NOT EXISTS bak_218_solicitud_permiso AS
SELECT r.* FROM c_solicitud_permiso r
JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420;

CREATE TABLE IF NOT EXISTS bak_218_mutuos_acuerdos AS
SELECT r.* FROM e_mutuos_acuerdos r
JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420;

-- El historial se respalda con el created_at ORIGINAL del registro para poder ubicar el alta.
CREATE TABLE IF NOT EXISTS bak_218_historial AS
SELECT c.*, b.created_at AS created_at_registro_original
FROM c_cambios_apps_modules c
JOIN bak_218_solicitud_permiso b ON c.nombre_tabla = 'c_solicitud_permiso' AND c.registro_id = b.id
UNION ALL
SELECT c.*, b.created_at
FROM c_cambios_apps_modules c
JOIN bak_218_mutuos_acuerdos b ON c.nombre_tabla = 'e_mutuos_acuerdos' AND c.registro_id = b.id;

-- Conteos del respaldo (deben coincidir con las consultas 2 y 5 de fechas-218.sql):
SELECT 'permisos' AS que, COUNT(*) AS filas FROM bak_218_solicitud_permiso
UNION ALL SELECT 'mutuos', COUNT(*) FROM bak_218_mutuos_acuerdos
UNION ALL SELECT 'historial', COUNT(*) FROM bak_218_historial;

-- ============================================================================================================================
-- 2) VISTA PREVIA: cómo quedarían las fechas (solo lectura). Revisa algunos contra lo que la persona hizo.
-- ============================================================================================================================
SELECT 'c_solicitud_permiso' AS tabla, id, created_at AS actual, created_at - INTERVAL 6 HOUR AS corregida FROM bak_218_solicitud_permiso
UNION ALL
SELECT 'e_mutuos_acuerdos', id, created_at, created_at - INTERVAL 6 HOUR FROM bak_218_mutuos_acuerdos
ORDER BY actual DESC LIMIT 50;

-- ============================================================================================================================
-- 3) CORRECCIÓN dentro de una transacción. Está en ROLLBACK: revisa los conteos que devuelve y, si son los esperados, cambia ROLLBACK por COMMIT y repítelo.
--    Solo toca las filas respaldadas, y los registros se identifican por id (no por la diferencia de horas), así que repetir el bloque tras un COMMIT NO resta dos veces:
--    la condición `created_at = respaldo.created_at` ya no se cumple.
-- ============================================================================================================================
START TRANSACTION;

-- El historial primero: usa el created_at original del registro para ubicar el alta (±5 minutos).
UPDATE c_cambios_apps_modules c
JOIN bak_218_historial h ON h.id = c.id
SET c.created_at = c.created_at - INTERVAL 6 HOUR
WHERE c.created_at = h.created_at
  AND ABS(TIMESTAMPDIFF(MINUTE, h.created_at, h.created_at_registro_original)) <= 5;
SELECT ROW_COUNT() AS historial_corregido;

UPDATE c_solicitud_permiso r
JOIN bak_218_solicitud_permiso b ON b.id = r.id
SET r.created_at = r.created_at - INTERVAL 6 HOUR
WHERE r.created_at = b.created_at;
SELECT ROW_COUNT() AS permisos_corregidos;

UPDATE e_mutuos_acuerdos r
JOIN bak_218_mutuos_acuerdos b ON b.id = r.id
SET r.created_at = r.created_at - INTERVAL 6 HOUR
WHERE r.created_at = b.created_at;
SELECT ROW_COUNT() AS mutuos_corregidos;

ROLLBACK; -- ← cambia por COMMIT cuando los conteos sean los esperados

-- ============================================================================================================================
-- 4) VERIFICACIÓN (después del COMMIT): la diferencia con la hora real debe quedar en 0 horas. Debe devolver 0 filas sospechosas.
-- ============================================================================================================================
SELECT 'c_solicitud_permiso' AS tabla, COUNT(*) AS aun_sospechosos
FROM c_solicitud_permiso r JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420
UNION ALL
SELECT 'e_mutuos_acuerdos', COUNT(*)
FROM e_mutuos_acuerdos r JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420;

-- ============================================================================================================================
-- 5) PARA REVISAR A MANO (no se corrigen solos): mutuos corregidos que ya tenían aceptación del ausente o del reemplazo, y filas de historial posteriores al alta.
-- ============================================================================================================================
SELECT r.id, r.created_at, r.ausente_acepta_at, r.reemplaza_acepta_at
FROM e_mutuos_acuerdos r JOIN bak_218_mutuos_acuerdos b ON b.id = r.id
WHERE r.ausente_acepta_at IS NOT NULL OR r.reemplaza_acepta_at IS NOT NULL;

SELECT c.nombre_tabla, c.registro_id, c.created_at, h.created_at_registro_original
FROM c_cambios_apps_modules c JOIN bak_218_historial h ON h.id = c.id
WHERE ABS(TIMESTAMPDIFF(MINUTE, h.created_at, h.created_at_registro_original)) > 5
ORDER BY c.registro_id, c.created_at;
