/**
 * Capa intermedia de turnos y marcas (#228).
 *
 * Todo lo que necesite turnos o marcas de Planillas (`c_marca_dia`) los lee por ESTAS funciones, no con lecturas nuevas de `c_marca_dia` repartidas por el
 * código. Hoy leen la base de Planillas; cuando Planillas entregue su API (REQ-PLA-API-002) se cambia solo este archivo. Las rutas que ya leían
 * `c_marca_dia` directamente (marcado, actividades, control de asistencia…) no se tocan.
 *
 * Las horas de `c_marca_dia` están guardadas como «hora de pared» de Costa Rica dentro de campos UTC: se leen con los getters UTC.
 */

/** Lo que se lee de una marca (turno planificado y lo registrado). */
export type MarcaDia = {
    id: number;
    plaza_id: number | null;
    puesto_id: number | null;
    fecha: Date | string;
    hora_inicio: Date | string | null;
    hora_fin: Date | string | null;
    tipo_turno: string | null;
    hora_entrada_digitada: Date | string | null;
    hora_salida_digitada: Date | string | null;
    hora_salida_anticipada: Date | string | null;
    motivo_ausente: string | null;
    empleadoFijo_id: number | null;
    empleadoReemplaza_id: number | null;
    accionPersonal_id: number | null;
    is_dia_excepcion: boolean | null;
    is_puesto_no_cubierto: boolean | null;
    /** Planillas la marca como cubierta por un comodín. Opcional: no todas las lecturas la traen. */
    is_cubierto_como_comodin?: boolean | null;
};

export const MARCA_CAMPOS = {
    id: true, plaza_id: true, puesto_id: true, fecha: true, hora_inicio: true, hora_fin: true, tipo_turno: true,
    hora_entrada_digitada: true, hora_salida_digitada: true, hora_salida_anticipada: true, motivo_ausente: true,
    empleadoFijo_id: true, empleadoReemplaza_id: true, accionPersonal_id: true, is_dia_excepcion: true, is_puesto_no_cubierto: true, is_cubierto_como_comodin: true,
} as const;

type Db = { c_marca_dia: { findMany: (args?: any) => Promise<any[]>; findFirst?: (args?: any) => Promise<any | null> } };

/** `YYYY-MM-DD` → fecha a medianoche UTC (como Prisma entrega los campos `@db.Date`). */
const dia = (ymd: string): Date => new Date(`${ymd}T00:00:00.000Z`);

export type FiltroMarcas = {
    /** Un solo día (`YYYY-MM-DD`). */
    fecha?: string;
    /** Rango de días: `desde` inclusivo y `hasta` EXCLUSIVO (`YYYY-MM-DD`), como los periodos de los reportes. */
    desde?: string;
    hasta?: string;
    puestoId?: number;
    puestoIds?: number[];
    plazaId?: number;
    /** Marcas donde la persona es la titular o quien reemplaza. */
    empleadoId?: number;
    /** Tope de filas (por defecto 100000). */
    max?: number;
};

/** Marcas (turnos planificados) de un día o de un rango, filtradas por puesto, plaza o persona. */
export async function marcasDelDia(db: Db, f: FiltroMarcas): Promise<MarcaDia[]> {
    const where: Record<string, unknown> = {};
    if (f.fecha) where.fecha = dia(f.fecha);
    else if (f.desde || f.hasta) where.fecha = { ...(f.desde ? { gte: dia(f.desde) } : {}), ...(f.hasta ? { lt: dia(f.hasta) } : {}) };
    if (f.puestoId != null) where.puesto_id = f.puestoId;
    else if (f.puestoIds) where.puesto_id = { in: f.puestoIds };
    if (f.plazaId != null) where.plaza_id = f.plazaId;
    if (f.empleadoId != null) where.OR = [{ empleadoFijo_id: f.empleadoId }, { empleadoReemplaza_id: f.empleadoId }];
    return (await db.c_marca_dia.findMany({ where, select: MARCA_CAMPOS, orderBy: [{ fecha: "asc" }, { id: "asc" }], take: f.max ?? 100000 })) as MarcaDia[];
}

/** Marcas por lista de ids (solo id y fecha). */
export async function marcasPorIds(db: Db, ids: number[]): Promise<Array<{ id: number; fecha: Date | string }>> {
    if (!ids.length) return [];
    return (await db.c_marca_dia.findMany({ where: { id: { in: ids } }, select: { id: true, fecha: true } })) as Array<{ id: number; fecha: Date | string }>;
}

/**
 * La marca inmediatamente anterior de la misma plaza: la de un día anterior o, el mismo día, la que empezó antes. Sirve para saber si el turno anterior
 * siguió hasta la llegada del siguiente (relevo). `null` si no hay.
 */
