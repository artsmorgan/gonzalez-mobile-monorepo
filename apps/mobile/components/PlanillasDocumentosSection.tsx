import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { ThemedText } from './ThemedText';
import { ThemedView } from './ThemedView';
import RecordAudioButton from './RecordAudioButton';
import PlanillasDocsLoginModal from './PlanillasDocsLoginModal';
import { ManualAudioPlayer, ManualVideoPlayer } from './ManualFilePreview';
import ImagenAdaptable from './ImagenAdaptable';
import { deleteFile, saveFile, type StoredFileType } from '@/hooks/fileStorage';
import { descargarArchivoDocumento, fetchDocumentosEmpleado, tokenPlanillasDocsVigente } from '@/hooks/planillasDocumentos';
import {
  accionesDisponibles,
  agregarCambio,
  archivosLocalesDe,
  camposVisibles,
  quitarCambiosDeDocumento,
  resumenDeCambios,
  tipoDeArchivo,
  tituloDelDocumento,
  vistaDelDocumento,
  type AccionDoc,
  type ArchivoDoc,
  type ArchivoLocalDoc,
  type CambioDoc,
  type DocPlanillas,
  type DocSnapshot,
  instantaneaDeDocumentos,
} from '@/hooks/planillasDocumentosLogic';

/** Estado de la sección dentro del formulario del checklist (se guarda en el borrador y viaja en la acción). */
export type DocumentosPlanillasState = { abierta: boolean; empleadoId: number | null; cambios: CambioDoc[]; /** Lo que se muestra en pantalla (documentos con los cambios aplicados): se guarda en la evaluación. */ documentos?: DocSnapshot[] };
export const DOCUMENTOS_PLANILLAS_VACIO: DocumentosPlanillasState = { abierta: false, empleadoId: null, cambios: [] };

const PREFIJO_ARCHIVO = 'planillas_doc';
const AVISO_CAMBIO = 'El cambio quedó guardado en el dispositivo y se enviará a Planillas cuando guardes el checklist.';

type Props = {
  /** Empleado seleccionado en el checklist (su id es el de Planillas). */
  empleadoId: number | null;
  value: DocumentosPlanillasState;
  onChange: (next: DocumentosPlanillasState) => void;
  refreshAccessToken: () => Promise<boolean>;
  logout: () => Promise<unknown>;
};

const fechaAStr = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const strAFecha = (s: string | null): Date => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
};
const tipoGuardado = (mime: string): StoredFileType => (mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'text');

