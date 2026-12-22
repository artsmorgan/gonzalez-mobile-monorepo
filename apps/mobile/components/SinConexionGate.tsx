import React, { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Modal, StyleSheet, Text, View } from 'react-native';
import * as Network from 'expo-network';
import { debeAvisarSinConexion, sinInternet } from '@/hooks/sinConexionLogica';

type Props = {
  /** Todavía se está leyendo la sesión guardada. */
  cargandoSesion: boolean;
  /** Hay una persona con sesión iniciada en la app. */
  isAuthenticated: boolean;
};

/** Cada cuánto se vuelve a preguntar mientras el aviso está en pantalla, por si el sistema no notifica el cambio. */
const REVISION_MS = 3000;

/**
 * Sin sesión y sin internet: aviso a pantalla completa que no se puede cerrar. Desaparece solo al recuperar la conexión.
 */
export default function SinConexionGate({ cargandoSesion, isAuthenticated }: Props) {
  const [offline, setOffline] = useState(false);
  const visible = debeAvisarSinConexion({ cargandoSesion, conSesion: isAuthenticated, sinInternet: offline });

  useEffect(() => {
    let activo = true;
    const revisar = () => {
      void Network.getNetworkStateAsync()
        .then((red) => {
          if (activo) setOffline(sinInternet(red));
        })
        .catch(() => undefined);
    };
    revisar();
    const red = Network.addNetworkStateListener((estado) => setOffline(sinInternet(estado)));
    const app = AppState.addEventListener('change', (estado) => {
      if (estado === 'active') revisar();
    });
    const intervalo = visible ? setInterval(revisar, REVISION_MS) : null;
    return () => {
      activo = false;
      red.remove();
      app.remove();
      if (intervalo) clearInterval(intervalo);
    };
  }, [visible]);

  if (!visible) return null;

  return (
    // `onRequestClose` vacío: el botón «atrás» de Android no lo cierra.
    <Modal visible animationType="fade" onRequestClose={() => undefined}>
      <View style={styles.container}>
        <Text style={styles.title}>Sin conexión a internet</Text>
        <Text style={styles.body}>
          Para ingresar necesitas conexión. Restablece la conexión a internet (Wi-Fi o datos móviles) para continuar.
        </Text>
        <Text style={styles.hint}>Este aviso se cerrará solo cuando vuelva la conexión.</Text>
        <ActivityIndicator />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', padding: 32 },
  title: { fontSize: 24, fontWeight: '700', color: '#111111', textAlign: 'center', marginBottom: 16 },
  body: { fontSize: 16, color: '#333333', textAlign: 'center', marginBottom: 24 },
  hint: { fontSize: 14, color: '#555555', textAlign: 'center', marginBottom: 16 },
});
