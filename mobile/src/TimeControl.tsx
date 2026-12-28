import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { AppState, Pressable, StyleSheet, Text, View, type NativeTouchEvent } from 'react-native'
import Animated, { useAnimatedStyle, useEvent, useSharedValue, type SharedValue } from 'react-native-reanimated'
import { scheduleOnUI } from 'react-native-worklets'
import type { ExerciseMeta, NextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import { TODAY_MOTION } from '../../src/shared/motion'
import { isScaleDrag, scalePoint, todayScale, MAX_BUDGET } from '../../src/shared/todayScale'
import { planCut, type CutPick } from '../../src/shared/sessionCut'
import type { ActiveWorkout } from './session'
import { glide } from './glide'
import { timeTick } from './haptics'
import { Icon } from './icons'
import { catchUp, MARK } from './scaleMark'
import { ScaleTouch, type Finger } from './ScaleTouch'
import { colors } from './theme'
import { useReduceMotion } from './useReduceMotion'

export const minutes = (sec: number) => Math.round(sec / 60)
const deadline = (now: number, min: number) => Math.ceil(now / 60000) * 60000 + min * 60000
export const clockText = (at: number) => new Date(at).toTimeString().slice(0, 5)

// Train's dock: the time alone as the control, left of Start; its action stays in the spoken name.
function TimeChip({ label, action, disabled, onOpen }: { label: string; action: string; disabled?: boolean; onOpen: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${action}`} accessibilityState={{ disabled }} disabled={disabled} onPress={onOpen} style={({ pressed }) => [styles.chip, (pressed || disabled) && styles.pressed]}>
    <Icon name="clock" size={16} />
    <Text numberOfLines={1} style={styles.chipText}>{label}</Text>
  </Pressable>
}

interface Mark { grab: (finger: number, at: number) => void }

// The points and the line under the chosen time. `hand` is where the line is led, `gap` how far it still has to catch up
// with the finger. JS decides when a drag begins, what it chooses and where the line rests; in between the UI thread leads
// it, because building the chosen day takes JS several frames.
// Each release is a new `released`, so a drag that began and ended within one render still sends the mark to rest.
function ScaleTrack({ ref, rest, width, cell, dragging, released, disabled, children }: { ref: Ref<Mark>; rest: number; width: number; cell: number; dragging: boolean; released: { speed: number } | null; disabled: boolean; children: ReactNode }) {
  const reduced = useReduceMotion() !== false
  const measured = width > 0
  // Null until the scale has its width.
  const hand = useSharedValue<number | null>(null)
  const gap = useSharedValue(0)
  // The last touch seen here, and the finger that leads the mark.
  const seen = useSharedValue<Finger | null>(null)
  const leader = useSharedValue<number | null>(null)
  const settled = useRef(released)
  // Shared, so the handler registered on the first render never has to change under a finger.
  const still = useSharedValue(reduced)
  useLayoutEffect(() => { still.value = reduced }, [still, reduced])
  const lead = (at: number, grabbed: boolean) => {
    'worklet'
    const from = catchUp(hand.value ?? at, gap.value, at, grabbed)
    hand.value = at
    if (still.value) gap.value = 0
    else if (from !== null) {
      // Reanimated starts nothing from a value that is already at the target.
      if (gap.value === 0) gap.value = from
      gap.value = glide(0, TODAY_MOTION.catch, { from, settle: true })
    }
  }
  const touch = useEvent<Finger>((event) => {
    'worklet'
    seen.value = { finger: event.finger, at: event.at, phase: event.phase }
    if (event.finger !== leader.value) return
    if (event.phase !== 'cancel') lead(event.at, false)
    if (event.phase !== 'move') leader.value = null
  }, ['onFinger'])
  useImperativeHandle(ref, () => ({
    // The finger may have gone on, or away, before JS got here.
    grab: (finger, at) => scheduleOnUI(() => {
      'worklet'
      const now = seen.value?.finger === finger ? seen.value : null
      lead(now && now.phase !== 'cancel' ? now.at : at, true)
      leader.value = now?.phase === 'move' ? finger : null
    }),
  }))
  // A scale locked under the finger stays where it is.
  useLayoutEffect(() => { if (disabled) scheduleOnUI(() => { 'worklet'; leader.value = null }) }, [leader, disabled])
  // Goes to rest from its place and speed at that moment, after a drag as after a tap.
  useLayoutEffect(() => {
    if (dragging || !measured) return
    const thrown = released !== settled.current && released ? released.speed : null
    settled.current = released
    scheduleOnUI(() => {
      'worklet'
      leader.value = null
      if (reduced || hand.value === null) hand.value = rest
      else if (thrown === null) hand.value = glide(rest, TODAY_MOTION.mark)
      else {
        const at = hand.value + gap.value
        gap.value = 0
        hand.value = at
        hand.value = glide(rest, TODAY_MOTION.mark, { speed: thrown, settle: true })
      }
    })
  }, [hand, gap, leader, measured, rest, dragging, released, reduced])
  return <ScaleTouch onFinger={touch} style={styles.track}>
    {children}
    {measured && <ScaleMark hand={hand} gap={gap} rest={rest} first={cell / 2} last={width - cell / 2} />}
  </ScaleTouch>
}

function ScaleMark({ hand, gap, rest, first, last }: { hand: SharedValue<number | null>; gap: SharedValue<number>; rest: number; first: number; last: number }) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.min(last, Math.max(first, (hand.value ?? rest) + gap.value)) - MARK / 2 }],
  }), [first, last])
  return <Animated.View pointerEvents="none" style={[styles.mark, style]} />
}

export function TrainTimeControl<Choice extends { pick: CutPick }>({ compact, today, minimum, usual, full, selected, choice, now, passed, disabled, onOpen, onPick, onBack }: {
  compact: boolean; today: NextSessionRecommendation; minimum: number; usual: number; full: number; selected: number; choice: Choice; now: number
  passed: boolean; disabled: boolean; onOpen: () => void
  // `from` is the choice a drag began with: the times passed on the way are previews of one choice, not choices.
  onPick: (next: CutPick, from?: Choice) => void; onBack: (from: Choice) => void
}) {
  // The points stay put under the finger; a day that got another length replaces them.
  const [held, setHeld] = useState<{ values: number[]; index: number; usual: number; full: number } | null>(null)
  const [released, setReleased] = useState<{ speed: number } | null>(null)
  const hold = held?.usual === usual && held.full === full ? held : null
  const values = hold?.values ?? todayScale(minimum, full, selected, usual)
  const index = hold?.index ?? values.indexOf(selected)
  const scale = useRef<View>(null)
  const mark = useRef<Mark>(null)
  const [width, setWidth] = useState(0)
  // Measured before the first frame, so the mark never shows without its place.
  useLayoutEffect(() => { scale.current?.measure((_x, _y, measured) => setWidth(measured || 0)) }, [])
  const touch = useRef({ x: 0, y: 0 })
  const drag = useRef<{ finger: string; left: number; from: Choice; min: number; index: number; at: number; time: number; speed: number } | null>(null)
  const { pick } = choice
  const clock = pick?.kind === 'clock'
  const estimate = minutes(today.compression.estimateSec)
  const label = (min: number) => clock ? clockText(min === selected ? pick.at : deadline(now, min)) : String(min)
  // Taps handled before the next render share these handlers; each must see the choice the previous one made.
  const current = { min: values[index] ?? selected, clock }
  const blocked = (min: number, asClock = clock) => disabled || (min > MAX_BUDGET && (asClock || (min !== full && min !== usual)))
  const select = (min: number, asClock = current.clock, from?: Choice) => {
    if (blocked(min, asClock)) return
    current.min = min
    current.clock = asClock
    onPick(asClock ? { kind: 'clock', at: deadline(Date.now(), min) } : { kind: 'left', min }, from)
  }
  const follow = (event: NativeTouchEvent, phase: 'grab' | 'move' | 'up') => {
    const start = drag.current
    const finger = start && event.changedTouches.find((changed) => changed.identifier === start.finger)
    if (!start || !finger || disabled || !width) return
    const at = Math.max(0, Math.min(width, finger.pageX - start.left))
    if (phase === 'grab') mark.current?.grab(Number(finger.identifier), at)
    if (phase === 'move' && finger.timestamp > start.time) start.speed = (at - start.at) / (finger.timestamp - start.time) * 1000
    if (phase !== 'up') {
      start.at = at
      start.time = finger.timestamp
    }
    const next = scalePoint(at / width, values.length)
    if (next === start.index || blocked(values[next]!)) return
    start.index = next
    setHeld({ values, index: next, usual, full })
    timeTick()
    if (values[next] === start.min) {
      current.min = start.min
      onBack(start.from)
    } else select(values[next]!, clock, start.from)
  }
  const release = (event: NativeTouchEvent, cancelled: boolean) => {
    const start = drag.current
    if (!start) return
    // The last move may be predicted; only the finger up says where the finger was, for the choice as for the mark.
    if (!cancelled) follow(event, 'up')
    drag.current = null
    // A finger that stopped before it let go throws nothing.
    setReleased({ speed: event.timestamp - start.time < 50 ? start.speed : 0 })
    setHeld(null)
    if (cancelled && !disabled) onBack(start.from)
  }
  const warning = passed || !today.compression.fits
  const cell = width / values.length
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={clock ? 'Finish by, switch to duration' : 'Duration, switch to finish time'}
      disabled={disabled || (!clock && selected > MAX_BUDGET)} onPress={() => select(current.min, !current.clock)} style={[styles.mode, compact && styles.compactMode]}>
      <Text style={styles.caption}>{clock ? 'Finish by' : 'Duration'}</Text>
      <Icon name="arrow-left-right" size={15} />
      <Text style={[styles.caption, { marginLeft: 'auto' }, warning && { color: colors.warning }]}>
        {passed ? 'Time passed' : warning ? `Minimum ${minimum} min` : clock || Math.abs(estimate - selected) > 1 ? `~${estimate} min` : ''}
      </Text>
    </Pressable>
    <ScaleTrack ref={mark} rest={(index + 0.5) * cell} width={width} cell={cell} dragging={held !== null} released={released} disabled={disabled}>
    <View ref={scale} style={[styles.scale, compact && styles.compactScale]} accessibilityRole="radiogroup" accessibilityLabel="Duration"
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponderCapture={({ nativeEvent: e }) => {
        if (!drag.current) touch.current = { x: e.pageX, y: e.pageY }
        return false
      }}
      onMoveShouldSetResponderCapture={({ nativeEvent: e }) => !disabled && !drag.current && isScaleDrag(e.pageX - touch.current.x, e.pageY - touch.current.y, 8)}
      onResponderGrant={({ currentTarget, nativeEvent: e }) => currentTarget.measureInWindow(left => {
        drag.current = { finger: e.identifier, left, from: choice, min: selected, index, at: 0, time: e.timestamp, speed: 0 }
        setHeld({ values, index, usual, full })
        follow(e, 'grab')
      })}
      onResponderMove={({ nativeEvent: e }) => follow(e, 'move')}
      onResponderTerminationRequest={() => false}
      onResponderRelease={({ nativeEvent: e }) => release(e, false)}
      onResponderTerminate={({ nativeEvent: e }) => release(e, true)}>
      {values.map((min, i) => <Pressable key={min} pointerEvents="box-only" accessibilityRole="radio" accessibilityLabel={`${i === index ? 'Edit' : 'Select'} ${clock ? 'finish time ' + label(min) : min + ' minutes'}`} accessibilityState={{ checked: i === index }}
        disabled={blocked(min)} onPress={() => min === current.min ? onOpen() : select(min)} style={styles.point}>
        <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.number, i === index && styles.selected, clock && { fontSize: i === index ? 25 : 16 }]}>{label(min)}{i === index && !clock && <Text style={styles.unit}> min</Text>}</Text>
      </Pressable>)}
    </View>
    </ScaleTrack>
  </>
}

// The row of a running workout: what is left, and the only way into Shorten. On Train's dock only the minutes, as a chip.
export function SessionTimeLine({ session, userExercises, chip, onOpen }: { session: ActiveWorkout; userExercises?: ReadonlyMap<string, ExerciseMeta>; chip?: boolean; onOpen: () => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 15_000)
    const lifecycle = AppState.addEventListener('change', (state) => { if (state === 'active') setNow(Date.now()) })
    return () => { clearInterval(interval); lifecycle.remove() }
  }, [])
  const base = planCut(session, { leftMin: null, clock: false, straight: false }, now, userExercises)
  if (base.openBefore === 0) return null
  const cut = session.compression?.cut
  const label = `~${minutes(base.result.fullEstimateSec)} min left`
  if (chip) return <TimeChip label={label} action={cut ? 'Change' : 'Shorten'} onOpen={onOpen} />
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}, Shorten`} style={styles.row} onPress={onOpen}>
    <Text style={styles.caption}>{label}</Text>
    <Icon name="adjust" size={18} />
  </Pressable>
}

const styles = StyleSheet.create({
  mode: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8, marginTop: 24 },
  compactMode: { marginTop: 0 },
  caption: { color: colors.secondary, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  track: { marginHorizontal: -5 },
  scale: { flexDirection: 'row', minHeight: 62 },
  compactScale: { minHeight: 48 },
  point: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  number: { fontFamily: 'InstrumentSans_400Regular', fontSize: 20, color: colors.secondary },
  selected: { fontFamily: 'InstrumentSans_700Bold', fontSize: 35, letterSpacing: -1, color: colors.accent },
  unit: { fontFamily: 'InstrumentSans_400Regular', fontSize: 14, letterSpacing: 0 },
  mark: { position: 'absolute', left: 0, bottom: -1, height: 2, width: MARK, backgroundColor: colors.seam },
  row: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 44 },
  pressed: { opacity: 0.6 },
  chip: { alignItems: 'center', flexDirection: 'row', flexShrink: 0, gap: 6, height: 52, paddingHorizontal: 14, borderRadius: 10, backgroundColor: 'rgba(255, 255, 255, 0.07)', boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.05)' },
  chipText: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15, fontVariant: ['tabular-nums'] },
})
