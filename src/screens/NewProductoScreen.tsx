import { confirmAction } from '../utils/confirmAction';
import React, { useState } from 'react';
import { useFormGuard } from '../hooks/useFormGuard';
import { FieldError } from '../components/FieldError';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, ScrollView } from 'react-native';
import { productoService } from '../services';
import { colors } from '../theme/colors';
import { pesosToCentavos, parseMoneyInput } from '../utils/money';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation/RootNavigator';
import { UNIDADES_PRODUCTO, UnidadProducto } from '../types/database.types';

type Props = NativeStackScreenProps<RootStackParamList, 'NewProducto'>;

export default function NewProductoScreen({ navigation }: Props) {
  const [nombre, setNombre] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [unidad, setUnidad] = useState<UnidadProducto>('Kg');
  const [precioCosto, setPrecioCosto] = useState('');
  const [precioVenta, setPrecioVenta] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const { exitAfterSave } = useFormGuard([nombre, descripcion, unidad, precioCosto, precioVenta], saving);
  const validation = productoService.validate({
    nombre,
    precio_costo_centavos: Math.round(parseMoneyInput(precioCosto) * 100),
    precio_venta_centavos: Math.round(parseMoneyInput(precioVenta) * 100),
  });
  const errors = validation.errors;
  const showError = (field: keyof typeof errors) => (submitted || touched[field] ? errors[field] : undefined);

  const executeSave = async (costoCentavos: number, ventaCentavos: number) => {
    try {
      setSaving(true);
      setSaveError('');
      await productoService.create({
        nombre,
        descripcion,
        unidad,
        precio_costo_centavos: costoCentavos,
        precio_venta_centavos: ventaCentavos,
        activo: true,
      });
      exitAfterSave();
    } catch (error: any) {
      setSaveError(error?.message || 'Error al guardar. Intente nuevamente.');
    } finally {
      setSaving(false);
    }
  };

  const onSave = async () => {
    setSubmitted(true);
    if (!validation.isValid) return;

    const costoCentavos = pesosToCentavos(parseMoneyInput(precioCosto));
    const ventaCentavos = pesosToCentavos(parseMoneyInput(precioVenta));

    if (productoService.isMargenNegativo(costoCentavos, ventaCentavos)) {
      if (!await confirmAction(
        'Advertencia de pérdida',
        'El precio de venta es menor al costo. ¿Deseas guardar de todas formas?',
        'Guardar'
      )) return;
    }

    await executeSave(costoCentavos, ventaCentavos);
  };

  const renderUnidadOption = (val: UnidadProducto) => (
    <TouchableOpacity
      key={val}
      accessibilityRole="button"
      accessibilityState={{ selected: unidad === val }}
      onPress={() => setUnidad(val)}
      style={[
        styles.pill,
        {
          backgroundColor: unidad === val ? colors.primaryLight : colors.border,
          borderWidth: unidad === val ? 2 : 1,
          borderColor: unidad === val ? colors.primary : colors.border,
        },
      ]}
    >
      <Text numberOfLines={1} style={[styles.pillText, { color: unidad === val ? colors.primaryDark : colors.subtext }]}>
        {val}
      </Text>
    </TouchableOpacity>
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={styles.title}>Nuevo Producto</Text>

      <Text style={styles.label}>Nombre *</Text>
      <TextInput
        style={[styles.input, showError('nombre') ? { borderColor: colors.danger } : null]}
        placeholder="Ej: Tomate Perita"
        value={nombre}
        onChangeText={v => { setNombre(v); setTouched(t => ({ ...t, nombre: true })); }}
        autoCapitalize="words"
      />
      <FieldError message={showError('nombre')} />

      <Text style={styles.label}>Descripción (opcional)</Text>
      <TextInput
        style={[styles.input, styles.textArea]}
        placeholder="Ej: Cajón x 18kg de primera calidad"
        value={descripcion}
        onChangeText={setDescripcion}
        multiline
        numberOfLines={2}
      />

      <Text style={styles.label}>Unidad de medida</Text>
      <View style={styles.row}>
        {UNIDADES_PRODUCTO.map(renderUnidadOption)}
      </View>

      <Text style={styles.label}>Precio Costo ($) *</Text>
      <TextInput
        style={[styles.input, showError('precio_costo') ? { borderColor: colors.danger } : null]}
        placeholder="0.00"
        value={precioCosto}
        onChangeText={v => { setPrecioCosto(v); setTouched(t => ({ ...t, precio_costo: true })); }}
        keyboardType="decimal-pad"
      />
      <FieldError message={showError('precio_costo')} />

      <Text style={styles.label}>Precio Venta ($) *</Text>
      <TextInput
        style={[styles.input, showError('precio_venta') ? { borderColor: colors.danger } : null]}
        placeholder="0.00"
        value={precioVenta}
        onChangeText={v => { setPrecioVenta(v); setTouched(t => ({ ...t, precio_venta: true })); }}
        keyboardType="decimal-pad"
      />
      <FieldError message={showError('precio_venta')} />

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
  textArea: { minHeight: 60, textAlignVertical: 'top' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  pill: { flex: 1, minWidth: 72, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 6, alignItems: 'center' },
  pillText: { fontWeight: '600', fontSize: 14 },
  footer: { flexDirection: 'row', gap: 10, marginTop: 32 },
  cancelButton: { flex: 1, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, paddingVertical: 16, borderRadius: 12, alignItems: 'center' },
  cancelText: { color: colors.text, fontWeight: '700', fontSize: 16 },
  button: { flex: 1, backgroundColor: colors.primary, paddingVertical: 16, borderRadius: 12, alignItems: 'center' },
  buttonText: { color: colors.white, fontWeight: '700', fontSize: 16 },
});
