import React, { useState } from 'react';
import { useFormGuard } from '../hooks/useFormGuard';
import { FieldError } from '../components/FieldError';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, ScrollView } from 'react-native';
import { clienteService } from '../services';
import { colors } from '../theme/colors';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<RootStackParamList, 'NewClient'>;

export default function NewClientScreen({ navigation }: Props) {
  const [nombre, setNombre] = useState('');
  const [cuil, setCuil] = useState('');
  const [mail, setMail] = useState('');
  const [telefono, setTelefono] = useState('');
  const [direccion, setDireccion] = useState('');
  const [tipo, setTipo] = useState<'Regular' | 'Licitación'>('Regular');
  const [notas, setNotas] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const { exitAfterSave } = useFormGuard([nombre, cuil, mail, telefono, direccion, tipo, notas], saving);
  const validation = clienteService.validate({ nombre, cuil, mail, telefono });
  const errors = validation.errors;
  const showError = (field: keyof typeof errors) => (submitted || touched[field] ? errors[field] : undefined);

  const onSave = async () => {
    setSubmitted(true);
    if (!validation.isValid) return;
    try {
      setSaving(true);
      setSaveError('');
      await clienteService.create({
        nombre,
        cuil,
        mail,
        telefono,
        direccion,
        tipo,
        notas,
        saldo_centavos: 0,
      });
      exitAfterSave();
    } catch (error: any) {
      setSaveError(error?.message || 'Error al guardar. Intente nuevamente.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={styles.title}>Nuevo cliente</Text>

      <Text style={styles.label}>Nombre completo *</Text>
      <TextInput
        style={[styles.input, showError('nombre') ? { borderColor: colors.danger } : null]}
        placeholder="Ej: Almacén Don Pepe"
        value={nombre}
        onChangeText={v => { setNombre(v); setTouched(t => ({ ...t, nombre: true })); }}
        autoCapitalize="words"
      />
      <FieldError message={showError('nombre')} />

      <Text style={styles.label}>CUIL (opcional)</Text>
      <TextInput
        style={[styles.input, showError('cuil') ? { borderColor: colors.danger } : null]}
        placeholder="20-12345678-9"
        value={cuil}
        onChangeText={v => { setCuil(v); setTouched(t => ({ ...t, cuil: true })); }}
        keyboardType="numeric"
      />
      <FieldError message={showError('cuil')} />

      <Text style={styles.label}>Email (opcional)</Text>
      <TextInput
        style={[styles.input, showError('mail') ? { borderColor: colors.danger } : null]}
        placeholder="cliente@mail.com"
        value={mail}
        onChangeText={v => { setMail(v); setTouched(t => ({ ...t, mail: true })); }}
        keyboardType="email-address"
        autoCapitalize="none"
      />
      <FieldError message={showError('mail')} />

      <Text style={styles.label}>Teléfono / WhatsApp (opcional)</Text>
      <TextInput
        style={[styles.input, showError('telefono') ? { borderColor: colors.danger } : null]}
        placeholder="3442-123456"
        value={telefono}
        onChangeText={v => { setTelefono(v); setTouched(t => ({ ...t, telefono: true })); }}
        keyboardType="phone-pad"
      />
      <FieldError message={showError('telefono')} />

      <Text style={styles.label}>Dirección (opcional)</Text>
      <TextInput
        style={styles.input}
        placeholder="Av. Urquiza 742"
        value={direccion}
        onChangeText={setDireccion}
        autoCapitalize="words"
      />

      <Text style={styles.label}>Tipo de cliente</Text>
      <View style={styles.row}>
        <TouchableOpacity
          onPress={() => setTipo('Regular')}
          style={[
            styles.pill,
            {
              backgroundColor: tipo === 'Regular' ? colors.primaryLight : colors.border,
              borderWidth: tipo === 'Regular' ? 2 : 1,
              borderColor: tipo === 'Regular' ? colors.primary : colors.border,
            },
          ]}
        >
          <Text style={[styles.pillText, { color: tipo === 'Regular' ? colors.primaryDark : colors.subtext }]}>
            Regular
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setTipo('Licitación')}
          style={[
            styles.pill,
            {
              backgroundColor: tipo === 'Licitación' ? colors.primaryLight : colors.border,
              borderWidth: tipo === 'Licitación' ? 2 : 1,
              borderColor: tipo === 'Licitación' ? colors.primary : colors.border,
            },
          ]}
        >
          <Text style={[styles.pillText, { color: tipo === 'Licitación' ? colors.primaryDark : colors.subtext }]}>
            Licitación
          </Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.label}>Notas (opcional)</Text>
      <TextInput
        style={[styles.input, styles.textArea]}
        placeholder="Observaciones de entrega, horarios, etc."
        value={notas}
        onChangeText={setNotas}
        multiline
        numberOfLines={3}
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
  textArea: { minHeight: 70, textAlignVertical: 'top' },
  row: { flexDirection: 'row', gap: 10, marginTop: 6 },
  pill: { flex: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  pillText: { fontWeight: '600', fontSize: 15 },
  footer: { flexDirection: 'row', gap: 10, marginTop: 28 },
  cancelButton: { flex: 1, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, paddingVertical: 15, borderRadius: 12, alignItems: 'center' },
  cancelText: { color: colors.text, fontWeight: '700', fontSize: 16 },
  button: { flex: 1, backgroundColor: colors.primary, paddingVertical: 15, borderRadius: 12, alignItems: 'center' },
  buttonText: { color: colors.white, fontWeight: '700', fontSize: 16 },
});
