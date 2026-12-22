// El almacenamiento interno de la app se llenaba y las marcas no se podían guardar. Este plugin repite, en un `prebuild`, los dos ajustes que ya
// están en la carpeta `android/`: tope de AsyncStorage de 50 MB (por defecto 6) y filas de más de 2 MB legibles (fotos que quedaron pendientes).
const { withGradleProperties, withMainApplication } = require("@expo/config-plugins");

const CLAVE = "AsyncStorage_db_size_in_MB";
const MARCA = "sCursorWindowSize";

const CODIGO = `    // Permite leer filas de AsyncStorage de más de 2 MB (pendientes guardados con fotos por versiones anteriores).
    try {
      val campo = android.database.CursorWindow::class.java.getDeclaredField("${MARCA}")
      campo.isAccessible = true
      campo.set(null, 30 * 1024 * 1024)
    } catch (e: Exception) {
      android.util.Log.w("MonitoreApp", "No se pudo ampliar CursorWindow", e)
    }
`;

function withAndroidAlmacenamiento(config) {
  config = withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter((p) => !(p.type === "property" && p.key === CLAVE));
    cfg.modResults.push({ type: "property", key: CLAVE, value: "50" });
    return cfg;
  });
  return withMainApplication(config, (cfg) => {
    if (!cfg.modResults.contents.includes(MARCA)) {
      cfg.modResults.contents = cfg.modResults.contents.replace(/( *)super\.onCreate\(\)\r?\n/, (linea) => linea + CODIGO);
    }
    return cfg;
  });
}

module.exports = withAndroidAlmacenamiento;