export default function PlanillasDocumentosSection({ empleadoId, value, onChange, refreshAccessToken, logout }: Props) {
  const [docs, setDocs] = useState<DocPlanillas[]>([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginVisible, setLoginVisible] = useState(false);
  const loginResolver = useRef<((ok: boolean) => void) | null>(null);
  const [editando, setEditando] = useState<DocPlanillas | null>(null);
  const [motivoPara, setMotivoPara] = useState<{ doc: DocPlanillas; accion: 'rechazar' | 'anular' } | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  /** Pide las credenciales en la ventana flotante y espera el resultado. */
  const pedirLogin = useCallback(
    () => new Promise<boolean>((resolve) => {
      loginResolver.current = resolve;
      setLoginVisible(true);
    }),
    [],
  );
  const cerrarLogin = (ok: boolean) => {
    setLoginVisible(false);
    loginResolver.current?.(ok);
    loginResolver.current = null;
  };

  /** Verifica que el token especial siga vigente; si no, pide ingresar otra vez. */
  const asegurarToken = useCallback(async (): Promise<string | null> => {
    const t = await tokenPlanillasDocsVigente();
    if (t) return t;
    const ok = await pedirLogin();
    return ok ? await tokenPlanillasDocsVigente() : null;
  }, [pedirLogin]);

  const cargarDocumentos = useCallback(
    async (id: number) => {
      setCargando(true);
      setError(null);
      try {
        const token = await asegurarToken();
        if (!token) {
          setDocs([]);
          setError('Ingresa tus credenciales de Planillas para ver los documentos.');
          return;
        }
        const r = await fetchDocumentosEmpleado({ empleadoId: id, token, refreshAccessToken, logout });
        if (!r.ok) {
          setDocs([]);
          setError(r.tokenVencido ? 'El acceso a Planillas venció. Ingresa de nuevo.' : r.message);
          return;
        }
        setDocs(r.documentos);
      } finally {
        setCargando(false);
      }
    },
    [asegurarToken, refreshAccessToken, logout],
  );

  /** Anula los cambios: borra los archivos guardados en el dispositivo y deja la cola vacía. */
  const descartarCambios = useCallback(async (cambios: readonly CambioDoc[]) => {
    await Promise.all(archivosLocalesDe(cambios).map((n) => deleteFile(n).catch(() => {})));
  }, []);

  // Cambia el empleado: se recargan los documentos y los cambios hechos al anterior quedan anulados.
  useEffect(() => {
    const v = valueRef.current;
    if (!v.abierta) return;
    if (v.empleadoId != null && empleadoId != null && v.empleadoId !== empleadoId) {
      void descartarCambios(v.cambios);
      onChange({ abierta: true, empleadoId, cambios: [], documentos: [] });
    }
    if (empleadoId) void cargarDocumentos(empleadoId);
    else setDocs([]);
    // Solo cuando cambia el empleado o se abre la sección.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empleadoId, value.abierta]);

  // Mantiene en el estado del checklist lo que se ve en pantalla (documentos + cambios aplicados) para guardarlo en la evaluación.
  useEffect(() => {
    const v = valueRef.current;
    if (!v.abierta || cargando) return;
    const instantanea = instantaneaDeDocumentos(docs, v.cambios);
    if (JSON.stringify(instantanea) === JSON.stringify(v.documentos ?? [])) return;
    onChange({ ...v, documentos: instantanea });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, value.cambios, value.abierta, cargando]);

  const abrir = async () => {
    const token = await asegurarToken();
    if (!token) return;
    onChange({ ...value, abierta: true, empleadoId, cambios: value.cambios });
  };

  const deshacer = () => {
    Alert.alert('Deshacer cambios', 'Se eliminarán todos los cambios hechos a los documentos (y los archivos guardados) y la sección volverá a ocultarse. ¿Continuar?', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Deshacer',
        style: 'destructive',
        onPress: async () => {
          await descartarCambios(value.cambios);
          setDocs([]);
          onChange(DOCUMENTOS_PLANILLAS_VACIO);
        },
      },
    ]);
  };

  const registrar = (cambio: CambioDoc) => {
    onChange({ ...value, abierta: true, empleadoId, cambios: agregarCambio(value.cambios, cambio) });
    Alert.alert('Cambio registrado', AVISO_CAMBIO);
  };

  const pedirAccion = async (doc: DocPlanillas, accion: AccionDoc) => {
    if (!(await asegurarToken())) return;
    if (accion === 'rechazar' || accion === 'anular') {
      setMotivoPara({ doc, accion });
      return;
    }
    const texto = { validar: 'validar', fijar: 'fijar', liberar: 'liberar' }[accion];
    Alert.alert('Confirmar', `¿Seguro que quieres ${texto} este documento?`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sí, continuar', onPress: () => registrar({ tipo: accion, documentoId: doc.id }) },
    ]);
  };

  const confirmarMotivo = (motivo: string) => {
    const m = motivoPara;
    if (!m) return;
    setMotivoPara(null);
    Alert.alert('Confirmar', `¿Seguro que quieres ${m.accion === 'rechazar' ? 'rechazar' : 'anular'} este documento?`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sí, continuar', onPress: () => registrar({ tipo: m.accion, documentoId: m.doc.id, motivo }) },
    ]);
  };

  const abrirEdicion = async (doc: DocPlanillas) => {
    if (!(await asegurarToken())) return;
    setEditando(doc);
  };

  const guardarEdicion = (cambio: CambioDoc | null) => {
    const doc = editando;
    setEditando(null);
    if (!doc) return;
    if (!cambio) {
      // Sin datos nuevos: se quita la edición pendiente, si la había (y sus archivos).
      const previos = value.cambios.filter((c) => c.documentoId === doc.id && c.tipo === 'editar');
      if (previos.length) {
        void descartarCambios(previos);
        onChange({ ...value, abierta: true, empleadoId, cambios: value.cambios.filter((c) => !(c.documentoId === doc.id && c.tipo === 'editar')) });
      }
      return;
    }
    // Los archivos de la edición anterior que ya no están se borran.
    const previo = value.cambios.find((c) => c.documentoId === doc.id && c.tipo === 'editar');
    if (previo && previo.tipo === 'editar' && cambio.tipo === 'editar') {
      const siguen = new Set(cambio.archivos.map((a) => a.storedFileName));
      void Promise.all(previo.archivos.filter((a) => !siguen.has(a.storedFileName)).map((a) => deleteFile(a.storedFileName).catch(() => {})));
    }
    registrar(cambio);
  };

  const hayCambios = value.cambios.length > 0;

  if (!value.abierta) {
    return (
      <ThemedView style={styles.card}>
        <ThemedText style={styles.titulo}>Documentos del empleado (Planillas)</ThemedText>
        <ThemedText style={styles.aviso}>Para visualizar los documentos del usuario, ingresa tu usuario y contraseña del sistema de planillas (No aquel que usaste para ingresar a la aplicación).</ThemedText>
        {hayCambios ? <ThemedText style={styles.pendiente}>{resumenDeCambios(value.cambios)}. Ingresa para verlos.</ThemedText> : null}
        <TouchableOpacity style={styles.botonPrimario} onPress={() => void abrir()} accessibilityRole="button">
          <ThemedText style={styles.botonPrimarioTexto}>Ingresar</ThemedText>
        </TouchableOpacity>
        <PlanillasDocsLoginModal visible={loginVisible} refreshAccessToken={refreshAccessToken} logout={logout} onSuccess={() => cerrarLogin(true)} onDismiss={() => cerrarLogin(false)} />
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.card}>
      <View style={styles.encabezado}>
        <ThemedText style={styles.titulo}>Documentos del empleado (Planillas)</ThemedText>
        <TouchableOpacity style={styles.botonSecundario} onPress={deshacer} accessibilityRole="button">
          <Ionicons name="arrow-undo" size={16} color="#B71C1C" />
          <ThemedText style={styles.botonPeligroTexto}>Deshacer cambios</ThemedText>
        </TouchableOpacity>
      </View>
      <ThemedText style={hayCambios ? styles.pendiente : styles.nota}>
        {hayCambios ? `${resumenDeCambios(value.cambios)}: se enviarán a Planillas al guardar el checklist.` : 'Los cambios se guardan en el dispositivo y se envían a Planillas al guardar el checklist.'}
      </ThemedText>

      {!empleadoId ? <ThemedText style={styles.nota}>Selecciona un empleado para ver sus documentos.</ThemedText> : null}
      {cargando ? <ActivityIndicator style={{ marginVertical: 16 }} color="#007AFF" /> : null}
      {error ? (
        <View>
          <ThemedText style={styles.error}>{error}</ThemedText>
          {empleadoId ? (
            <TouchableOpacity style={styles.botonSecundario} onPress={() => void cargarDocumentos(empleadoId)}>
              <ThemedText style={styles.botonSecundarioTexto}>Reintentar</ThemedText>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
      {!cargando && !error && empleadoId && docs.length === 0 ? <ThemedText style={styles.nota}>El empleado no tiene documentos.</ThemedText> : null}

      {docs.map((doc) => (
        <DocumentoCard
          key={doc.id}
          doc={doc}
          cambios={value.cambios}
          empleadoId={empleadoId!}
          refreshAccessToken={refreshAccessToken}
          logout={logout}
          obtenerToken={asegurarToken}
          onEditar={() => void abrirEdicion(doc)}
          onAccion={(a) => void pedirAccion(doc, a)}
          onQuitarCambios={() => {
            const propios = value.cambios.filter((c) => c.documentoId === doc.id);
            void descartarCambios(propios);
            onChange({ abierta: true, empleadoId, cambios: quitarCambiosDeDocumento(value.cambios, doc.id) });
          }}
        />
      ))}

      <EdicionModal
        doc={editando}
        previo={editando ? ((value.cambios.find((c) => c.documentoId === editando.id && c.tipo === 'editar') as Extract<CambioDoc, { tipo: 'editar' }> | undefined) ?? null) : null}
        onCancel={() => setEditando(null)}
        onGuardar={guardarEdicion}
      />
      <MotivoModal visible={!!motivoPara} titulo={motivoPara?.accion === 'rechazar' ? 'Motivo del rechazo' : 'Motivo de la anulación'} onCancel={() => setMotivoPara(null)} onAceptar={confirmarMotivo} />
      <PlanillasDocsLoginModal visible={loginVisible} refreshAccessToken={refreshAccessToken} logout={logout} onSuccess={() => cerrarLogin(true)} onDismiss={() => cerrarLogin(false)} />
    </ThemedView>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------

function DocumentoCard({
  doc, cambios, empleadoId, refreshAccessToken, logout, obtenerToken, onEditar, onAccion, onQuitarCambios,
}: {
  doc: DocPlanillas;
  cambios: CambioDoc[];
  empleadoId: number;
  refreshAccessToken: () => Promise<boolean>;
  logout: () => Promise<unknown>;
  obtenerToken: () => Promise<string | null>;
  onEditar: () => void;
  onAccion: (a: AccionDoc) => void;
  onQuitarCambios: () => void;
}) {
  const vista = useMemo(() => vistaDelDocumento(doc, cambios), [doc, cambios]);
  const titulo = tituloDelDocumento(vista);
  const acciones = accionesDisponibles(vista);
  const anulado = !vista.activo && vista.anulado != null;
  const ETIQUETAS: Record<AccionDoc, string> = { validar: 'Validar', rechazar: 'Rechazar', fijar: 'Fijar', liberar: 'Liberar', anular: 'Anular' };
  const ICONOS_ACCION: Record<AccionDoc, React.ComponentProps<typeof Ionicons>['name']> = { validar: 'checkmark-circle-outline', rechazar: 'close-circle-outline', fijar: 'lock-closed-outline', liberar: 'lock-open-outline', anular: 'ban-outline' };

  return (
    <View style={styles.doc}>
      <ThemedText style={styles.docTitulo}>{titulo.tipo}</ThemedText>
      {titulo.subtipos.map((s, i) => <ThemedText key={`${s}-${i}`} style={styles.docSubtipo}>{s}</ThemedText>)}
      {camposVisibles(vista).map((c) => (
        <View key={c.etiqueta} style={styles.campo}>
          <ThemedText style={styles.campoEtiqueta}>{c.etiqueta}</ThemedText>
          <ThemedText style={styles.campoValor}>{c.valor}</ThemedText>
        </View>
      ))}

      {vista.archivos.length > 0 ? <ThemedText style={styles.campoEtiqueta}>Archivos</ThemedText> : null}
      {vista.archivos.map((a) => (
        <ArchivoDocumento key={a.id} archivo={a} documentoId={doc.id} empleadoId={empleadoId} refreshAccessToken={refreshAccessToken} logout={logout} obtenerToken={obtenerToken} />
      ))}
      {vista.archivosNuevos.length > 0 ? (
        <ThemedText style={styles.pendiente}>{`Archivos por enviar: ${vista.archivosNuevos.map((a) => a.nombre).join(', ')}`}</ThemedText>
      ) : null}

      {vista.pendientes.length > 0 ? (
        <View style={styles.pendienteBox}>
          <ThemedText style={styles.pendiente}>Pendiente de enviar: {vista.pendientes.join(', ')}</ThemedText>
          <TouchableOpacity onPress={onQuitarCambios} accessibilityLabel="Quitar los cambios de este documento">
            <ThemedText style={styles.enlace}>Quitar cambios de este documento</ThemedText>
          </TouchableOpacity>
        </View>
      ) : null}

      {!anulado ? (
        <View style={styles.botones}>
          <TouchableOpacity style={styles.botonIcono} onPress={onEditar} accessibilityRole="button" accessibilityLabel="Editar">
            <Ionicons name="create-outline" size={20} color="#007AFF" />
          </TouchableOpacity>
          {acciones.map((a) => (
            <TouchableOpacity key={a} style={styles.botonIcono} onPress={() => onAccion(a)} accessibilityRole="button" accessibilityLabel={ETIQUETAS[a]}>
              <Ionicons name={ICONOS_ACCION[a]} size={20} color={a === 'rechazar' || a === 'anular' ? '#B71C1C' : '#007AFF'} />
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Un archivo del documento: se descarga y se muestra con el visor que le toca (imagen, video, audio) o con un botón de descarga (texto y demás). */
function ArchivoDocumento({ archivo, documentoId, empleadoId, refreshAccessToken, logout, obtenerToken }: { archivo: ArchivoDoc; documentoId: number; empleadoId: number; refreshAccessToken: () => Promise<boolean>; logout: () => Promise<unknown>; obtenerToken: () => Promise<string | null> }) {
  const [uri, setUri] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [fallo, setFallo] = useState<string | null>(null);
  const tipo = tipoDeArchivo(archivo.mime, archivo.nombre);

  const descargar = useCallback(async () => {
    setCargando(true);
    setFallo(null);
    const token = await obtenerToken();
    if (!token) {
      setFallo('Ingresa a Planillas para ver el archivo.');
      setCargando(false);
      return;
    }
    const r = await descargarArchivoDocumento({ empleadoId, documentoId, archivoId: archivo.id, nombre: archivo.nombre, token, refreshAccessToken, logout });
    if (r.ok) setUri(r.uri);
    else setFallo(r.message);
    setCargando(false);
  }, [archivo.id, archivo.nombre, documentoId, empleadoId, logout, obtenerToken, refreshAccessToken]);

  useEffect(() => {
    void descargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archivo.id]);

  const guardar = async () => {
    if (!uri) return;
    try {
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: archivo.mime || undefined, dialogTitle: archivo.nombre });
      else Alert.alert('Archivo descargado', `El archivo ya está en el dispositivo: ${archivo.nombre}`);
    } catch (e) {
      Alert.alert('Error', 'No se pudo guardar el archivo en el dispositivo.');
    }
  };

  return (
    <View style={styles.archivo}>
      <ThemedText style={styles.archivoNombre}>{archivo.nombre}</ThemedText>
      {cargando ? <ActivityIndicator color="#007AFF" /> : null}
      {fallo ? (
        <View>
          <ThemedText style={styles.error}>{fallo}</ThemedText>
          <TouchableOpacity onPress={() => void descargar()}><ThemedText style={styles.enlace}>Reintentar</ThemedText></TouchableOpacity>
        </View>
      ) : null}
      {uri && tipo === 'image' ? <ImagenAdaptable uri={uri} /> : null}
      {uri && tipo === 'video' ? <ManualVideoPlayer sourceUrl={uri} /> : null}
      {uri && tipo === 'audio' ? <ManualAudioPlayer sourceUrl={uri} label={archivo.nombre} /> : null}
      {uri && tipo === 'archivo' ? (
        <TouchableOpacity style={styles.botonSecundario} onPress={() => void guardar()} accessibilityRole="button">
          <Ionicons name="download-outline" size={16} color="#007AFF" />
          <ThemedText style={styles.botonSecundarioTexto}>Descargar</ThemedText>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

function MotivoModal({ visible, titulo, onCancel, onAceptar }: { visible: boolean; titulo: string; onCancel: () => void; onAceptar: (motivo: string) => void }) {
  const [motivo, setMotivo] = useState('');
  useEffect(() => { if (!visible) setMotivo(''); }, [visible]);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <ThemedView style={styles.modalTarjeta}>
          <View style={styles.modalEncabezado}>
            <ThemedText style={[styles.modalTitulo, { flex: 1 }]}>{titulo}</ThemedText>
            <TouchableOpacity onPress={onCancel} style={styles.modalCerrar} accessibilityLabel="Cerrar"><Ionicons name="close" size={22} color="#000" /></TouchableOpacity>
          </View>
          <View style={styles.modalCuerpoContenido}>
            <ThemedText style={styles.etiqueta}>Motivo</ThemedText>
            <TextInput style={[styles.campoTexto, { minHeight: 100, textAlignVertical: 'top' }]} value={motivo} onChangeText={setMotivo} placeholder="Escribe el motivo" placeholderTextColor="#999" multiline />
          </View>
          <View style={styles.modalPie}>
            <TouchableOpacity style={[styles.modalBotonPrimario, !motivo.trim() && { opacity: 0.5 }]} disabled={!motivo.trim()} onPress={() => onAceptar(motivo.trim())}><ThemedText style={styles.modalBotonTexto}>Aceptar</ThemedText></TouchableOpacity>
            <TouchableOpacity style={[styles.modalBotonPrimario, { backgroundColor: '#6c757d' }]} onPress={onCancel}><ThemedText style={styles.modalBotonTexto}>Cancelar</ThemedText></TouchableOpacity>
          </View>
        </ThemedView>
      </View>
    </Modal>
  );
}

/** Formulario flotante de edición: fechas, número, observaciones y archivos (fotos, videos, audios, documentos; cámara y micrófono). */
function EdicionModal({ doc, previo, onCancel, onGuardar }: { doc: DocPlanillas | null; previo: Extract<CambioDoc, { tipo: 'editar' }> | null; onCancel: () => void; onGuardar: (c: CambioDoc | null) => void }) {
  const [emision, setEmision] = useState<string | null>(null);
  const [vence, setVence] = useState<string | null>(null);
  const [numero, setNumero] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [archivos, setArchivos] = useState<ArchivoLocalDoc[]>([]);
  const [picker, setPicker] = useState<'emision' | 'vence' | null>(null);
  const [camaraVisible, setCamaraVisible] = useState(false);
  const [permisoCamara, pedirPermisoCamara] = useCameraPermissions();
  const camaraRef = useRef<CameraView | null>(null);
  // Archivos agregados en esta sesión de edición (si se cancela, se borran).
  const nuevosRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!doc) return;
    setEmision(previo?.emision ?? doc.emision);
    setVence(previo?.vence ?? doc.vence);
    setNumero(previo?.numero ?? doc.numero ?? '');
    setObservaciones(previo?.observaciones ?? '');
    setArchivos(previo?.archivos ?? []);
    nuevosRef.current = new Set();
  }, [doc, previo]);

  const agregar = async (asset: { uri: string; name?: string; mimeType?: string }) => {
    try {
      const nombre = asset.name || `archivo_${Date.now()}`;
      const ext = (nombre.includes('.') ? nombre.split('.').pop() : (asset.mimeType?.split('/').pop() ?? 'dat')) || 'dat';
      const mime = asset.mimeType || 'application/octet-stream';
      const stem = nombre.includes('.') ? nombre.slice(0, nombre.lastIndexOf('.')) : nombre;
      const stored = await saveFile({ uri: asset.uri, originalName: stem || 'archivo', extension: ext, type: tipoGuardado(mime), prefix: PREFIJO_ARCHIVO });
      nuevosRef.current.add(stored);
      setArchivos((p) => [...p, { nombre, extension: ext, mime, storedFileName: stored }]);
    } catch (e) {
      console.error('Error agregando archivo de documento:', e);
      Alert.alert('Error', 'No se pudo agregar el archivo.');
    }
  };

  const elegirArchivo = async () => {
    try {
      const r = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: false, copyToCacheDirectory: true });
      if (r.canceled || !r.assets?.length) return;
      const a = r.assets[0];
      await agregar({ uri: a.uri, name: a.name, mimeType: a.mimeType });
    } catch {
      Alert.alert('Error', 'No se pudo seleccionar el archivo.');
    }
  };

  const abrirCamara = async () => {
    if (!permisoCamara?.granted) {
      const r = await pedirPermisoCamara();
      if (!r.granted) {
        Alert.alert('Permiso requerido', 'Activa el permiso de la cámara para tomar fotos.');
        return;
      }
    }
    setCamaraVisible(true);
  };

  const tomarFoto = async () => {
    try {
      const foto = await camaraRef.current?.takePictureAsync({ quality: 0.7 });
      setCamaraVisible(false);
      if (foto?.uri) await agregar({ uri: foto.uri, name: `foto_${Date.now()}.jpg`, mimeType: 'image/jpeg' });
    } catch {
      setCamaraVisible(false);
      Alert.alert('Error', 'No se pudo tomar la foto.');
    }
  };

  const quitarArchivo = (a: ArchivoLocalDoc) => {
    setArchivos((p) => p.filter((x) => x.storedFileName !== a.storedFileName));
    // Un archivo agregado en esta edición se borra ya; uno de una edición anterior se borra al guardar.
    if (nuevosRef.current.has(a.storedFileName)) {
      nuevosRef.current.delete(a.storedFileName);
      void deleteFile(a.storedFileName).catch(() => {});
    }
  };

  const cancelar = () => {
    // Lo agregado en esta sesión no se conserva.
    void Promise.all([...nuevosRef.current].map((n) => deleteFile(n).catch(() => {})));
    nuevosRef.current = new Set();
    onCancel();
  };

  const guardar = () => {
    if (!doc) return;
    if (emision && vence && vence < emision) {
      Alert.alert('Fechas inválidas', 'La fecha de vencimiento no puede ser anterior a la de emisión.');
      return;
    }
    const sinCambios = emision === doc.emision && vence === doc.vence && numero.trim() === String(doc.numero ?? '') && !observaciones.trim() && archivos.length === 0;
    nuevosRef.current = new Set();
    if (sinCambios) {
      onGuardar(null);
      return;
    }
    onGuardar({ tipo: 'editar', documentoId: doc.id, emision, vence, numero: numero.trim() || null, observaciones: observaciones.trim() || null, archivos });
  };

  if (!doc) return null;
  const titulo = tituloDelDocumento(doc);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={cancelar}>
      <View style={styles.backdrop}>
        <ThemedView style={styles.modalTarjeta}>
          <View style={styles.modalEncabezado}>
            <View style={{ flex: 1 }}>
              <ThemedText style={styles.modalTitulo}>Editar documento</ThemedText>
              <ThemedText style={styles.modalSubtitulo} numberOfLines={2}>{[titulo.tipo, ...titulo.subtipos].filter(Boolean).join(' — ')}</ThemedText>
            </View>
            <TouchableOpacity onPress={cancelar} style={styles.modalCerrar} accessibilityLabel="Cerrar">
              <Ionicons name="close" size={22} color="#000" />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.modalCuerpo} contentContainerStyle={styles.modalCuerpoContenido} keyboardShouldPersistTaps="handled">
            <View style={styles.grupo}>
              <ThemedText style={styles.etiqueta}>Fecha de emisión</ThemedText>
              <View style={styles.fila}>
                <TouchableOpacity style={[styles.campoTexto, styles.campoFecha]} onPress={() => setPicker('emision')}>
                  <Ionicons name="calendar-outline" size={18} color="#007AFF" />
                  <ThemedText style={emision ? styles.campoFechaTexto : styles.campoFechaVacio}>{emision || 'Sin fecha'}</ThemedText>
                </TouchableOpacity>
                {emision ? <TouchableOpacity onPress={() => setEmision(null)}><ThemedText style={styles.enlace}>Quitar</ThemedText></TouchableOpacity> : null}
              </View>
            </View>

            <View style={styles.grupo}>
              <ThemedText style={styles.etiqueta}>Fecha de vencimiento</ThemedText>
              <View style={styles.fila}>
                <TouchableOpacity style={[styles.campoTexto, styles.campoFecha]} onPress={() => setPicker('vence')}>
                  <Ionicons name="calendar-outline" size={18} color="#007AFF" />
                  <ThemedText style={vence ? styles.campoFechaTexto : styles.campoFechaVacio}>{vence || 'Sin fecha'}</ThemedText>
                </TouchableOpacity>
                {vence ? <TouchableOpacity onPress={() => setVence(null)}><ThemedText style={styles.enlace}>Quitar</ThemedText></TouchableOpacity> : null}
              </View>
            </View>
            {picker ? (
              <DateTimePicker
                value={strAFecha(picker === 'emision' ? emision : vence)}
                mode="date"
                display="default"
                onChange={(_e, d) => {
                  const cual = picker;
                  setPicker(null);
                  if (d && cual) (cual === 'emision' ? setEmision : setVence)(fechaAStr(d));
                }}
              />
            ) : null}

            <View style={styles.grupo}>
              <ThemedText style={styles.etiqueta}>Número</ThemedText>
              <TextInput style={styles.campoTexto} value={numero} onChangeText={setNumero} placeholder="Número del documento" placeholderTextColor="#999" />
            </View>

            <View style={styles.grupo}>
              <ThemedText style={styles.etiqueta}>Observaciones</ThemedText>
              <TextInput style={[styles.campoTexto, { minHeight: 90, textAlignVertical: 'top' }]} value={observaciones} onChangeText={setObservaciones} placeholder="Observaciones" placeholderTextColor="#999" multiline />
            </View>

            <View style={styles.grupo}>
              <ThemedText style={styles.etiqueta}>Archivos nuevos</ThemedText>
              {archivos.length === 0 ? <ThemedText style={styles.ayuda}>Aún no hay archivos. Puedes adjuntar fotos, videos, audios o documentos.</ThemedText> : null}
              {archivos.map((a) => (
                <View key={a.storedFileName} style={styles.archivoFila}>
                  <Ionicons name="document-attach-outline" size={18} color="#555" />
                  <ThemedText style={[styles.archivoNombre, { flex: 1 }]} numberOfLines={1}>{a.nombre}</ThemedText>
                  <TouchableOpacity onPress={() => quitarArchivo(a)} accessibilityLabel={`Quitar ${a.nombre}`}><Ionicons name="trash-outline" size={20} color="#FF3B30" /></TouchableOpacity>
                </View>
              ))}
              <View style={styles.accionesArchivo}>
                <TouchableOpacity style={styles.botonArchivo} onPress={() => void elegirArchivo()}><Ionicons name="attach" size={16} color="#007AFF" /><ThemedText style={styles.botonArchivoTexto}>Adjuntar archivo</ThemedText></TouchableOpacity>
                <TouchableOpacity style={styles.botonArchivo} onPress={() => void abrirCamara()}><Ionicons name="camera-outline" size={16} color="#007AFF" /><ThemedText style={styles.botonArchivoTexto}>Tomar foto</ThemedText></TouchableOpacity>
                <RecordAudioButton onRecorded={(uri) => agregar({ uri, name: `grabacion_${Date.now()}.m4a`, mimeType: 'audio/m4a' })} buttonStyle={styles.botonArchivo} textStyle={styles.botonArchivoTexto} />
              </View>
            </View>
          </ScrollView>

          <View style={styles.modalPie}>
            <TouchableOpacity style={styles.modalBotonPrimario} onPress={guardar}><ThemedText style={styles.modalBotonTexto}>Guardar cambios</ThemedText></TouchableOpacity>
            <TouchableOpacity style={[styles.modalBotonPrimario, { backgroundColor: '#6c757d' }]} onPress={cancelar}><ThemedText style={styles.modalBotonTexto}>Cancelar</ThemedText></TouchableOpacity>
          </View>
        </ThemedView>
      </View>

      <Modal visible={camaraVisible} animationType="slide" onRequestClose={() => setCamaraVisible(false)}>
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          <CameraView ref={camaraRef} style={{ flex: 1 }} facing="back" />
          <View style={styles.camaraBarra}>
            <TouchableOpacity style={styles.botonSecundario} onPress={() => setCamaraVisible(false)}><ThemedText style={styles.botonSecundarioTexto}>Cancelar</ThemedText></TouchableOpacity>
            <TouchableOpacity style={styles.botonPrimarioChico} onPress={() => void tomarFoto()}><ThemedText style={styles.botonPrimarioTexto}>Tomar foto</ThemedText></TouchableOpacity>
          </View>
        </View>
      </Modal>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 10, padding: 12, marginVertical: 10, backgroundColor: '#FFFFFF' },
  encabezado: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  titulo: { fontSize: 16, fontWeight: '900', color: '#000', marginBottom: 6 },
  aviso: { fontSize: 14, lineHeight: 20, color: '#333', marginBottom: 12 },
  nota: { fontSize: 13, color: '#555', marginVertical: 6 },
  pendiente: { fontSize: 13, color: '#8A5A00', marginVertical: 6, fontWeight: '600' },
  pendienteBox: { backgroundColor: '#FFF6E0', borderRadius: 8, padding: 8, marginTop: 8 },
  error: { fontSize: 13, color: '#C62828', marginVertical: 6 },
  enlace: { fontSize: 13, color: '#007AFF', fontWeight: '700', marginTop: 4 },
  doc: { borderTopWidth: 1, borderTopColor: '#EEE', paddingTop: 10, marginTop: 10 },
  docTitulo: { fontSize: 15, fontWeight: '800', color: '#000' },
  docSubtipo: { fontSize: 13, color: '#444', marginBottom: 4 },
  campo: { paddingVertical: 2 },
  campoEtiqueta: { fontSize: 14, fontWeight: '700', color: '#000', marginTop: 8 },
  campoValor: { fontSize: 14, fontWeight: '400', color: '#333' },
  archivo: { marginTop: 6 },
  archivoNombre: { fontSize: 13, color: '#222' },
  botones: { flexDirection: 'row', flexWrap: 'nowrap', justifyContent: 'center', alignItems: 'center', gap: 8, marginTop: 10, width: '100%' },
  botonIcono: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F2F2F2', borderRadius: 8, paddingVertical: 10 },
  botonPrimario: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#007AFF', borderRadius: 10, paddingVertical: 12 },
  botonPrimarioChico: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#007AFF', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 14 },
  botonPrimarioTexto: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  botonSecundario: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#F2F2F2', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12 },
  botonSecundarioTexto: { color: '#007AFF', fontSize: 14, fontWeight: '700' },
  botonPeligroTexto: { color: '#B71C1C', fontSize: 14, fontWeight: '700' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 16 },
  modalCard: { width: '100%', maxWidth: 520, alignSelf: 'center', backgroundColor: '#FFFFFF', borderRadius: 12, padding: 14 },
  input: { borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 8, backgroundColor: '#F8F9FA', padding: 12, fontSize: 15, color: '#000', marginTop: 4 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  modalTarjeta: { width: '100%', maxWidth: 520, alignSelf: 'center', backgroundColor: '#FFFFFF', borderRadius: 12, overflow: 'hidden', maxHeight: '92%' },
  modalEncabezado: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#E0E0E0', backgroundColor: '#F8F9FA' },
  modalTitulo: { fontSize: 18, fontWeight: '800', color: '#000' },
  modalSubtitulo: { fontSize: 13, color: '#555', marginTop: 2 },
  modalCerrar: { padding: 6, borderRadius: 18, backgroundColor: '#F2F2F2' },
  modalCuerpo: { flexGrow: 0 },
  modalCuerpoContenido: { padding: 14, paddingBottom: 18 },
  modalPie: { padding: 12, borderTopWidth: 1, borderTopColor: '#E0E0E0', backgroundColor: '#FAFAFA', gap: 8 },
  modalBotonPrimario: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#007AFF', borderRadius: 10, paddingVertical: 12 },
  modalBotonTexto: { color: '#FFFFFF', fontSize: 14, fontWeight: '900', textAlign: 'center' },
  grupo: { marginBottom: 14 },
  etiqueta: { fontSize: 14, fontWeight: '600', color: '#333', marginBottom: 6 },
  ayuda: { fontSize: 12, color: '#666', lineHeight: 18, marginBottom: 6 },
  campoTexto: { borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 8, padding: 12, backgroundColor: '#FFFFFF', fontSize: 15, color: '#000' },
  campoFecha: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  campoFechaTexto: { fontSize: 15, color: '#000' },
  campoFechaVacio: { fontSize: 15, color: '#999' },
  archivoFila: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 8, backgroundColor: '#F8F9FA', marginBottom: 6 },
  accionesArchivo: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 6 },
  botonArchivo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: '#007AFF', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: '#FFFFFF' },
  botonArchivoTexto: { color: '#007AFF', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  camaraBarra: { position: 'absolute', bottom: 30, left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-evenly' },
});
