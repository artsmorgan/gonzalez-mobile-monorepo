/**
 * Pide las credenciales del sistema de Planillas desde cualquier parte (por ejemplo, al sincronizar un checklist guardado sin conexión).
 * Un anfitrión (`PlanillasDocsPromptHost`, montado una sola vez en la raíz de la app) muestra la ventana; quien llama espera el resultado.
 * Sin anfitrión, o si la persona cierra la ventana, el resultado es `false` y la acción pendiente se conserva.
 */
type Host = { abrir: () => Promise<boolean> };
let host: Host | null = null;
let enCurso: Promise<boolean> | null = null;

export function registrarHostPlanillasDocs(h: Host | null): void {
  host = h;
}

export function pedirAccesoPlanillasDocs(): Promise<boolean> {
  if (!host) return Promise.resolve(false);
  if (enCurso) return enCurso; // una sola ventana aunque varias acciones la pidan
  enCurso = host.abrir().catch(() => false).finally(() => { enCurso = null; });
  return enCurso;
}
