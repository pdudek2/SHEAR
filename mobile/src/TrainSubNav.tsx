import { createContext, use, useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import Animated, { cancelAnimation, makeMutable, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { useNavigationContainerRef, usePathname, useRouter, type Href } from 'expo-router'
import { omegaOf, SPRING } from '../../src/shared/motion'
import { glide } from './glide'
import { left, useBackPastLeft } from './leftScreens'
import { aboveToday, trainSectionNavigation, type TrainSection } from './navigation'
import { tapStack } from './tapStack'
import { colors } from './theme'
import { useAim, useScreenActive } from './useAim'
import { useReduceMotion } from './useReduceMotion'

const omega = omegaOf(SPRING.layout)
const LINE = 18

// Where the line is. Screens with the same tabs share one: it goes on from the old screen to the new one while `live`,
// and is in place on a screen shown again from elsewhere. It must stand still until the new screen is there: with the
// UI thread animating, react-native-screens can miss its moment to keep the leaving screen's content and shows a bare one.
const newRail = () => ({ x: makeMutable(0), live: makeMutable(false), on: false, to: 0, holders: 0 })
type Rail = ReturnType<typeof newRail>
const TRAIN = newRail()

// Counts the screens' tabs with a key's focus: Android draws it on them, so the row over them must not hide it.
export const KeyFocus = createContext<(change: (count: number) => number) => void>(() => {})

// Web's `.flat-tabs`: text tabs, the current one underlined. With a shared `rail` a press can leave for another screen; then `onPress` returns true.
// `over`: laid over the same tabs on the screens, whose line it follows. They stay the ones for a screen reader, in their place before the content.
export function FlatTabs<T extends string>({ items, current, onPress, label, rail: shared, active = true, over = false, look = styles }: {
  items: readonly (readonly [T, string])[]; current: T; onPress: (value: T) => unknown; label: string; rail?: Rail; active?: boolean; over?: boolean; look?: { tabs: ViewStyle; text: TextStyle; currentText: TextStyle }
}) {
  const [rail] = useState(() => shared ?? newRail())
  const { x, live } = rail
  // The line's place on this screen, before its tabs are measured below zero.
  const rest = useSharedValue(-1)
  const centres = useRef(new Map<T, number>())
  const reduced = useReduceMotion() !== false
  const { aim, target } = useAim<T>(active, over ? current : undefined)
  const shown = aim ?? current
  const under = shared ? current : shown

  const place = () => {
    const own = centres.current.get(current)
    const to = centres.current.get(under)
    if (own !== undefined) rest.value = own
    if (over || !active || to === undefined || (rail.on && rail.to === to)) return
    x.value = rail.on && !reduced ? glide(to, omega, { stall: 34 }) : to
    rail.to = to
    if (rail.on) return
    rail.on = true
    live.value = true
  }
  useEffect(place)
  useEffect(() => {
    if (over || !active) return
    rail.holders += 1
    return () => {
      rail.holders -= 1
      // The next screen may take the line over a moment later.
      setTimeout(() => {
        if (rail.holders) return
        rail.on = false
        live.value = false
      }, 100)
    }
  }, [over, active, rail, live])

  // Counted while its screen is the one in use: a tab removed with its screen never reports the blur.
  const count = use(KeyFocus)
  const [focus, setFocus] = useState<T | null>(null)
  const keyed = !over && active && focus !== null
  useEffect(() => {
    if (!keyed) return
    count((now) => now + 1)
    return () => count((now) => now - 1)
  }, [keyed, count])

  const line = useAnimatedStyle(() => {
    const at = live.value ? x.value : rest.value
    return { opacity: at < 0 ? 0 : 1, transform: [{ translateX: at - LINE / 2 }] }
  })
  return <View accessibilityLabel={over ? undefined : label} pointerEvents={over ? 'box-none' : undefined} style={look.tabs}>
    {items.map(([value, text]) => <Pressable key={value} accessible={!over} focusable={!over} accessibilityRole="tab" accessibilityState={{ selected: current === value }}
      {...target(value, () => {
        const leaves = onPress(value) === true
        if (leaves) cancelAnimation(x)
        return leaves
      })}
      onFocus={() => setFocus(value)} onBlur={() => setFocus((now) => now === value ? null : now)}
      onLayout={({ nativeEvent: { layout } }) => { centres.current.set(value, layout.x + layout.width / 2); place() }} style={styles.tab}>
      <Text style={[look.text, shown === value && look.currentText]}>{text}</Text>
    </Pressable>)}
    <Animated.View pointerEvents="none" style={[styles.line, line]} />
  </View>
}

const SECTIONS = [['Today', 'Today'], ['Plans', 'Plans'], ['Exercises', 'Exercises']] as const

type SectionsProps = { current: TrainSection; style?: StyleProp<ViewStyle> }

export function TrainSubNav(props: SectionsProps) {
  return <Sections {...props} navigation={useBackPastLeft()} active={useScreenActive()} />
}

export function Sections({ current, style, navigation, active, over }: SectionsProps & { navigation: Parameters<typeof tapStack>[1]; active: boolean; over?: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const container = useNavigationContainerRef()
  const open = (section: typeof current) => {
    const routes = tapStack(container, navigation)
    const steps = trainSectionNavigation(pathname, section, routes.map(({ name }) => name))
    if (!steps.length) return false
    left.clear()
    if (section !== 'Today') for (const key of aboveToday(routes)) left.add(key)
    for (const { kind, href } of steps) router[kind](href as Href)
    return true
  }
  return <View pointerEvents={over ? 'box-none' : undefined} style={[styles.subnav, style]}><FlatTabs label="Train sections" items={SECTIONS} current={current} rail={TRAIN} active={active} over={over} onPress={open} /></View>
}

const styles = StyleSheet.create({
  subnav: { marginBottom: 4 },
  tabs: { flexDirection: 'row', gap: 14 },
  tab: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', flexShrink: 1 },
  line: { position: 'absolute', bottom: 2, left: 0, width: LINE, height: 2, backgroundColor: colors.textStrong },
  text: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 16, letterSpacing: -0.5 },
  currentText: { fontFamily: 'InstrumentSans_700Bold', color: colors.textStrong },
})
