import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type GestureResponderEvent } from 'react-native'
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { runOnUISync, scheduleOnRN } from 'react-native-worklets'

import { omegaOf, returnSpeed, SHEET_DRAG_ELASTIC, shouldDismissSheet, SPRING } from '../../src/shared/motion'
import { repeatsOpeningTap } from '../../src/shared/workoutPress'
import { glide } from './glide'
import { Icon } from './icons'
import { KeyboardLift } from './KeyboardLift'
import { letGo, type Track } from './sheetDrag'
import { colors } from './theme'
import { getReduceMotion, readReduceMotion } from './useReduceMotion'

type Exit = (() => void) | { commit: () => void }
export type CloseSheet = (action?: Exit) => void
const omega = omegaOf(SPRING.sheet)

// `onBack`, when set, takes Android Back instead of closing the sheet, as a view inside the sheet going back to its list.
export function BottomSheet({ title, mutedTitle, subtitle, onClose, onOpened, onBack, tall = false, ownScroll = false, maxHeight, children }: { title: string; mutedTitle?: boolean; subtitle?: ReactNode; onClose: () => void; onOpened?: () => void; onBack?: () => void; tall?: boolean; ownScroll?: boolean; maxHeight?: number; children: (close: CloseSheet) => ReactNode }) {
  const insets = useSafeAreaInsets()
  const { height: screen } = useWindowDimensions()
  const y = useSharedValue(screen)
  const [shownAt] = useState(() => performance.now())
  const size = useSharedValue(0)
  const motion = useRef({ height: 0, reduced: false, opened: false })
  // Set while the sheet leaves. A finger can still catch it then, unless something waits for it to be gone.
  const closing = useRef<{ action?: Exit } | null>(null)
  const drag = useRef<{ touch: string; from: number; at: number; track: Track } | null>(null)
  const refused = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(refused.current), [])
  const bottom = Math.max(28, insets.bottom + 12)

  const opened = () => {
    if (motion.current.opened || closing.current) return
    motion.current.opened = true
    onOpened?.()
  }
  const closed = () => {
    const leaving = closing.current
    if (!leaving) return
    onClose()
    if (typeof leaving.action === 'function') leaving.action()
    // The owner may keep the sheet, as while saving; left where it is, it would block the screen unseen.
    refused.current = setTimeout(() => {
      closing.current = null
      settle()
    }, 300)
  }
  const settle = (speed?: number) => {
    if (motion.current.reduced) {
      y.value = 0
      opened()
      return
    }
    y.value = glide(0, omega, { speed, near: 1 }, (finished) => {
      'worklet'
      if (finished) scheduleOnRN(opened)
    })
  }
  const dismiss = (speed?: number, action?: Exit) => {
    if (closing.current) return
    closing.current = { action }
    drag.current = null
    if (typeof action === 'object') action.commit()
    if (motion.current.reduced) {
      y.value = motion.current.height
      closed()
      return
    }
    // The window under the sheet takes no touches until it is gone, so it does not slow down into the edge.
    y.value = glide(motion.current.height, omega, { speed, past: 48 }, (finished) => {
      'worklet'
      if (finished) scheduleOnRN(closed)
    })
  }

  const point = (event: GestureResponderEvent, id: string) => {
    const touch = event.nativeEvent.changedTouches.find(({ identifier }) => String(identifier) === id)
    return touch && { t: touch.timestamp, y: touch.pageY }
  }
  const grab = (event: GestureResponderEvent) => {
    if (closing.current?.action || !motion.current.height) return
    closing.current = null
    const from = runOnUISync(() => {
      'worklet'
      cancelAnimation(y)
      return y.value
    })
    const touch = String(event.nativeEvent.identifier)
    drag.current = { touch, from, at: from, track: [{ t: event.nativeEvent.timestamp, y: event.nativeEvent.pageY }] }
  }
  const pull = (event: GestureResponderEvent) => {
    const held = drag.current
    const now = held && point(event, held.touch)
    if (!held || !now) return
    held.track.push(now)
    held.at = Math.max(0, held.from + (now.y - held.track[0]!.y) * SHEET_DRAG_ELASTIC)
    y.value = held.at
  }
  const release = (event: GestureResponderEvent, cancelled: boolean) => {
    const held = drag.current
    if (!held) return
    drag.current = null
    if (cancelled) {
      settle(0)
      return
    }
    const { moved, speed } = letGo(held.track, point(event, held.touch) ?? { t: event.nativeEvent.timestamp, y: held.track.at(-1)!.y })
    if (shouldDismissSheet(moved, speed)) dismiss(speed * SHEET_DRAG_ELASTIC)
    else settle(returnSpeed(held.at, speed * SHEET_DRAG_ELASTIC, omega))
  }

  const place = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }))
  const dim = useAnimatedStyle(() => ({ opacity: size.value ? Math.max(0, Math.min(1, 1 - y.value / size.value)) : 0 }))

  // A short sheet rides the keyboard and keeps 12 px of its bottom padding above it; a tall one stays and its list makes room.
  const content = children(action => dismiss(undefined, action))
  const sheet = <Animated.View accessibilityViewIsModal onLayout={(event) => {
    const measured = event.nativeEvent.layout.height
    if (measured <= 0) return
    const first = !motion.current.height
    motion.current.height = measured
    size.value = measured
    if (!first) return
    y.value = measured
    const cached = getReduceMotion()
    const enter = (reduced: boolean) => {
      motion.current.reduced = reduced
      if (!closing.current) settle(0)
    }
    if (cached !== null) enter(cached)
    else void readReduceMotion().then(enter)
  }} style={[styles.sheet, tall ? { height: Math.min(screen * 0.82, maxHeight ?? screen) } : { paddingBottom: bottom }, place]}>
    <View onStartShouldSetResponder={() => true} onResponderGrant={grab} onResponderMove={pull}
      onResponderRelease={(event) => release(event, false)} onResponderTerminate={(event) => release(event, true)} style={styles.grab}>
      <View style={styles.handle} />
      <Text accessibilityRole="header" numberOfLines={1} style={mutedTitle ? styles.subtitle : styles.title}>{title}</Text>
      {subtitle && <Text numberOfLines={1} style={styles.subtitle}>{subtitle}</Text>}
    </View>
    <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={() => dismiss()} style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
      <Icon name="close" size={18} />
    </Pressable>
    {tall ? <View style={styles.tallBody}>{content}</View>
      : ownScroll ? <View style={{ maxHeight: screen * 0.7 }}>{content}</View>
      : <ScrollView keyboardShouldPersistTaps="handled" style={[styles.body, { maxHeight: screen * 0.7 }]}>{content}</ScrollView>}
  </Animated.View>

  return <Modal animationType="none" navigationBarTranslucent onRequestClose={() => onBack ? onBack() : dismiss()} statusBarTranslucent transparent visible>
    <View style={styles.layer}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, dim]}>
        <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={({ nativeEvent }) => { if (!repeatsOpeningTap(shownAt, nativeEvent.timestamp)) dismiss() }} style={StyleSheet.absoluteFill} />
      </Animated.View>
      {tall ? sheet : <KeyboardLift rest={0} gap={12 - bottom}>{sheet}</KeyboardLift>}
    </View>
  </Modal>
}

const styles = StyleSheet.create({
  layer: { flex: 1, justifyContent: 'flex-end' },
  scrim: { backgroundColor: 'rgba(13, 11, 10, 0.6)' },
  sheet: { backgroundColor: colors.surfaceRaised, borderTopLeftRadius: 24, borderTopRightRadius: 24, boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.08)', paddingHorizontal: 20 },
  grab: { marginHorizontal: -20, paddingBottom: 12, paddingHorizontal: 20, paddingTop: 8 },
  handle: { alignSelf: 'center', backgroundColor: 'rgba(244, 238, 232, 0.28)', borderRadius: 2, height: 4, marginBottom: 12, width: 36 },
  title: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 19, letterSpacing: -0.3, paddingRight: 40 },
  subtitle: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, marginTop: 2, paddingRight: 40 },
  close: { alignItems: 'center', height: 44, justifyContent: 'center', position: 'absolute', right: 8, top: 14, width: 44 },
  pressed: { opacity: 0.6 },
  body: { flexGrow: 0 },
  tallBody: { flex: 1 },
})
