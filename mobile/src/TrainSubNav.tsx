import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { usePathname, useRouter, type Href } from 'expo-router'
import { trainSectionNavigation } from './navigation'
import { colors } from './theme'

// Web's `.flat-tabs`: text tabs, the current one underlined.
export function FlatTabs<T extends string>({ items, current, onPress, label }: { items: readonly (readonly [T, string])[]; current: T; onPress: (value: T) => void; label: string }) {
  return <View accessibilityLabel={label} style={styles.tabs}>
    {items.map(([value, text]) => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: current === value }} onPress={() => onPress(value)} style={[styles.tab]}>
      <Text style={[styles.text, current === value && styles.currentText]}>{text}</Text>
      {current === value && <View style={styles.current} />}
    </Pressable>)}
  </View>
}

const SECTIONS = [['Today', 'Today'], ['Plans', 'Plans'], ['Exercises', 'Exercises']] as const

export function TrainSubNav({ current, style }: { current: 'Today' | 'Plans' | 'Exercises'; style?: StyleProp<ViewStyle> }) {
  const router = useRouter()
  const pathname = usePathname()
  return <View style={[styles.subnav, style]}><FlatTabs label="Train sections" items={SECTIONS} current={current} onPress={(section) => {
    if (section !== current) for (const { kind, href } of trainSectionNavigation(pathname, section)) router[kind](href as Href)
  }} /></View>
}

const styles = StyleSheet.create({
  subnav: { marginBottom: 4 },
  tabs: { flexDirection: 'row', gap: 14 },
  tab: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', flexShrink: 1 },
  current: { position: 'absolute', bottom: 2, width: 18, height: 2, backgroundColor: colors.textStrong },
  text: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 16, letterSpacing: -0.5 },
  currentText: { fontFamily: 'InstrumentSans_700Bold', color: colors.textStrong },
})
