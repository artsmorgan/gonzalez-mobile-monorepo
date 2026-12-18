import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { ThemedText } from './ThemedText';
import { ThemedView } from './ThemedView';
import { loginPlanillasDocs } from '@/hooks/planillasDocumentos';

type Props = {
  visible: boolean;
  refreshAccessToken: () => Promise<boolean>;
  logout: () => Promise<unknown>;
  onSuccess: () => void;
  onDismiss: () => void;
};

/**
 * Ventana flotante para ingresar el usuario y la contraseña del SISTEMA de Planillas (no los de la app). Valida contra el mismo login de Planillas: si el
 * usuario no es de tipo «sistema», lo dice. Guarda el token especial en el dispositivo.
 */
export default function PlanillasDocsLoginModal({ visible, refreshAccessToken, logout, onSuccess, onDismiss }: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setUsername('');
      setPassword('');
      setShowPassword(false);
      setIsSubmitting(false);
      setError(null);
    }
  }, [visible]);

  const submit = async () => {
    if (isSubmitting) return;
    if (!username.trim() || !password) {
      setError('Ingresa el usuario y la contraseña de Planillas.');
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const r = await loginPlanillasDocs({ username: username.trim(), password, refreshAccessToken, logout });
      if (!r.success) {
        setError(r.message);
        return;
      }
      setPassword('');
      onSuccess();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="fade" transparent presentationStyle="overFullScreen" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <ThemedView style={styles.card}>
          <View style={styles.header}>
            <ThemedText style={styles.title}>Acceso a Planillas</ThemedText>
            <TouchableOpacity style={styles.closeBtn} onPress={onDismiss} disabled={isSubmitting} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityLabel="Cerrar">
              <Ionicons name="close" size={22} color="#333" />
            </TouchableOpacity>
          </View>
          <View style={styles.body}>
            <ThemedText style={styles.message}>Ingresa el usuario y la contraseña del sistema de Planillas (no los que usaste para entrar a la aplicación).</ThemedText>

            <ThemedText style={styles.label}>Usuario</ThemedText>
            <TextInput style={styles.input} value={username} onChangeText={setUsername} placeholder="Usuario de Planillas" placeholderTextColor="#999" autoCapitalize="none" autoCorrect={false} editable={!isSubmitting} />

            <ThemedText style={styles.label}>Contraseña</ThemedText>
            <View style={styles.passwordRow}>
              <TextInput style={styles.passwordInput} value={password} onChangeText={setPassword} placeholder="Contraseña de Planillas" placeholderTextColor="#999" secureTextEntry={!showPassword} autoCapitalize="none" autoCorrect={false} editable={!isSubmitting} onSubmitEditing={() => void submit()} />
              <TouchableOpacity style={styles.eye} onPress={() => setShowPassword((p) => !p)} disabled={isSubmitting}>
                <Ionicons name={showPassword ? 'eye-off' : 'eye'} size={24} color="#666666" />
              </TouchableOpacity>
            </View>

            {error ? <ThemedText style={styles.error}>{error}</ThemedText> : null}

            <TouchableOpacity style={[styles.confirm, isSubmitting && styles.disabled]} onPress={() => void submit()} disabled={isSubmitting} accessibilityRole="button">
              {isSubmitting ? <ActivityIndicator color="#FFFFFF" size="small" /> : <ThemedText style={styles.confirmText}>Ingresar</ThemedText>}
            </TouchableOpacity>
            <TouchableOpacity style={[styles.exit, isSubmitting && styles.disabled]} onPress={onDismiss} disabled={isSubmitting}>
              <ThemedText style={styles.exitText}>Cancelar</ThemedText>
            </TouchableOpacity>
          </View>
        </ThemedView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 16 },
  card: { width: '100%', maxWidth: 480, alignSelf: 'center', backgroundColor: '#FFFFFF', borderRadius: 12, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#E0E0E0' },
  title: { flex: 1, fontSize: 16, fontWeight: '900', color: '#000' },
  closeBtn: { padding: 6, borderRadius: 18, backgroundColor: '#F2F2F2' },
  body: { padding: 14, paddingBottom: 20 },
  message: { fontSize: 15, lineHeight: 22, color: '#333333', marginBottom: 16 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8, color: '#333333' },
  input: { borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 8, backgroundColor: '#F8F9FA', padding: 12, fontSize: 16, color: '#000000', marginBottom: 16 },
  passwordRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 8, backgroundColor: '#F8F9FA', marginBottom: 16 },
  passwordInput: { flex: 1, padding: 12, fontSize: 16, color: '#000000' },
  eye: { padding: 12 },
  error: { color: '#C62828', fontSize: 14, marginBottom: 12 },
  confirm: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#007AFF', borderRadius: 10, paddingVertical: 12, marginTop: 4 },
  disabled: { opacity: 0.7 },
  confirmText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  exit: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#F2F2F2', borderRadius: 10, paddingVertical: 12, marginTop: 10 },
  exitText: { color: '#333333', fontSize: 14, fontWeight: '700' },
});
