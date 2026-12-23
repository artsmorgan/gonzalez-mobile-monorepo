import React, { useState } from 'react';
import { View } from 'react-native';
import { ManualImageViewer } from './ManualFilePreview';

/** Imagen que se adapta al ancho de su contenedor (con un margen) y nunca se sale de él. */
export default function ImagenAdaptable({ uri, margen = 16 }: { uri: string; margen?: number }) {
  const [ancho, setAncho] = useState(0);
  return (
    <View style={{ width: '100%', overflow: 'hidden' }} onLayout={(e) => setAncho(Math.max(0, Math.floor(e.nativeEvent.layout.width) - margen))}>
      {ancho > 0 ? <ManualImageViewer imageUrl={uri} maxWidth={ancho} /> : null}
    </View>
  );
}
