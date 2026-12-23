/**
 * Qué tablas son de Planillas y cuáles de la app (#242). El criterio es `docs/schema-original.txt`: el esquema de la base de Planillas tal como era antes de
 * que la app agregara tablas. Todo modelo del esquema del servidor que NO está ahí es de la app.
 */
export function nombresDeModelos(esquema: string): string[] {
    return [...esquema.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]!).sort();
}

export function clasificarTablas(esquemaOriginal: string, esquemaServidor: string): { planillas: string[]; app: string[]; planillasAusentes: string[] } {
    const original = new Set(nombresDeModelos(esquemaOriginal));
    const servidor = nombresDeModelos(esquemaServidor);
    return {
        planillas: servidor.filter((n) => original.has(n)),
        app: servidor.filter((n) => !original.has(n)),
        planillasAusentes: [...original].filter((n) => !servidor.includes(n)).sort(),
    };
}

/** El texto versionado de `docs/tablas-planillas-vs-app.md`. */
export function documentoDeTablas(c: { planillas: string[]; app: string[] }): string {
    return [
        "# Tablas de Planillas y tablas de la app (#242)",
        "",
        "Generado por `node --import tsx scripts/tablasPlanillasVsApp.mjs` a partir de `docs/schema-original.txt` (criterio) y `app/prisma/schema.prisma`. No se edita a mano: `utils/tablasPorOrigen.test.ts` falla si deja de coincidir.",
        "",
        `- **De Planillas:** ${c.planillas.length} tablas. La app solo las lee (y escribe las pocas que Planillas permite). Se alcanzarán por Guardify.`,
        `- **De la app:** ${c.app.length} tablas. Son de MonitoreApp y viven en su propia base.`,
        "",
        `## De la app (${c.app.length})`,
        "",
        ...c.app.map((n) => `- ${n}`),
        "",
        `## De Planillas (${c.planillas.length})`,
        "",
        ...c.planillas.map((n) => `- ${n}`),
        "",
    ].join("\n");
}
