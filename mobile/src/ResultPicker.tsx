import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Icon } from './icons'
import { BottomSheet } from './BottomSheet'
import { colors } from './theme'

export function ResultPicker<K extends string>({ title, value, options, onChange }: {
  title: string
  value: K
  options: readonly { key: K; label: string; disabled?: boolean }[]
  onChange: (value: K) => void
}) {
  const [open, setOpen] = useState(false)
  return <View>
    <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.row}>
      <Text style={styles.label}>{options.find(item => item.key === value)?.label}</Text>
      <Icon name="chevron-down" />
    </Pressable>
    {open && <BottomSheet title={title} onClose={() => setOpen(false)}>{close => <>
      {options.map(({ key, label, disabled }) => <Pressable key={key} accessibilityRole="button"
        accessibilityState={{ selected: key === value, disabled }} disabled={disabled}
        style={[styles.row, styles.option, disabled && styles.disabled]} onPress={() => close(() => onChange(key))}>
        <Text style={styles.label}>{label}</Text>
        {key === value && <Icon name="check" size={18} />}
      </Pressable>)}
    </>}</BottomSheet>}
  </View>
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', flexDirection: 'row', gap: 7, minHeight: 44 },
  option: { justifyContent: 'space-between', minHeight: 52 },
  label: { color: colors.text, fontSize: 16, fontFamily: 'InstrumentSans_500Medium', letterSpacing: -0.32 },
  disabled: { opacity: 0.45 },
})
