import { createContext, use, useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useNavigation, useNavigationContainerRef, usePathname, useRouter, type Href, type Stack } from 'expo-router'
import type { NativeStackNavigationProp } from 'expo-router/build/react-navigation/native-stack'
import type { ParamListBase } from 'expo-router/build/react-navigation/routers'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'
import ActiveWorkoutReturnBar, { useReturnBar } from './ActiveWorkoutReturnBar'
import { SectionsOver } from './HistoryHeader'
import { useAuthRuntime } from './runtime'
import { navigationSection, peerTab, savedWorkoutTabNavigation, sectionsStayOver, tabsStayOver, tabSteps, trainSection, type NavigationTab } from './navigation'
import { tapStack } from './tapStack'
import { colors } from './theme'
import { KeyFocus } from './TrainSubNav'
import { useAim, useScreenActive } from './useAim'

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

// True while the bar over the stack stands in for the ones on the screens.
const StoodIn = createContext(false)

function Tabs({ section, active, open, hidden = false }: { section: NavigationTab | undefined; active: boolean; open: (name: NavigationTab) => boolean; hidden?: boolean }) {
  const { aim, target } = useAim<NavigationTab>(active, section)
  const { visible: returning } = useReturnBar()
  const shown = aim ?? section
  return <View accessibilityRole="tablist" importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'} style={[styles.tabs, returning && styles.divided]}>
    {(Object.keys(TABS) as NavigationTab[]).map(name => <Pressable key={name} accessible={!hidden} focusable={!hidden} accessibilityRole="tab" accessibilityLabel={hidden ? undefined : name} accessibilityState={{ selected: section === name }} {...target(name, () => open(name))} style={styles.tab}><Icon name={name} color={shown === name ? colors.textStrong : colors.muted} /><Text style={[styles.label, shown === name && styles.labelSelected]}>{name}</Text></Pressable>)}
  </View>
}

// One flat plate at the bottom edge, part of the screen's column: the running workout above the tabs.
// `section` lights a tab the path does not name, as an exercise opened from Progress.
export default function BottomNavigation({ onRequestExit, savedWorkout = false, section: lit }: { onRequestExit?: NavigationExit; savedWorkout?: boolean; section?: NavigationTab }) {
  const router = useRouter()
  const pathname = usePathname()
  const { user } = useAuthRuntime()
  const navigation = useNavigation<Pick<NativeStackNavigationProp<ParamListBase>, 'getState'>>()
  const container = useNavigationContainerRef()
  const owner = useRef(user?.uid)
  owner.current = user?.uid
  // An exit that asks first can outlive its screen. A plain tap cannot: it may land on a screen already left but still shown.
  const focused = useRef(false)
  useFocusEffect(useCallback(() => { focused.current = true; return () => { focused.current = false } }, []))
  // True when the screen is left at once, not after a question.
  const open = (name: NavigationTab) => {
    const routes = tapStack(container, navigation)
    const next = savedWorkout ? savedWorkoutTabNavigation(name) : tabSteps(routes.map((route) => route.name), name)
    if (!next.length) return false
    const uid = user?.uid
    let leaves = false
    const guarded = () => {
      if (((onRequestExit || savedWorkout) && !focused.current) || owner.current !== uid) return Promise.resolve(false)
      leaves = true
      for (const { kind, href } of next) router[kind](href as Href)
    }
    if (onRequestExit) onRequestExit(guarded)
    else void guarded()
    return leaves
  }
  return <View style={styles.plate}>
    {useReturnBar().visible && <ActiveWorkoutReturnBar onRequestExit={onRequestExit} />}
    <Tabs section={savedWorkout ? 'Train' : lit ?? navigationSection(pathname)} active={useScreenActive()} open={open} hidden={use(StoodIn)} />
    <View style={{ height: useSafeAreaInsets().bottom }} />
  </View>
}

type StackLayout = Parameters<NonNullable<ComponentProps<typeof Stack>['layout']>>[0]

// The stack with one tab bar over it, exactly where the peer screens draw theirs. A screen being swapped takes no taps
// for a moment, natively or in React; this bar is there before the finger and stays through the swap.
// Other screens have only their own bar, and coming back from one this waits until it is gone. Signed out there is none.
// Train's row of sections is there the same way over its three screens.
export function StackTabs({ state, navigation, descriptors, children }: StackLayout) {
  const router = useRouter()
  const { user } = useAuthRuntime()
  const container = useNavigationContainerRef()
  const bottom = useSafeAreaInsets().bottom
  const top = state.routes[state.index]!
  const section = peerTab(top.name)
  const [stays, setStays] = useState(false)
  const over = !!user && tabsStayOver(stays, top.name, false)
  if (stays !== over) setStays(over)
  const train = trainSection(top.name)
  const [rowStays, setRowStays] = useState(false)
  const row = !!user && sectionsStayOver(rowStays, top.name, false)
  if (rowStays !== row) setRowStays(row)
  const [keyed, setKeyed] = useState(0)
  const screen = descriptors[top.key]!.navigation
  useEffect(() => screen.addListener('transitionEnd', ({ data }) => {
    if (data.closing) return
    setStays(tabsStayOver(false, top.name, true))
    setRowStays(sectionsStayOver(false, top.name, true))
  }), [screen, top.name])
  const open = (name: NavigationTab) => {
    const steps = tabSteps(tapStack(container, navigation).map((route) => route.name), name)
    for (const { kind, href } of steps) router[kind](href as Href)
    return steps.length > 0
  }
  return <StoodIn value={over}>
    <KeyFocus value={setKeyed}>{children}</KeyFocus>
    {over && <View style={[styles.over, { bottom }]}><Tabs section={section} active open={open} /></View>}
    {row && train && <SectionsOver current={train} navigation={navigation} clear={keyed > 0} />}
  </StoodIn>
}

// A screen's action row above the plate: same surface, divided by a hairline.
export const plateRow = { backgroundColor: colors.surface, borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth } as const
const styles = StyleSheet.create({
  plate: { backgroundColor: colors.background },
  over: { position: 'absolute', left: 0, right: 0, backgroundColor: colors.background },
  tabs: { height: TAB_ROW_HEIGHT, flexDirection: 'row', alignItems: 'stretch' },
  divided: { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  label: { fontFamily: 'InstrumentSans_500Medium', fontSize: 12, lineHeight: 16, includeFontPadding: false, color: colors.muted },
  labelSelected: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold' },
})
