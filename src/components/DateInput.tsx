import React, { ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import { colors } from '../theme/colors';

const ITEM_HEIGHT = 44;
const VISIBLE_ITEMS = 5;
const WHEEL_HEIGHT = ITEM_HEIGHT * VISIBLE_ITEMS;
const PAD_ITEMS = Math.floor(VISIBLE_ITEMS / 2);

const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function parseDateValue(value: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (match) {
    const year = Number(match[1]);
    const month = Math.min(12, Math.max(1, Number(match[2])));
    const day = Math.min(daysInMonth(year, month), Math.max(1, Number(match[3])));
    return { year, month, day };
  }
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

function formatDateValue(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface WheelColumnProps {
  items: { label: string; value: number }[];
  selectedValue: number;
  onValueChange: (value: number) => void;
  accessibilityLabel: string;
}

function WheelColumn({ items, selectedValue, onValueChange, accessibilityLabel }: WheelColumnProps) {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const selectedIndex = Math.max(0, items.findIndex(item => item.value === selectedValue));

  useEffect(() => {
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({ y: selectedIndex * ITEM_HEIGHT, animated: false });
    }, 30);
    return () => clearTimeout(timer);
  }, [selectedIndex]);

  const handleScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offsetY = event.nativeEvent.contentOffset.y;
    const index = Math.min(items.length - 1, Math.max(0, Math.round(offsetY / ITEM_HEIGHT)));
    const item = items[index];
    if (item && item.value !== selectedValue) {
      onValueChange(item.value);
    }
  };

  const handlePressItem = (index: number, value: number) => {
    scrollRef.current?.scrollTo({ y: index * ITEM_HEIGHT, animated: true });
    if (value !== selectedValue) {
      onValueChange(value);
    }
  };

  return (
    <View style={styles.wheelColumn} accessibilityLabel={accessibilityLabel}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_HEIGHT}
        decelerationRate="fast"
        onMomentumScrollEnd={handleScrollEnd}
        onScrollEndDrag={handleScrollEnd}
        contentContainerStyle={{ paddingVertical: ITEM_HEIGHT * PAD_ITEMS }}
      >
        {items.map((item, index) => {
          const isSelected = item.value === selectedValue;
          return (
            <TouchableOpacity
              key={item.value}
              style={styles.wheelItem}
              activeOpacity={0.7}
              onPress={() => handlePressItem(index, item.value)}
            >
              <Text style={[styles.wheelItemText, isSelected && styles.wheelItemTextSelected]}>
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

export interface DateInputProps {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle | TextStyle>;
  editable?: boolean;
  allowClear?: boolean;
}

export function DateInput({
  value,
  onChangeText,
  placeholder = 'AAAA-MM-DD',
  accessibilityLabel,
  style,
  editable = true,
  allowClear = false,
}: DateInputProps) {
  const [open, setOpen] = useState(false);
  const initial = useMemo(() => parseDateValue(value), [value]);
  const [day, setDay] = useState(initial.day);
  const [month, setMonth] = useState(initial.month);
  const [year, setYear] = useState(initial.year);

  const openPicker = () => {
    if (!editable) return;
    const parsed = parseDateValue(value);
    setYear(parsed.year);
    setMonth(parsed.month);
    setDay(parsed.day);
    setOpen(true);
  };

  const maxDays = daysInMonth(year, month);
  const safeDay = Math.min(day, maxDays);

  const dayItems = useMemo(
    () => Array.from({ length: maxDays }, (_, i) => ({ label: String(i + 1).padStart(2, '0'), value: i + 1 })),
    [maxDays]
  );

  const monthItems = useMemo(
    () => MESES.map((label, i) => ({ label, value: i + 1 })),
    []
  );

  const currentYear = new Date().getFullYear();
  const yearItems = useMemo(() => {
    const start = Math.min(2020, year - 5);
    const end = Math.max(currentYear + 5, year + 5);
    const list: { label: string; value: number }[] = [];
    for (let y = start; y <= end; y++) {
      list.push({ label: String(y), value: y });
    }
    return list;
  }, [currentYear, year]);

  const handleConfirm = () => {
    onChangeText(formatDateValue(year, month, safeDay));
    setOpen(false);
  };

  const handleClear = () => {
    onChangeText('');
    setOpen(false);
  };

  return (
    <>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        activeOpacity={editable ? 0.7 : 1}
        disabled={!editable}
        onPress={openPicker}
        style={[styles.inputBox, style, !editable && styles.disabled]}
      >
        <Text style={[styles.inputText, !value && styles.placeholderText]} numberOfLines={1}>
          {value || placeholder}
        </Text>
      </TouchableOpacity>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{accessibilityLabel || 'Seleccionar fecha'}</Text>
            <Text style={styles.previewText}>{formatDateValue(year, month, safeDay)}</Text>

            <View style={styles.headersRow}>
              <Text style={[styles.colHeader, { flex: 0.9 }]}>Día</Text>
              <Text style={[styles.colHeader, { flex: 1.5 }]}>Mes</Text>
              <Text style={[styles.colHeader, { flex: 1.1 }]}>Año</Text>
            </View>

            <View style={styles.wheelsWrapper}>
              <View pointerEvents="none" style={styles.selectionBand} />
              <View style={{ flex: 0.9 }}>
                <WheelColumn
                  items={dayItems}
                  selectedValue={safeDay}
                  onValueChange={setDay}
                  accessibilityLabel="Día"
                />
              </View>
              <View style={{ flex: 1.5 }}>
                <WheelColumn
                  items={monthItems}
                  selectedValue={month}
                  onValueChange={m => {
                    setMonth(m);
                    setDay(prev => Math.min(prev, daysInMonth(year, m)));
                  }}
                  accessibilityLabel="Mes"
                />
              </View>
              <View style={{ flex: 1.1 }}>
                <WheelColumn
                  items={yearItems}
                  selectedValue={year}
                  onValueChange={y => {
                    setYear(y);
                    setDay(prev => Math.min(prev, daysInMonth(y, month)));
                  }}
                  accessibilityLabel="Año"
                />
              </View>
            </View>

            <View style={styles.actionsRow}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => setOpen(false)}>
                <Text style={styles.secondaryBtnText}>Cancelar</Text>
              </TouchableOpacity>
              {allowClear && !!value && (
                <TouchableOpacity style={styles.secondaryBtn} onPress={handleClear}>
                  <Text style={styles.secondaryBtnText}>Limpiar</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.primaryBtn} onPress={handleConfirm}>
                <Text style={styles.primaryBtnText}>Confirmar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  inputBox: {
    justifyContent: 'center',
  },
  inputText: {
    fontSize: 15,
    color: colors.text,
  },
  placeholderText: {
    color: colors.subtext,
  },
  disabled: {
    opacity: 0.6,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  previewText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.primary,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 12,
  },
  headersRow: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  colHeader: {
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    color: colors.subtext,
    textTransform: 'uppercase',
  },
  wheelsWrapper: {
    height: WHEEL_HEIGHT,
    flexDirection: 'row',
    position: 'relative',
    overflow: 'hidden',
  },
  selectionBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: ITEM_HEIGHT * PAD_ITEMS,
    height: ITEM_HEIGHT,
    backgroundColor: colors.primaryLight,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  wheelColumn: {
    height: WHEEL_HEIGHT,
  },
  wheelItem: {
    height: ITEM_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
  },
  wheelItemText: {
    fontSize: 15,
    color: colors.subtext,
  },
  wheelItemTextSelected: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 16,
  },
  secondaryBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  primaryBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: colors.primary,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.white,
  },
});
