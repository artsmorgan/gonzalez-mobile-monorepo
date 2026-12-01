# Prueba guiada de la carga masiva de actividades (#213)

Sirve para **probar la carga en el servidor de pruebas** y comprobar el criterio de duplicados antes de dárselo a González. El contrato completo está en `apps/server/docs/guardify-actions-api.md` («Actividades de puesto (#213)»).

## Qué necesitas

- La dirección del **servidor de pruebas** y su `GUARDIFY_REPORTS_API_KEY` (la llave del servidor; no se escribe en la línea de comandos, va en una variable de entorno).
- **Dos códigos de puesto reales** de ese servidor (`e_estructura_puesto.codigo`).
- La **cédula de un empleado** de la app que sea el autor de la carga (queda como `created_by` y como firma digital de la evidencia).

## Archivos de ejemplo (`docs/guardify/ejemplos/`)

| Archivo | Para qué |
|---|---|
| `actividades-puesto-ejemplo.json` | 7 filas válidas: una actividad en dos puestos, una mensual de revisión de equipo, una semanal con fecha de fin, una «cuando aplica», una nocturna, y una **repetida** (misma actividad y puesto con otras mayúsculas y tildes). |
| `actividades-puesto-errores.json` | 7 filas con los errores típicos: frecuencia inexistente, fecha imposible, descripción vacía, turno inválido, puesto inexistente y dos filas de la misma actividad con datos contradictorios. |

`{{PUESTO_A}}` y `{{PUESTO_B}}` se reemplazan por tus códigos al correr el script.

## Pasos (desde `apps/server`)

```powershell
$env:GUARDIFY_REPORTS_API_KEY = "<llave del servidor de pruebas>"
$base = @("--servidor", "https://<servidor-de-pruebas>", "--puesto-a", "<CODIGO_A>", "--puesto-b", "<CODIGO_B>", "--cedula", "<CEDULA>")
```

**1. Validar con errores** (no escribe nada). Debe responder `HTTP 400` y rechazar **toda** la carga:

```powershell
node scripts/probarCargaActividades.mjs @base --archivo ../../docs/guardify/ejemplos/actividades-puesto-errores.json
```

Esperado: 6 filas con `error` (1 a 5 y la 7) y la fila 6 como `omitida`. Cada error dice qué pasó (por ejemplo «frecuencia inválida; use diaria, semanal, laborables, mensual, anual, cuando aplica»).

**2. Validar el archivo bueno** (no escribe nada). Debe responder `HTTP 200`:

```powershell
node scripts/probarCargaActividades.mjs @base --archivo ../../docs/guardify/ejemplos/actividades-puesto-ejemplo.json
```

Esperado: «Se crearían 5 actividad(es) en 2 puesto(s)»; recibidas 7, creadas 6, omitidas 1, errores 0; la fila 7 `omitida — Repetida en el archivo: ya se incluyó «REVISIÓN DE EXTINTORES» para el puesto …`.

**3. Aplicar** (crea de verdad; **solo en pruebas**):

```powershell
node scripts/probarCargaActividades.mjs @base --archivo ../../docs/guardify/ejemplos/actividades-puesto-ejemplo.json --modo aplicar --confirmar
```

Esperado: `HTTP 200`, 5 actividades creadas. Comprueba en la app (Actividades del puesto) y en Guardify: los títulos de frecuencia («Cada día», «Cada mes el primer sábado…», «Cuando aplica»…), los tipos de turno, los horarios y que «Ronda de limpieza de baños» exista en **los dos** puestos como **una** sola actividad. Las plazas activas de esos puestos reciben el aviso.

**4. Repetir la carga** (el criterio de duplicados). Mismo comando de aplicar: debe responder `HTTP 200` con **0 creadas** y las 7 filas `omitida — Ya existe una actividad «…» en el puesto …`. No debe haber actividades duplicadas.

**5. Evidencia.** En `c_evidencia_registro` debe haber una fila por actividad creada con `ubicacion_origen = 'guardify'` y la cédula del actor.

## Criterio de duplicados

**Hoy:** una fila se **omite** si el puesto ya tiene una actividad con el **mismo nombre** (sin tildes, sin mayúsculas, sin espacios de más), o si el mismo par (puesto, nombre) viene dos veces en el archivo. Las filas de una misma actividad (una por puesto) deben traer **exactamente los mismos datos**: si no, se rechaza toda la carga. La carga **nunca modifica** una actividad existente.

| Criterio | Ventaja | Desventaja |
|---|---|---|
| **Nombre + puesto (el actual)** | Repetir la carga nunca duplica; simple de explicar a quien llena el Excel. | No permite dos actividades con el mismo nombre y frecuencias distintas en un puesto; cambiar la frecuencia de una existente exige hacerlo en la app. |
| Nombre + puesto + frecuencia + fechas | Permite versiones distintas de una actividad en un puesto. | Un cambio mínimo (una coma en la descripción, una fecha) crea una actividad nueva y puede duplicar sin querer al repetir con ajustes. |
| Nombre + puesto, y **actualizar** si cambian los datos | Una sola plantilla sirve para crear y corregir. | Es un cambio de contrato: la carga pasaría a modificar actividades existentes (y sus plazas ya marcadas). |

**Recomendación:** dejar el actual. Es el más seguro para repetir una carga. **Decisión pendiente de González** (junto con la plantilla definitiva de columnas): si necesitan modificar por carga, se hace como una operación aparte.

## Qué reportar

Para cada paso: lo esperado frente a lo obtenido, el mensaje que devolvió el servidor y, si algo falla, la respuesta completa (el script la imprime). No pegues la llave en el reporte.