export async function marcaAnteriorDeLaPlaza(db: Db, p: { plazaId: number; fecha: string; horaInicio?: Date | null; excluirId?: number }): Promise<MarcaDia | null> {
    if (!db.c_marca_dia.findFirst) return null;
    const mismoDia = p.horaInicio ? [{ fecha: dia(p.fecha), hora_inicio: { lt: p.horaInicio } }] : [];
    const where: Record<string, unknown> = { plaza_id: p.plazaId, OR: [{ fecha: { lt: dia(p.fecha) } }, ...mismoDia] };
    if (p.excluirId != null) where.id = { not: p.excluirId };
    return (await db.c_marca_dia.findFirst({ where, select: MARCA_CAMPOS, orderBy: [{ fecha: "desc" }, { hora_inicio: "desc" }, { id: "desc" }] })) as MarcaDia | null;
}

/**
 * Marcas con salida anticipada ya digitada, de un rango de días (`desde` inclusivo, `hasta` EXCLUSIVO, `YYYY-MM-DD`). Es lo que revisa la regla
 * «Salida anticipada sin relevo» (#233).
 */
export async function marcasConSalidaAnticipada(db: Db, p: { desde: string; hasta: string; max?: number }): Promise<MarcaDia[]> {
    return (await db.c_marca_dia.findMany({
        where: { fecha: { gte: dia(p.desde), lt: dia(p.hasta) }, hora_salida_anticipada: { not: null }, hora_salida_digitada: { not: null } },
        select: MARCA_CAMPOS,
        orderBy: [{ fecha: "asc" }, { id: "asc" }],
        take: p.max ?? 5000,
    })) as MarcaDia[];
}

/** Marcas de esos puestos, de un rango de días (`hasta` EXCLUSIVO), que ya tienen entrada digitada: quién estuvo en el puesto. */
export async function marcasConEntradaEnPuestos(db: Db, p: { puestoIds: number[]; desde: string; hasta: string; max?: number }): Promise<MarcaDia[]> {
    if (!p.puestoIds.length) return [];
    return (await db.c_marca_dia.findMany({
        where: { puesto_id: { in: p.puestoIds }, fecha: { gte: dia(p.desde), lt: dia(p.hasta) }, hora_entrada_digitada: { not: null } },
        select: MARCA_CAMPOS,
        orderBy: [{ fecha: "asc" }, { id: "asc" }],
        take: p.max ?? 50000,
    })) as MarcaDia[];
}

/** Marcas SIN entrada digitada de un rango de días (`hasta` EXCLUSIVO). Es lo que revisa la regla «Puesto no cubierto» (#234). */
export async function marcasSinEntrada(db: Db, p: { desde: string; hasta: string; max?: number }): Promise<MarcaDia[]> {
    return (await db.c_marca_dia.findMany({
        where: { fecha: { gte: dia(p.desde), lt: dia(p.hasta) }, hora_entrada_digitada: null },
        select: MARCA_CAMPOS,
        orderBy: [{ fecha: "asc" }, { id: "asc" }],
        take: p.max ?? 20000,
    })) as MarcaDia[];
}

type DbPlanillas = { m_puesto_no_cubierto: { findMany: (args?: any) => Promise<any[]> }; m_refuerzo: { findMany: (args?: any) => Promise<any[]> } };

/** Ids de esas marcas que Planillas registró como «puesto no cubierto» (`m_puesto_no_cubierto`, sin borrar). */
export async function marcasRegistradasComoNoCubiertas(db: DbPlanillas, marcaIds: number[]): Promise<Set<number>> {
    const out = new Set<number>();
    for (let i = 0; i < marcaIds.length; i += 1000) {
        const rows = await db.m_puesto_no_cubierto.findMany({ where: { marcaDia_id: { in: marcaIds.slice(i, i + 1000) }, deleted_at: null }, select: { marcaDia_id: true, deleted_at: true } });
        for (const r of rows) if (r.marcaDia_id != null && r.deleted_at == null) out.add(Number(r.marcaDia_id));
    }
    return out;
}

/** Ids de esas marcas que tienen un refuerzo (`m_refuerzo`): alguien cubrió el turno. */
export async function marcasConRefuerzo(db: DbPlanillas, marcaIds: number[]): Promise<Set<number>> {
    const out = new Set<number>();
    for (let i = 0; i < marcaIds.length; i += 1000) {
        const rows = await db.m_refuerzo.findMany({ where: { marcaDia_id: { in: marcaIds.slice(i, i + 1000) } }, select: { marcaDia_id: true } });
        for (const r of rows) if (r.marcaDia_id != null) out.add(Number(r.marcaDia_id));
    }
    return out;
}
