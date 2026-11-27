import React, { useState } from 'react';
import { useFormGuard } from '../hooks/useFormGuard';
import { FieldError } from '../components/FieldError';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, ScrollView } from 'react-native';
import { proveedorService } from '../services';
import { colors } from '../theme/colors';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'NewProveedor'>;

export default function NewProveedorScreen({ navigation }: Props) {
  const [nombre, setNombre] = useState('');
  const [direccion, setDireccion] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const { exitAfterSave } = useFormGuard([nombre, direccion], saving);
  const validation = proveedorService.validate({ nombre });
  const errors = validation.errors;
  const showError = (field: keyof typeof errors) => (submitted || touched[field] ? errors[field] : undefined);

  const onSave = async () => {
    setSubmitted(true);
    if (!validation.isValid) return;

    try {
      setSaving(true);
      setSaveError('');
      await proveedorService.create({ nombre, direccion });
      exitAfterSave();
    } catch (error: any) {
      setSaveError(error?.message || 'Error al guardar. Intente nuevamente.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={styles.title}>Nuevo Proveedor</Text>

      <Text style={styles.label}>Nombre *</Text>
      <TextInput
        style={[styles.input, showError('nombre') ? { borderColor: colors.danger } : null]}
        placeholder="Ej: Distribuidora Notari"
        value={nombre}
        onChangeText={v => { setNombre(v); setTouched(t => ({ ...t, nombre: true })); }}
        autoCapitalize="words"
      />
      <FieldError message={showError('nombre')} />

      <Text style={styles.label}>Dirección (opcional)</Text>
      <TextInput
        style={styles.input}
        placeholder="Ruta 14 Km 125"
        value={direccion}
        onChangeText={setDireccion}
        autoCapitalize="words"
      />

      <FieldError message={saveError} />
      <View style={styles.footer}>
        <TouchableOpacity
          accessibilityRole="button"
          disabled={saving}
          onPress={() => navigation.goBack()}
          style={[styles.cancelButton, { opacity: saving ? 0.6 : 1 }]}
          activeOpacity={0.8}
        >
          <Text style={styles.cancelText}>Cancelar</Text>
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityRole="button"
          disabled={saving || !validation.isValid}
          onPress={onSave}
          style={[styles.button, { opacity: saving || !validation.isValid ? 0.6 : 1 }]}
          activeOpacity={0.8}
        >
          <Text style={styles.buttonText}>{saving ? 'Guardando...' : 'Guardar'}</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  title: { fontSize: 24, fontWeight: '700', color: colors.text, marginBottom: 16 },
  label: { fontSize: 14, fontWeight: '600', color: colors.text, marginBottom: 6, marginTop: 12 },
  input: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, fontSize: 15, color: colors.text },
  footer: { flexDirection: 'row', gap: 10, marginTop: 32 },
  cancelButton: { flex: 1, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, paddingVertical: 16, borderRadius: 12, alignItems: 'center' },
  cancelText: { color: colors.text, fontWeight: '700', fontSize: 16 },
  button: { flex: 1, backgroundColor: colors.primary, paddingVertical: 16, borderRadius: 12, alignItems: 'center' },
  buttonText: { color: colors.white, fontWeight: '700', fontSize: 16 },
});
