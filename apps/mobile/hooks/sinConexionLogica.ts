/** Cuándo se bloquea la app por falta de conexión. Sin dependencias: se prueba en Node. */

export type EstadoDeRed = { isConnected?: boolean | null; isInternetReachable?: boolean | null };

/** Solo un «no» explícito cuenta: mientras el sistema no sabe, no se avisa. */
export function sinInternet(red: EstadoDeRed): boolean {
  return red.isConnected === false || red.isInternetReachable === false;
}

/** Sin sesión no se puede trabajar sin conexión: no hay cómo ingresar. Con la sesión iniciada la app sigue funcionando. */
export function debeAvisarSinConexion(p: { cargandoSesion: boolean; conSesion: boolean; sinInternet: boolean }): boolean {
  return !p.cargandoSesion && !p.conSesion && p.sinInternet;
}
