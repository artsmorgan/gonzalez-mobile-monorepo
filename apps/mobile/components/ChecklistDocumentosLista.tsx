import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { ThemedText } from './ThemedText';
import { ManualAudioPlayer, ManualImageViewer, ManualVideoPlayer } from './ManualFilePreview';
import { camposDeDocumentoGuardado, type DocGuardado } from '@/hooks/planillasDocumentosLogic';

type Archivo = DocGuardado['archivos'][number];

/**
 * Documentos del empleado guardados en un checklist (sección «documentos» de la evaluación), para la lista principal del módulo.
 * Se monta al abrir el colapsable de la evaluación: recién entonces se piden los archivos al servidor (get-image / get-video / get-audio / get-file).
 */
export default function ChecklistDocumentosLista({ documentos, urlDeArchivo }: { documentos: DocGuardado[]; urlDeArchivo: (a: Archivo) => string }) {
  if (!documentos.length) return <ThemedText style={styles.vacio}>Sin documentos.</ThemedText>;
  return (
    <View>
      {documentos.map((d) => (
        <View key={d.id} style={styles.documento}>
          <ThemedText style={styles.titulo}>{d.tipo?.nombre || 'Documento'}</ThemedText>
          {d.subtipos?.length ? <ThemedText style={styles.subtipos}>{d.subtipos.map((s) => s.nombre).join(', ')}</ThemedText> : null}
          {camposDeDocumentoGuardado(d).map((c) => (
            <ThemedText key={c.etiqueta} style={styles.linea}>
              <ThemedText style={styles.etiqueta}>{c.etiqueta}: </ThemedText>
              <ThemedText style={styles.valor}>{c.valor}</ThemedText>
            </ThemedText>
          ))}
          {d.cambios?.length ? (
            <ThemedText style={styles.linea}>
              <ThemedText style={styles.etiqueta}>Cambios en este checklist: </ThemedText>
              <ThemedText style={styles.valor}>{d.cambios.join(', ')}</ThemedText>
            </ThemedText>
          ) : null}
          {d.archivos_planillas?.length ? (
            <ThemedText style={styles.linea}>
              <ThemedText style={styles.etiqueta}>Archivos en Planillas: </ThemedText>
              <ThemedText style={styles.valor}>{d.archivos_planillas.map((a) => a.nombre).join(', ')}</ThemedText>
            </ThemedText>
          ) : null}
          {d.archivos?.length ? (
            <View style={styles.archivos}>
              <ThemedText style={styles.etiqueta}>Archivos subidos:</ThemedText>
              {d.archivos.map((a) => (
                <ArchivoGuardado key={a.name} archivo={a} url={urlDeArchivo(a)} />
              ))}
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function ArchivoGuardado({ archivo, url }: { archivo: Archivo; url: string }) {
  const [descargando, setDescargando] = useState(false);
  const [uriLocal, setUriLocal] = useState<string | null>(null);

  const descargar = useCallback(async () => {
    setDescargando(true);
    try {
      const seguro = String(archivo.original_name || archivo.name).replace(/[^a-zA-Z0-9._-]/g, '_');
      const dest = new File(Paths.cache, `checklist_doc_${seguro}`);
      if (!dest.exists) await File.downloadFileAsync(url, dest, { idempotent: true });
      setUriLocal(dest.uri);
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(dest.uri, { mimeType: archivo.mime || undefined, dialogTitle: archivo.original_name });
      else Alert.alert('Archivo descargado', `El archivo ya está en el dispositivo: ${archivo.original_name}`);
    } catch {
      Alert.alert('Error', 'No se pudo descargar el archivo.');
    } finally {
      setDescargando(false);
    }
  }, [archivo, url]);

  useEffect(() => {
    setUriLocal(null);
  }, [url]);

  return (
    <View style={styles.archivo}>
      <ThemedText style={styles.nombreArchivo}>{archivo.original_name || archivo.name}</ThemedText>
      {!url ? <ThemedText style={styles.vacio}>Archivo no disponible sin conexión.</ThemedText> : null}
      {url && archivo.type === 'image' ? <ManualImageViewer imageUrl={url} /> : null}
      {url && archivo.type === 'video' ? <ManualVideoPlayer sourceUrl={url} /> : null}
      {url && archivo.type === 'audio' ? <ManualAudioPlayer sourceUrl={url} label={archivo.original_name} /> : null}
      {url && archivo.type === 'file' ? (
        <TouchableOpacity style={styles.boton} onPress={() => void descargar()} disabled={descargando} accessibilityRole="button">
          {descargando ? <ActivityIndicator size="small" color="#007AFF" /> : <Ionicons name="download-outline" size={16} color="#007AFF" />}
          <ThemedText style={styles.botonTexto}>{uriLocal ? 'Descargar de nuevo' : 'Descargar'}</ThemedText>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  vacio: { fontSize: 13, color: '#8E8E93' },
  documento: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#D1D1D6' },
  titulo: { fontSize: 15, fontWeight: '700', color: '#000' },
  subtipos: { fontSize: 13, color: '#3C3C43', marginBottom: 4 },
  linea: { fontSize: 14, marginTop: 2 },
  etiqueta: { fontSize: 14, fontWeight: '600', color: '#3C3C43' },
  valor: { fontSize: 14, color: '#000' },
  archivos: { marginTop: 8 },
  archivo: { marginTop: 8 },
  nombreArchivo: { fontSize: 13, color: '#3C3C43', marginBottom: 4 },
  boton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: '#007AFF' },
  botonTexto: { color: '#007AFF', fontWeight: '600', fontSize: 14 },
});
