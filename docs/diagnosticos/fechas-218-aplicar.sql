-- Corrección de #218 en UNA sola ejecución (CAMBIA DATOS cuando se confirma). Es la misma lógica de fechas-218-correccion.sql, empaquetada en un procedimiento.
--
-- NO la corras antes de: (1) desplegar el arreglo del código (si no, se sigue ensuciando), (2) un respaldo completo de la base. Primero en el servidor de PRUEBAS;
-- para producción hay que avisar antes (#218).
--
-- Cómo usarla (MySQL Workbench: selecciona TODO el archivo y ejecútalo con el rayo; el cliente debe aceptar DELIMITER):
--   1) Corre el archivo tal cual: crea el procedimiento y hace un ENSAYO (CALL ... (0, 4)): corrige dentro de una transacción, muestra los conteos y la DESHACE.
--   2) Si los conteos son los esperados (permisos 1 + mutuos 3 = 4 registros, historial 11), cambia el último CALL a (1, 4) y córrelo de nuevo.
--      El segundo número es el total de registros que esperas corregir: si la corrección toca otra cantidad, NO confirma y deshace (candado).
--   3) Al final corre fechas-218.sql (consulta 1): sospechosos_6h debe quedar en 0.
--
-- Qué corrige (solo registros CON evidencia, con diferencia de 300 a 420 minutos entre created_at y la hora real de la acción):
--   · c_solicitud_permiso.created_at y e_mutuos_acuerdos.created_at: se restan 6 horas.
--   · Su alta en c_cambios_apps_modules (created_at igual al del registro, ±5 minutos): se restan 6 horas.
-- Qué NO corrige: ausente_acepta_at / reemplaza_acepta_at del mutuo, filas posteriores del historial y registros sin evidencia (se listan al final para revisarlos a mano).
-- Repetirla tras un COMMIT NO resta dos veces: la condición `created_at = respaldo.created_at` ya no se cumple. El respaldo (tablas bak_218_*) no se borra solo.
--
-- Nota: los CREATE TABLE hacen COMMIT implícito, por eso el respaldo se hace ANTES de abrir la transacción.

DROP PROCEDURE IF EXISTS p_corregir_fechas_218;

DELIMITER $$
CREATE PROCEDURE p_corregir_fechas_218(IN p_confirmar TINYINT, IN p_esperados INT)
BEGIN
    DECLARE v_historial INT DEFAULT 0;
    DECLARE v_permisos INT DEFAULT 0;
    DECLARE v_mutuos INT DEFAULT 0;
    DECLARE v_resultado VARCHAR(120);

    -- 1) RESPALDO (no se borra nunca).
    CREATE TABLE IF NOT EXISTS bak_218_solicitud_permiso AS
    SELECT r.* FROM c_solicitud_permiso r
    JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
    WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420;

    CREATE TABLE IF NOT EXISTS bak_218_mutuos_acuerdos AS
    SELECT r.* FROM e_mutuos_acuerdos r
    JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE'
    WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420;

    CREATE TABLE IF NOT EXISTS bak_218_historial AS
    SELECT c.*, b.created_at AS created_at_registro_original
    FROM c_cambios_apps_modules c
    JOIN bak_218_solicitud_permiso b ON c.nombre_tabla = 'c_solicitud_permiso' AND c.registro_id = b.id
    UNION ALL
    SELECT c.*, b.created_at
    FROM c_cambios_apps_modules c
    JOIN bak_218_mutuos_acuerdos b ON c.nombre_tabla = 'e_mutuos_acuerdos' AND c.registro_id = b.id;

    -- 2) CORRECCIÓN en una transacción.
    START TRANSACTION;

    UPDATE c_cambios_apps_modules c
    JOIN bak_218_historial h ON h.id = c.id
    SET c.created_at = c.created_at - INTERVAL 6 HOUR
    WHERE c.created_at = h.created_at
      AND ABS(TIMESTAMPDIFF(MINUTE, h.created_at, h.created_at_registro_original)) <= 5;
    SET v_historial = ROW_COUNT();

    UPDATE c_solicitud_permiso r
    JOIN bak_218_solicitud_permiso b ON b.id = r.id
    SET r.created_at = r.created_at - INTERVAL 6 HOUR
    WHERE r.created_at = b.created_at;
    SET v_permisos = ROW_COUNT();

    UPDATE e_mutuos_acuerdos r
    JOIN bak_218_mutuos_acuerdos b ON b.id = r.id
    SET r.created_at = r.created_at - INTERVAL 6 HOUR
    WHERE r.created_at = b.created_at;
    SET v_mutuos = ROW_COUNT();

    -- 3) DECISIÓN: solo se confirma si lo pediste Y la cantidad de registros es la que esperabas (candado). En cualquier otro caso se deshace.
    IF p_confirmar = 1 AND (v_permisos + v_mutuos) = p_esperados THEN
        COMMIT;
        SET v_resultado = 'CONFIRMADO (COMMIT): los cambios quedaron guardados';
    ELSEIF p_confirmar = 1 THEN
        ROLLBACK;
        SET v_resultado = CONCAT('NO CONFIRMADO: se esperaban ', p_esperados, ' registros y la corrección tocó ', v_permisos + v_mutuos, '; se deshizo todo');
    ELSE
        ROLLBACK;
        SET v_resultado = 'ENSAYO (ROLLBACK): no se cambió nada; revisa los conteos';
    END IF;

    SELECT v_resultado AS resultado, v_permisos AS permisos_corregidos, v_mutuos AS mutuos_corregidos, v_historial AS historial_corregido,
           (SELECT COUNT(*) FROM bak_218_solicitud_permiso) AS respaldo_permisos,
           (SELECT COUNT(*) FROM bak_218_mutuos_acuerdos) AS respaldo_mutuos,
           (SELECT COUNT(*) FROM bak_218_historial) AS respaldo_historial;
END$$
DELIMITER ;

-- ENSAYO (no cambia nada). Esperado: permisos_corregidos = 1, mutuos_corregidos = 3, historial_corregido = 11.
CALL p_corregir_fechas_218(0, 4);

-- CONFIRMAR: descomenta SOLO cuando el ensayo dio los conteos esperados.
-- CALL p_corregir_fechas_218(1, 4);

-- VERIFICACIÓN (después de confirmar): debe devolver 0 en las dos filas.
SELECT 'c_solicitud_permiso' AS tabla, COUNT(*) AS aun_sospechosos
FROM c_solicitud_permiso r JOIN c_evidencia_registro e ON e.tabla = 'c_solicitud_permiso' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420
UNION ALL
SELECT 'e_mutuos_acuerdos', COUNT(*)
FROM e_mutuos_acuerdos r JOIN c_evidencia_registro e ON e.tabla = 'e_mutuos_acuerdos' AND e.registro_id = r.id AND e.accion = 'CREATE'
WHERE TIMESTAMPDIFF(MINUTE, e.capturado_en, r.created_at) BETWEEN 300 AND 420;

-- Para quitar el procedimiento cuando termines:
-- DROP PROCEDURE IF EXISTS p_corregir_fechas_218;
