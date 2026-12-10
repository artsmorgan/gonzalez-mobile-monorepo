-- Variables de configuración de n_mobile_variables para el PNC automático (#230 a #233), la supervisión (#235, #237) y el reporte de marcas del día (#228).
-- Todas traen el valor POR DEFECTO que ya usa el código: crearlas no cambia el comportamiento, solo deja la variable lista para editar.
-- Se puede correr varias veces: cada fila se inserta solo si no existe una con ese nombre (no pisa valores ya cambiados).
-- Ejecutar en la base de la app (la que tiene la tabla n_mobile_variables), idealmente primero en la de pruebas.

INSERT INTO n_mobile_variables (variable_name, slug, variable_value, variable_type, created_at, updated_at)
SELECT v.variable_name, v.slug, v.variable_value, v.variable_type, NOW(), NOW()
FROM (
    -- PNC automático: general
    SELECT 'pnc_auto_notificar'                     AS variable_name, 'pnc-auto-notificar'                     AS slug, 'true'  AS variable_value, 'boolean' AS variable_type
    UNION ALL SELECT 'pnc_tipo_servicio_inv_estado',                  'pnc-tipo-servicio-inv-estado',                  'Inventario en mal estado',          'string'
    UNION ALL SELECT 'pnc_tipo_servicio_inv_faltante',                'pnc-tipo-servicio-inv-faltante',                'Inventario con faltante',           'string'
    UNION ALL SELECT 'pnc_tipo_servicio_tardia_sin_relevo',           'pnc-tipo-servicio-tardia-sin-relevo',           'Tardía sin relevo',                 'string'
    UNION ALL SELECT 'pnc_tipo_servicio_salida_anticipada_sin_relevo','pnc-tipo-servicio-salida-anticipada-sin-relevo','Salida anticipada sin relevo',      'string'
    UNION ALL SELECT 'pnc_tipo_servicio_puesto_no_cubierto',          'pnc-tipo-servicio-puesto-no-cubierto',          'Puesto no cubierto',                'string'
    UNION ALL SELECT 'pnc_tipo_servicio_supervision_fuera_frecuencia','pnc-tipo-servicio-supervision-fuera-frecuencia','Supervisión fuera de frecuencia',   'string'
    UNION ALL SELECT 'pnc_tipo_servicio_ronda_omitida',               'pnc-tipo-servicio-ronda-omitida',               'Ronda omitida o incompleta',        'string'
    -- Tardía y salida anticipada sin relevo
    UNION ALL SELECT 'relevo_tolerancia_minutos',                     'relevo-tolerancia-minutos',                     '0',                                 'integer'
    UNION ALL SELECT 'relevo_espera_minutos',                         'relevo-espera-minutos',                         '30',                                'integer'
    -- Puesto no cubierto: fuente = planillas | marca | ambas
    UNION ALL SELECT 'no_cubierto_fuente',                            'no-cubierto-fuente',                            'ambas',                             'string'
    UNION ALL SELECT 'no_cubierto_tolerancia_minutos',                'no-cubierto-tolerancia-minutos',                '60',                                'integer'
    -- Supervisión fuera de frecuencia: APAGADA hasta que el cliente confirme las frecuencias (n_frecuencia_supervision)
    UNION ALL SELECT 'supervision_pnc_activo',                        'supervision-pnc-activo',                        'false',                             'boolean'
    UNION ALL SELECT 'supervision_pnc_exceso',                        'supervision-pnc-exceso',                        'false',                             'boolean'
    -- Reporte de marcas del día (asistencia)
    UNION ALL SELECT 'monitoring_post_minutes',                       'monitoring-post-minutes',                       '0',                                 'integer'
    UNION ALL SELECT 'asistencia_cuenta_tardia',                      'asistencia-cuenta-tardia',                      'true',                              'boolean'
    UNION ALL SELECT 'asistencia_excluye_justificadas',               'asistencia-excluye-justificadas',               'true',                              'boolean'
    UNION ALL SELECT 'asistencia_acciones_justificadas',              'asistencia-acciones-justificadas',              'PCG,PSG,ICCSS,IINS,VCD,LM,LFT',     'string'
) AS v
WHERE NOT EXISTS (SELECT 1 FROM n_mobile_variables e WHERE e.variable_name = v.variable_name);

-- Verificación: debe listar las 18 variables (las que ya existían se respetan).
SELECT variable_name, variable_value, variable_type FROM n_mobile_variables
WHERE variable_name LIKE 'pnc\_%' OR variable_name LIKE 'relevo\_%' OR variable_name LIKE 'no\_cubierto\_%'
   OR variable_name LIKE 'supervision\_pnc\_%' OR variable_name LIKE 'asistencia\_%' OR variable_name = 'monitoring_post_minutes'
ORDER BY variable_name;
