import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { colors } from '../theme/colors';
import { formatCentavosCompact, pesosToCentavos } from '../utils/money';

export interface InputMontoProps {
  value: number | null;
  onChangeValue: (value: number | null) => void;
  maximoCentavos?: number;
  errorMaximo?: string;
  accessibilityLabel?: string;
  placeholder?: string;
  editable?: boolean;
}

const MAX_INTEGER_DIGITS = 12;

function formatIntegerEsAr(intStr: string): string {
  const clean = intStr.replace(/^0+(?=\d)/, '').slice(0, MAX_INTEGER_DIGITS);
  const digits = clean === '' ? '0' : clean;
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function formatNumberToFixedEsAr(num: number | null): string {
  if (num == null || !Number.isFinite(num) || num <= 0) return '';
  const centavos = Math.round((num + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(centavos)) return '';
  const intPart = Math.floor(centavos / 100);
  const decPart = centavos % 100;
  const intFormatted = formatIntegerEsAr(String(intPart));
  const decStr = String(decPart).padStart(2, '0');
  return `${intFormatted},${decStr}`;
}

function parseToNumeric(formatted: string): number | null {
  if (!formatted || formatted === '0,') return null;
  const normalized = formatted.replace(/\./g, '').replace(',', '.');
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return null;
  const centavos = Math.round((num + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(centavos) || centavos <= 0) return null;
  return centavos / 100;
}

function normalizeRawToEsAr(raw: string, allowSingleDotAsDecimal = false): string {
  // Limpiar $, espacios y caracteres no permitidos
  let cleaned = raw.replace(/[$\s]/g, '');

  // Detectar si es pegado o entrada con coma
  if (cleaned.includes(',')) {
    const firstComma = cleaned.indexOf(',');
    const intRaw = cleaned.slice(0, firstComma).replace(/\D/g, '');
    const decRaw = cleaned.slice(firstComma + 1).replace(/\D/g, '').slice(0, 2);
    const intFormatted = intRaw === '' ? '0' : formatIntegerEsAr(intRaw);
    return `${intFormatted},${decRaw}`;
  }

  // Solo en pegado: si tiene un único punto seguido de 1 o 2 dígitos al final (ej. '1500.5')
  if (allowSingleDotAsDecimal) {
    const singleDotMatch = /^(\d*)\.(\d{0,2})$/.exec(cleaned);
    if (singleDotMatch) {
      const intRaw = singleDotMatch[1].replace(/\D/g, '');
      const decRaw = singleDotMatch[2].replace(/\D/g, '').slice(0, 2);
      const intFormatted = intRaw === '' ? '0' : formatIntegerEsAr(intRaw);
      return `${intFormatted},${decRaw}`;
    }
  }

  // Cualquier otro caso: descartar puntos de miles y dejar solo dígitos
  const digits = cleaned.replace(/\D/g, '');
  if (digits === '') return '';
  return formatIntegerEsAr(digits);
}

function countLogicalChars(str: string, uptoIndex: number): number {
  let count = 0;
  for (let i = 0; i < Math.min(uptoIndex, str.length); i++) {
    if (str[i] !== '.') count++;
  }
  return count;
}

function findCursorForLogicalCount(str: string, targetCount: number): number {
  if (targetCount <= 0) return 0;
  let count = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] !== '.') count++;
    if (count === targetCount) return i + 1;
  }
  return str.length;
}

function findSingleDiffIndex(prev: string, next: string): number {
  const minLen = Math.min(prev.length, next.length);
  for (let i = 0; i < minLen; i++) {
    if (prev[i] !== next[i]) return i;
  }
  return minLen;
}

