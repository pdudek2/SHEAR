import { useCallback, useRef } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, usePathname, useRouter, type Href } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'
import ActiveWorkoutReturnBar, { useReturnBar } from './ActiveWorkoutReturnBar'
import { useAuthRuntime } from './runtime'
import { navigationSection, savedWorkoutTabNavigation, tabSteps, type NavigationTab } from './navigation'
import { colors } from './theme'

export type NavigationExit = (proceed: () => void | Promise<boolean>) => void

const TABS: Record<NavigationTab, string> = {
  Train: 'M2 9v6m3-9v12m14-12v12m3-9v6M5 12h14',
  History: 'M3 9a9 9 0 1 1 1.2 8M3 4v5h5m4-2v5l3 2',
  Progress: 'M3 20v-5h6V9h6V4h6v16Z',
  Coach: 'M4 19v-3a4 4 0 0 1-1.5-3.1V8A4 4 0 0 1 6.5 4h11a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4H9l-5 3ZM8 9h8m-8 4h4',
}

function Icon({ name, color }: { name: NavigationTab; color: string }) {
  return <Svg accessibilityElementsHidden width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"><Path d={TABS[name]} /></Svg>
}

const TAB_ROW_HEIGHT = 60
const RETURN_ROW_HEIGHT = 52

// The plate's height under a screen's own action row, which sits right above it and rides the keyboard over it.
export function usePlateHeight() {
  return (useReturnBar().visible ? RETURN_ROW_HEIGHT : 0) + TAB_ROW_HEIGHT + useSafeAreaInsets().bottom
}

// One flat plate at the bottom edge, part of the screen's column: the running workout above the tabs.
// `section` lights a tab the path does not name, as an exercise opened from Progress.
export default function BottomNavigation({ onRequestExit, savedWorkout = false, section: lit }: { onRequestExit?: NavigationExit; savedWorkout?: boolean; section?: NavigationTab }) {
  const router = useRouter()
  const pathname = usePathname()
  const { user } = useAuthRuntime()
  const inset = useSafeAreaInsets().bottom
  const section = savedWorkout ? 'Train' : lit ?? navigationSection(pathname)
  const steps = (name: NavigationTab) => savedWorkout ? savedWorkoutTabNavigation(name) : tabSteps(pathname, name)
  const owner = useRef(user?.uid)
  owner.current = user?.uid
  // The guard can outlive its screen while a confirmation dialog is open.
  const focused = useRef(false)
  useFocusEffect(useCallback(() => { focused.current = true; return () => { focused.current = false } }, []))
  const go = (proceed: () => void | Promise<boolean>) => {
    const uid = user?.uid
    const guarded = () => { if (focused.current && owner.current === uid) return proceed(); return Promise.resolve(false) }
    if (onRequestExit) onRequestExit(guarded)
    else void guarded()
  }
  const { visible: returning } = useReturnBar()
  return <View style={styles.plate}>
    {returning && <ActiveWorkoutReturnBar onRequestExit={onRequestExit} />}
    <View accessibilityRole="tablist" style={[styles.tabs, returning && styles.divided]}>
      {(Object.keys(TABS) as NavigationTab[]).map(name => <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: section === name }} onPress={() => { const next = steps(name); if (next.length) go(() => { for (const { kind, href } of next) router[kind](href as Href) }) }} style={({ pressed }) => [styles.tab, pressed && styles.pressed]}><Icon name={name} color={section === name ? colors.textStrong : colors.muted} /><Text style={[styles.label, section === name && styles.labelSelected]}>{name}</Text></Pressable>)}
    </View>
    <View style={{ height: inset }} />
  </View>
}
// A screen's action row above the plate: same surface, divided by a hairline.
export const plateRow = { backgroundColor: colors.surface, borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth } as const
const styles = StyleSheet.create({
  plate: { backgroundColor: colors.background },
  tabs: { height: TAB_ROW_HEIGHT, flexDirection: 'row', alignItems: 'stretch' },
  divided: { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  pressed: { opacity: 0.6 },
  label: { fontFamily: 'InstrumentSans_500Medium', fontSize: 12, lineHeight: 16, includeFontPadding: false, color: colors.muted },
  labelSelected: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold' },
})
