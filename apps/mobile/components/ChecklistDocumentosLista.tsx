import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import * as Sharing from 'expo-sharing';
import { ThemedText } from './ThemedText';
import { ManualAudioPlayer, ManualVideoPlayer } from './ManualFilePreview';
import ImagenAdaptable from './ImagenAdaptable';
import { camposDeDocumentoGuardado, type DocGuardado } from '@/hooks/planillasDocumentosLogic';
import { descargarUrlACache, nombreLocalArchivoChecklist } from '@/hooks/planillasDocumentos';

type Archivo = DocGuardado['archivos'][number];

type Props = {
  documentos: DocGuardado[];
  urlDeArchivo: (a: Archivo) => string;
  refreshAccessToken: () => Promise<boolean>;
  logout: () => Promise<unknown>;
};

/**
 * Documentos del empleado guardados en un checklist (sección «documentos» de la evaluación), para la lista principal del módulo.
 * Los textos siguen el orden de las demás secciones de la lista (título, y debajo «Etiqueta: valor» en una sola línea) y los archivos
 * ocupan todo el ancho, igual que en Incidentes: ícono, nombre y descarga alineados en una fila.
 * Se monta al abrir el colapsable de la evaluación: recién entonces se piden los archivos al servidor (get-image / get-video / get-audio / get-file).
 */
export default function ChecklistDocumentosLista({ documentos, urlDeArchivo, refreshAccessToken, logout }: Props) {
  if (!documentos.length) return <ThemedText style={styles.vacio}>Sin documentos.</ThemedText>;
  return (
    <View>
      {documentos.map((d) => (
        <View key={d.id} style={styles.documento}>
          <ThemedText style={styles.titulo}>{d.tipo?.nombre || 'Documento'}</ThemedText>
          {d.subtipos?.length ? <Linea etiqueta="Subtipos" valor={d.subtipos.map((s) => s.nombre).join(', ')} /> : null}
          {camposDeDocumentoGuardado(d).map((c) => (
            <Linea key={c.etiqueta} etiqueta={c.etiqueta} valor={c.valor} />
          ))}
          {d.cambios?.length ? <Linea etiqueta="Cambios en este checklist" valor={d.cambios.join(', ')} /> : null}
          {d.archivos_planillas?.length ? <Linea etiqueta="Archivos en Planillas" valor={d.archivos_planillas.map((a) => a.nombre).join(', ')} /> : null}
          {d.archivos?.length ? (
            <View style={styles.archivos}>
              <ThemedText style={styles.etiqueta}>Archivos subidos</ThemedText>
              {d.archivos.map((a) => (
                <ArchivoGuardado key={a.name} archivo={a} url={urlDeArchivo(a)} refreshAccessToken={refreshAccessToken} logout={logout} />
              ))}
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function Linea({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <View style={styles.linea}>
      <ThemedText style={styles.etiqueta}>{etiqueta}</ThemedText>
      <ThemedText style={styles.valor}>{valor}</ThemedText>
    </View>
  );
}

function ArchivoGuardado({ archivo, url, refreshAccessToken, logout }: { archivo: Archivo; url: string; refreshAccessToken: () => Promise<boolean>; logout: () => Promise<unknown> }) {
  const [descargando, setDescargando] = useState(false);
  const nombre = archivo.original_name || archivo.name;

  const descargar = useCallback(async () => {
    setDescargando(true);
    try {
      // Se baja al cache de la app solo para verlo o compartirlo: se borra al confirmar o descartar el checklist.
      const r = await descargarUrlACache({ url, nombreLocal: nombreLocalArchivoChecklist(nombre), refreshAccessToken, logout });
      if (!r.ok) {
        Alert.alert('Error', r.message || 'No se pudo descargar el archivo.');
        return;
      }
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(r.uri, { mimeType: archivo.mime || undefined, dialogTitle: nombre });
      else Alert.alert('Archivo descargado', `El archivo ya está en el dispositivo: ${nombre}`);
    } catch {
      Alert.alert('Error', 'No se pudo descargar el archivo.');
    } finally {
      setDescargando(false);
    }
  }, [archivo.mime, logout, nombre, refreshAccessToken, url]);

  useEffect(() => {
    setDescargando(false);
  }, [url]);

  if (!url) {
    return (
      <View style={styles.archivo}>
        <ThemedText style={styles.nombreArchivo} numberOfLines={1}>{nombre}</ThemedText>
        <ThemedText style={styles.vacio}>Archivo no disponible sin conexión.</ThemedText>
      </View>
    );
  }

  return (
    <View style={styles.archivo}>
      {archivo.type === 'image' ? (
        <>
          <ThemedText style={styles.nombreArchivo} numberOfLines={1}>{nombre}</ThemedText>
          <ImagenAdaptable uri={url} />
        </>
      ) : null}
      {archivo.type === 'video' ? (
        <>
          <ThemedText style={styles.nombreArchivo} numberOfLines={1}>{nombre}</ThemedText>
          <ManualVideoPlayer sourceUrl={url} />
        </>
      ) : null}
      {archivo.type === 'audio' ? <ManualAudioPlayer sourceUrl={url} label={nombre} /> : null}
      {archivo.type === 'file' ? (
        <TouchableOpacity style={styles.filaArchivo} onPress={() => void descargar()} disabled={descargando} accessibilityRole="button" accessibilityLabel={`Descargar ${nombre}`}>
          <Ionicons name="document-text-outline" size={20} color="#007AFF" />
          <ThemedText numberOfLines={1} style={styles.textoArchivo}>{nombre}</ThemedText>
          {descargando ? <ActivityIndicator size="small" color="#007AFF" /> : <Ionicons name="download-outline" size={20} color="#007AFF" />}
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  vacio: { fontSize: 13, color: '#8E8E93' },
  documento: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#D1D1D6' },
  titulo: { fontSize: 13, fontWeight: '600', marginBottom: 6, color: '#000000' },
  linea: { marginBottom: 8 },
  etiqueta: { fontSize: 14, fontWeight: '700', color: '#000' },
  valor: { fontSize: 14, fontWeight: '400', color: '#333' },
  archivos: { marginTop: 6 },
  archivo: { marginTop: 8 },
  nombreArchivo: { fontSize: 13, color: '#333', marginBottom: 4 },
  filaArchivo: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 8, backgroundColor: '#fff' },
  textoArchivo: { flex: 1, fontSize: 14, color: '#333' },
});
