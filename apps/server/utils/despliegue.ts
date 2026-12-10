/**
 * Qué versión del servidor está corriendo y de dónde salió (para confirmar que producción se despliega desde `production-branch`).
 *
 * Railway define estas variables por sí mismo en cada despliegue hecho desde GitHub; no se configuran a mano. Si el despliegue no vino de GitHub
 * (por ejemplo, subido con la CLI), salen vacías: eso también es información (no se despliega desde una rama).
 */
export type DatosDeDespliegue = {
  /** Rama de la que se desplegó (`RAILWAY_GIT_BRANCH`). */
  rama: string | null;
  /** Commit completo desplegado (`RAILWAY_GIT_COMMIT_SHA`). */
  commit: string | null;
  /** Los primeros 7 caracteres del commit, como los muestra git. */
  commit_corto: string | null;
  /** Ambiente de Railway (`RAILWAY_ENVIRONMENT_NAME`), por ejemplo «production». */
  ambiente: string | null;
  /** Identificador del despliegue en Railway (`RAILWAY_DEPLOYMENT_ID`). */
  despliegue: string | null;
  /** `true` si Railway informó rama y commit (el despliegue salió de un repositorio). */
  desde_repositorio: boolean;
};

const limpio = (v: string | undefined): string | null => {
  const s = String(v ?? "").trim();
  return s ? s : null;
};

export function datosDeDespliegue(env: Record<string, string | undefined> = process.env): DatosDeDespliegue {
  const commit = limpio(env.RAILWAY_GIT_COMMIT_SHA);
  const rama = limpio(env.RAILWAY_GIT_BRANCH);
  return {
    rama,
    commit,
    commit_corto: commit ? commit.slice(0, 7) : null,
    ambiente: limpio(env.RAILWAY_ENVIRONMENT_NAME),
    despliegue: limpio(env.RAILWAY_DEPLOYMENT_ID),
    desde_repositorio: Boolean(rama && commit),
  };
}
