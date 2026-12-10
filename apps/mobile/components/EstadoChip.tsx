import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

/** Estado de una solicitud (permiso, mutuo acuerdo): `pendiente`, `aprobado` o `rechazado`. */
export type EstadoSolicitud = 'pendiente' | 'aprobado' | 'rechazado';

const ESTILOS: Record<EstadoSolicitud, { texto: string; fondo: string; color: string }> = {
  pendiente: { texto: 'Pendiente', fondo: '#FFF3CD', color: '#7A5200' },
  aprobado: { texto: 'Aprobado', fondo: '#D4EDDA', color: '#14532D' },
  rechazado: { texto: 'Rechazado', fondo: '#F8D7DA', color: '#7F1D1D' },
};

/** Etiqueta de color para el estado de una solicitud, para que se distinga de un vistazo en la lista. */
export function EstadoChip({ estado }: { estado: EstadoSolicitud }) {
  const e = ESTILOS[estado];
  return (
    <View style={[styles.chip, { backgroundColor: e.fondo, borderColor: e.color }]} accessibilityLabel={`Estado: ${e.texto}`}>
      <Text style={[styles.texto, { color: e.color }]}>{e.texto}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 3, marginBottom: 8 },
  texto: { fontSize: 13, fontWeight: '800', letterSpacing: 0.3 },
});

export default EstadoChip;
