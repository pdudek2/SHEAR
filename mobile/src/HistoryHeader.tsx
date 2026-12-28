import type { ComponentProps, ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { usePathname, useRouter, type Href } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'

import { useAuthRuntime } from './runtime'
import { useStreak } from './streak'
import { headerNavigation, type TrainSection } from './navigation'
import { colors } from './theme'
import { BrandMark } from './icons'
import { Sections, TrainSubNav } from './TrainSubNav'

export type HeaderAction = 'home' | 'progress' | 'profile'

// A phone's bar has no room for the streak beside the sections; Progress still shows it.
const useNarrow = () => useWindowDimensions().width < 480

function Streak({ days }: { days: number }) {
  return <View style={styles.streakTarget}><View style={styles.streak}>
    <Svg accessibilityElementsHidden height={13} width={13} viewBox="0 0 24 24" fill="none" stroke={colors.muted} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><Path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4" /></Svg>
    <Text style={styles.streakText}>{days}</Text>
  </View></View>
}

// The sections of the header below, exactly where it draws them; what stands beside them only keeps its room.
// `clear`: not seen, though a touch still lands on it. Set on the outermost view: on one that Fabric flattens it would move the tabs to another native parent.
export function SectionsOver({ current, navigation, clear }: Pick<ComponentProps<typeof Sections>, 'current' | 'navigation'> & { clear: boolean }) {
  const { top } = useSafeAreaInsets()
  const narrow = useNarrow()
  const streak = useStreak(useAuthRuntime().user?.uid)
  return <View importantForAccessibility="no-hide-descendants" pointerEvents="box-none" style={[styles.header, styles.over, { top }, clear && styles.unseen]}>
    <View pointerEvents="box-none" style={styles.lead}>
      <View pointerEvents="none" style={styles.brand} />
      <Sections active current={current} navigation={navigation} over style={[styles.sections, styles.opaque]} />
    </View>
    <View pointerEvents="none" style={[styles.actions, styles.unseen]}>
      {streak > 0 && !narrow && <Streak days={streak} />}
      <View style={styles.iconButton} />
    </View>
  </View>
}

// `section`: Train's Today · Plans · Exercises, which sit in the bar after the mark on those three screens.
export default function HistoryHeader({ onRequestAction, section, children, expanded, hideBrand }: { hideBrand?: boolean; children?: ReactNode; expanded?: boolean; onRequestAction?: (action: HeaderAction, proceed: () => void | Promise<boolean>) => void; section?: TrainSection } = {}) {
  const router = useRouter()
  const narrow = useNarrow()
  const pathname = usePathname()
  const streak = useStreak(useAuthRuntime().user?.uid)
  const open = (action: 'progress' | 'profile') => () => { for (const { kind, href } of headerNavigation(pathname, action)) router[kind](href as Href) }

  return <View style={styles.header}>
    <View style={styles.lead}>
      {!expanded && !hideBrand && <Pressable accessibilityRole="button" accessibilityLabel="Open Train" hitSlop={6} onPress={() => { if (onRequestAction) onRequestAction('home', () => router.replace('/dashboard')); else if (pathname !== '/dashboard') router.navigate('/dashboard') }} style={styles.brand}>
        <BrandMark width={23} />
      </Pressable>}
      {children}
      {section && <TrainSubNav current={section} style={styles.sections} />}
    </View>
    <View style={styles.actions}>
    {!expanded && streak > 0 && !((section || children) && narrow) && <Pressable accessibilityRole="button" accessibilityLabel={`Workout streak ${streak} ${streak === 1 ? 'day' : 'days'}`} onPress={() => onRequestAction ? onRequestAction('progress', open('progress')) : open('progress')()}><Streak days={streak} /></Pressable>}
    <Pressable accessibilityRole="button" accessibilityLabel="Profile" accessibilityState={{ selected: pathname === '/profile' }} onPress={() => onRequestAction ? onRequestAction('profile', open('profile')) : open('profile')()} style={[styles.iconButton, pathname === '/profile' && styles.selected]}>
      <Svg accessibilityElementsHidden height={19} width={19} viewBox="0 0 24 24" fill="none" stroke={pathname === '/profile' ? colors.text : colors.muted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><Path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0" /></Svg>
    </Pressable>
    </View>
  </View>
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', backgroundColor: colors.surface, flexDirection: 'row', minHeight: 64, justifyContent: 'space-between', paddingHorizontal: 10 },
  brand: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  selected: { backgroundColor: 'rgba(244, 238, 232,0.075)', borderRadius: 8 },
  iconButton: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  streakTarget: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  streak: { alignItems: 'center', backgroundColor: 'rgba(255, 255, 255, 0.035)', borderRadius: 999, flexDirection: 'row', gap: 6.4, paddingVertical: 5, paddingLeft: 8.8, paddingRight: 12 },
  streakText: { color: colors.muted, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 13, fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lead: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  over: { position: 'absolute', left: 0, right: 0, backgroundColor: 'transparent' },
  opaque: { backgroundColor: colors.surface },
  unseen: { opacity: 0 },
  sections: { marginBottom: 0, flex: 1, alignItems: 'center' },
})
