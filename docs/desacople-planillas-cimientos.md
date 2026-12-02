# Desacople de Planillas: cimientos (#243 a #247) y lo que falta

Meta: MonitoreApp no sabe quién es el proveedor. Este documento deja **lo ya hecho sin depender de Guardify** y, por fase, lo que falta de cada lado. Fechas y cuentas medidas el 1 de diciembre de 2026.

## Lo que ya quedó hecho (no cambia el comportamiento)

| Fase | Qué | Dónde |
|---|---|---|
| **F2** (#243) | El **rol base** (ADM → Administrativo, COO y SUP → Supervisor, el resto → Operativo) estaba copiado en **5 sitios** (login, check-permissions, getRoleDivision, sendNotification, reporte de personas y roles). Ahora es **una función**. Cuando el rol base salga del rol por app de Guardify, se cambia solo ese archivo. | `apps/server/utils/proveedorDatos/rolBase.ts` |
| **F3** (#244) | **Capa de datos** de personas y estructura (`empleadoPorId`, `empresaPorId`, `clientePorId`, `contratoPorId`, `sucursalPorId`, `puestoPorId`, `plazaPorId`), junto a la de marcas que ya existía. Se migraron **~180 lecturas simples** en 72 archivos. | `apps/server/utils/proveedorDatos/{personas,estructura,marcas}.ts` |
| **F3** (#244) | **Freno a las lecturas directas**: una prueba falla si un archivo lee más `prisma.c_empleado`, `prisma.e_estructura_*` o `prisma.c_marca_dia` de lo que leía, o si aparece un archivo nuevo con lecturas. Quedan **544 lecturas directas en 158 archivos** (el baseline). Al migrar, se baja con `node --import tsx scripts/lecturasDirectas.mjs`. | `apps/server/utils/proveedorDatos/lecturasDirectas*.{ts,json}` |
| **F6** (#247) | La **zona horaria** está en **un solo lugar** por lado y el servidor ya no depende de la `TZ` del equipo (ver abajo). Cuando la zona salga de la configuración de la empresa, se cambia ese archivo. | `apps/server/utils/zonaHoraria.ts` y `apps/mobile/utils/zonaHoraria.ts` |

### Zona horaria y el desfase de 6 horas (servidor)
La hora ya **no depende de la zona del servidor**. `utils/zonaHoraria.ts` tiene `aPared`, `dePared`, `ahoraPared`, `hoyEnZona`, `fechaHoraPared` y `fechaDeTextoPared`, hechas con `Intl`: dan lo mismo con `TZ=UTC`, `America/Costa_Rica`, `Asia/Tokyo` o `America/New_York` (las pruebas lo comprueban en procesos con cada `TZ`, y toda la suite pasa igual en las cuatro). Se reemplazaron las 163 conversiones con `toZonedTime`, los desfases escritos a mano, los bloques de desarrollo que restaban 6 horas más, las lecturas de hora con getters locales y las fechas de texto sin `Z`. Una prueba impide que vuelvan. La base **sigue guardando hora de pared** (convención de Planillas).

**Contrato de la hora entre la app y el servidor (hecho):**
- `/api/server-time` devuelve `current_time` (hora de **pared**, la misma convención de siempre, ahora independiente de `TZ`) y, nuevos, `epoch` (instante real), `zona` y `desfase_ms`. Las apps anteriores solo leen `current_time` y no cambian.
- La app trabaja con la hora de pared del servidor y la manda tal cual en `hora_accion`; el servidor la guarda sin cambios: **el mismo valor en la app y en el servidor**. Si una `hora_accion` llega adelantada respecto de la hora de pared de ahora (un instante real mal etiquetado, de versiones anteriores sin hora del servidor), el servidor la convierte (`horaDePared`).
- El respaldo de la app cuando no hay hora del servidor ahora es la hora de pared calculada con `Intl` (`utils/zonaHoraria.ts` de la app), no el instante real ni `toZonedTime` del dispositivo.
- **Sin migrar a propósito:** los getters locales de la app (~325) y dos usos de `toZonedTime` de `MarcarIngresoSalidaScreen` siguen dependiendo de la zona del dispositivo. En equipos con zona de Costa Rica dan lo correcto; migrarlos sin pruebas en un equipo tiene más riesgo que beneficio. Se hace pantalla por pantalla cuando haya una segunda zona real.

## Qué falta por fase

### F2 · Identidad y login a través de Guardify (#243)
Depende de F1 (identidad estable) y de Guardify. **Bloqueado hoy** por:
- Guardify: login contra la fuente de la empresa (Planillas o base nativa), un solo flujo de usuarios, recuperar y cambiar contraseña, y la **credencial de sistema** hacia el proveedor.
- Decisión: qué pasa con las sesiones y los refresh tokens del esquema compartido (migrar o invalidar).

Cuando exista, en MonitoreApp: `authMode = guardify` (el servidor confía en el token de Guardify y deja de llamar a `/login` de Planillas), la tabla de correspondencia `c_empleado.id ↔ persona de Guardify` y `api/password/*` hacia Guardify. Puntos de contacto hoy: `app/api/auth/login/route.ts`, `utils/createTokenPlanillas.ts`, `utils/verifyPlanillasToken.ts`, `app/api/password/*`.

### F3 · Estructura y personas desde Guardify (#244)
- **Hecho:** la capa y el freno (arriba). **Falta:** migrar las **544 lecturas directas restantes** (consultas con `select`, `findMany`, `findFirst`, joins) a funciones de la capa, empezando por `getUserMarca`, `mainStructureQueries` y los helpers de jerarquía y empleado, y el cliente de datos de Guardify con caché (`utils/guardifyData.ts`).
- **Guardify:** entregar por su API v1 la jerarquía completa que hoy arma `/api/main-structure` y las relaciones de supervisión (supervisor, ejecutivo de cuenta, coordinador).
- **Ids fijos por quitar** (en `dev-create-marca`, `aprobar-mutuo.ts`…): empresas 9 y 10, divisiones 4, 5 y 6, `coordinado_por_id: 3`.

### F4 · Turnos y marcas a través de Guardify (#245)
Depende de F3. **Bloqueado** por Guardify: entidades Turno y Marca (entrada, salida, revertir, tardía, salida anticipada, ausencia, reemplazo, no cubierto), adaptador de Planillas y reglas de asistencia por empresa. Decisión pendiente: quién carga el rol de turnos en empresas sin proveedor. Hoy hay **110 lecturas** de `c_marca_dia` por Prisma directo (algunas ya por `proveedorDatos/marcas.ts`).

### F5 · Acciones hacia el proveedor a través de Guardify (#246)
Depende de la credencial de sistema. **Bloqueado** por Guardify: acciones genéricas hacia el proveedor (permiso, cambio de guardia, carga de artículos, archivo de acción de personal). Decisión: si Planillas puede dar un usuario de servicio. Inventario de lo que usa el **token personal de Planillas** hoy:
- **Servidor, cabecera `Planillas-Token`** (16 archivos): `attendance/[id]` (+`revert-leaving`), `attendance/user/[id]` (+`next`), `entrega-puestos`, `lunch-time/horario/[id]/minutos-almuerzo`, `mantenimiento-equipo/bulk-articulos`, `mutuos-acuerdos/[id]/firma-ejecutivo` y `/marcas`, `nomenclators/[tipo]` (+`[id]`), `permit-request` (+`[id]`, `turnos`), `puestos/[id]/ubicacion`, `traslado-plaza/[id]/upload-file`.
- **Tabla `a_mobile_token_for_planillas`** (7 archivos): `auth/login`, `createTokenPlanillas`, `verifyPlanillasToken` y `guardifyActions/{env,envFactory,handler,planillas}`.
- **`PLANILLAS_URL`** (18 archivos), incluidos `password/*` y `getPermitTurnosFromPlanillasRange`.
- **App, cabecera `Planillas-Token`** (13 archivos): `App.tsx`, `planillasTokenStorage`, `saveMarca`, `revertAttendanceLeaving`, `checklistSupervisionFunctions`, `mantenimientoEquipoBulkArticulos`, `mutuosAcuerdosFunctions` y las pantallas de Entrega de puestos, Marcar ingreso/salida, Nomencladores, Solicitud de permiso, Ubicación del puesto y Traslado de plazas.

### F6 · Configuración por empresa y base propia (#247)
Depende de F3 y F4 para poder cortar la conexión a la base de Planillas. Falta: base propia (migrar las 103 tablas de la app y quitar `DATABASE_URL` hacia Planillas; decisión: una base por empresa o multiempresa con id), la zona horaria desde la configuración (ver advertencia) y el build sin cliente (slug, URLs y código de empresa por perfil, junto con #214). Guardify: plantillas de formularios por empresa. Lista versionada de tablas de Planillas y de la app: [apps/server/docs/tablas-planillas-vs-app.md](../apps/server/docs/tablas-planillas-vs-app.md).

## Orden recomendado
1. **F3** primero (las demás dependen): migrar las lecturas por módulo empezando por login, estructura y asistencia, bajando el baseline.
2. **F2** y la credencial de sistema, en paralelo con Guardify.
3. **F4**, luego **F5**, y por último **F6** (cortar la base de Planillas).