export function InputMonto({
  value,
  onChangeValue,
  maximoCentavos,
  errorMaximo,
  accessibilityLabel = 'Importe del pago',
  placeholder = '0,00',
  editable = true,
}: InputMontoProps) {
  const [text, setText] = useState(() => formatNumberToFixedEsAr(value));
  const [focused, setFocused] = useState(false);
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>(undefined);

  useEffect(() => {
    const currentParsed = parseToNumeric(text);
    const externalVal = value != null && Number.isFinite(value) && value > 0 ? Math.round((value + Number.EPSILON) * 100) / 100 : null;
    if (currentParsed !== externalVal) {
      const nextText = formatNumberToFixedEsAr(externalVal);
      setText(nextText);
      setSelection(undefined);
    }
  }, [value]);

  const handleFocus = () => {
    setFocused(true);
    if (text.endsWith(',00')) {
      const stripped = text.slice(0, -3);
      setText(stripped);
      setSelection({ start: stripped.length, end: stripped.length });
    } else if (text.length > 0) {
      setSelection({ start: text.length, end: text.length });
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const parsed = parseToNumeric(text);
    if (parsed == null) {
      setText('');
    } else {
      setText(formatNumberToFixedEsAr(parsed));
    }
    setSelection(undefined);
  };

  const handleSelectionChange = (e: { nativeEvent: { selection: { start: number; end: number } } }) => {
    setSelection(e.nativeEvent.selection);
  };

  const handleChangeText = (nextRaw: string) => {
    let working = nextRaw;
    let prevCursor = selection?.start ?? nextRaw.length;

    // Caso 1: borrado de un punto de miles con retroceso -> borrar el dígito anterior al punto
    if (nextRaw.length === text.length - 1) {
      const diffIdx = findSingleDiffIndex(text, nextRaw);
      if (text[diffIdx] === '.' && text.slice(0, diffIdx) + text.slice(diffIdx + 1) === nextRaw && diffIdx > 0) {
        working = nextRaw.slice(0, diffIdx - 1) + nextRaw.slice(diffIdx);
        prevCursor = diffIdx - 1;
      } else {
        prevCursor = diffIdx;
      }
    } else if (nextRaw.length === text.length + 1) {
      // Caso 2: inserción de 1 carácter (manejar '.' o ',' como separador decimal)
      const diffIdx = findSingleDiffIndex(text, nextRaw);
      const inserted = nextRaw[diffIdx];
      prevCursor = diffIdx + 1;

      if (inserted === '.' || inserted === ',') {
        if (text.includes(',')) {
          // Ya existe coma decimal: ignorar el carácter recién ingresado
          working = text;
          prevCursor = diffIdx;
        } else {
          // Convertir '.' a ',' y conservar la coma en esa posición
          const before = nextRaw.slice(0, diffIdx).replace(/\./g, '');
          const after = nextRaw.slice(diffIdx + 1).replace(/\./g, '');
          working = `${before},${after}`;
        }
      } else if (!/\d/.test(inserted)) {
        // Ignorar caracteres no numéricos
        working = text;
        prevCursor = diffIdx;
      } else {
        // Dígito insertado: quitar puntos de miles previos para reformatear limpio
        const before = nextRaw.slice(0, diffIdx + 1).replace(/\./g, '');
        const after = nextRaw.slice(diffIdx + 1).replace(/\./g, '');
        working = `${before}${after}`;
      }
    } else {
      // Caso 3: pegado o borrado múltiple
      prevCursor = nextRaw.length;
    }

    const isPaste = nextRaw.length > text.length + 1;
    const logicalLeft = countLogicalChars(working, prevCursor);
    const formatted = normalizeRawToEsAr(working, isPaste);
    const nextCursor = findCursorForLogicalCount(formatted, logicalLeft);

    setText(formatted);
    setSelection({ start: nextCursor, end: nextCursor });

    const numeric = parseToNumeric(formatted);
    onChangeValue(numeric);
  };

  let centavosActuales = 0;
  let overflow = false;
  if (value != null && Number.isFinite(value) && value > 0) {
    try {
      centavosActuales = pesosToCentavos(value);
    } catch {
      overflow = true;
    }
  }
  const excedeMaximo = overflow || (maximoCentavos !== undefined && centavosActuales > maximoCentavos);
  const textoError = overflow
    ? 'El importe excede el máximo permitido.'
    : errorMaximo ?? `El monto no puede superar el saldo pendiente (${formatCentavosCompact(maximoCentavos)})`;

  return (
    <View>
      <View style={[styles.container, excedeMaximo && styles.containerError]}>
        <Text style={styles.prefix}>$</Text>
        <TextInput
          style={styles.input}
          accessibilityLabel={accessibilityLabel}
          placeholder={placeholder}
          placeholderTextColor={colors.subtext}
          keyboardType="decimal-pad"
          inputMode="decimal"
          editable={editable}
          value={text}
          selection={focused ? selection : undefined}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onSelectionChange={handleSelectionChange}
          onChangeText={handleChangeText}
        />
      </View>
      {excedeMaximo && (
        <Text style={styles.errorText}>
          {textoError}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 14,
  },
  containerError: {
    borderColor: colors.danger,
  },
  prefix: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.text,
    marginRight: 6,
  },
  input: {
    flex: 1,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.text,
    textAlign: 'left',
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    marginTop: 6,
    fontWeight: '500',
  },
});
