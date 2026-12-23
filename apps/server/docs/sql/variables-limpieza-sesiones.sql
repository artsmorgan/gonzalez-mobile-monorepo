-- Días que conserva la limpieza automática de las tablas de sesión (mínimo 7; si la variable no existe se usan 90).
-- Ejecutar en la base donde se guardan las sesiones de la app (la que recibe las filas nuevas de refresh_token).
-- Se puede correr varias veces. El cambio se aplica en la siguiente limpieza (como mucho un día después, o al reiniciar el servidor).

-- Cambia estos dos números:
SET @dias_refresh_token = 90;
SET @dias_login_marca   = 90;

-- Crea las variables que falten.
INSERT INTO n_mobile_variables (variable_name, slug, variable_value, variable_type, created_at, updated_at)
SELECT v.variable_name, v.slug, v.variable_value, 'integer', NOW(), NOW()
FROM (
    SELECT 'limpieza_refresh_token_dias' AS variable_name, 'limpieza-refresh-token-dias' AS slug, CAST(@dias_refresh_token AS CHAR) AS variable_value
    UNION ALL SELECT 'limpieza_login_marca_dias', 'limpieza-login-marca-dias', CAST(@dias_login_marca AS CHAR)
) AS v
WHERE NOT EXISTS (SELECT 1 FROM n_mobile_variables n WHERE n.variable_name = v.variable_name);

-- Pone el valor indicado en las que ya existían.
UPDATE n_mobile_variables SET variable_value = CAST(@dias_refresh_token AS CHAR), updated_at = NOW() WHERE variable_name = 'limpieza_refresh_token_dias';
UPDATE n_mobile_variables SET variable_value = CAST(@dias_login_marca AS CHAR), updated_at = NOW() WHERE variable_name = 'limpieza_login_marca_dias';

-- Comprobación.
SELECT variable_name, variable_value, updated_at FROM n_mobile_variables WHERE variable_name IN ('limpieza_refresh_token_dias', 'limpieza_login_marca_dias');
