import { useEffect, useRef, useState } from 'react'
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native'
import type { ExerciseMeta, NextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import { todayScale, MAX_BUDGET } from '../../src/shared/todayScale'
import { planCut, type CutPick } from '../../src/shared/sessionCut'
import type { ActiveWorkout } from './session'
import { Icon } from './icons'
import { colors } from './theme'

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

export function TrainTimeControl({ compact, today, minimum, usual, full, selected, pick, now, passed, disabled, onOpen, onPick }: {
  compact: boolean; today: NextSessionRecommendation; minimum: number; usual: number; full: number; selected: number; pick: CutPick; now: number
  passed: boolean; disabled: boolean; onOpen: () => void; onPick: (next: CutPick) => void
}) {
  const values = todayScale(minimum, full, selected, usual)
  const gesture = useRef({ x: 0, y: 0, left: 0, width: 0 })
  const clock = pick?.kind === 'clock'
  const estimate = minutes(today.compression.estimateSec)
  const label = (min: number) => clock ? clockText(min === selected ? pick.at : deadline(now, min)) : String(min)
  // Taps handled before the next render share these handlers; each must see the choice the previous one made.
  const current = { min: selected, clock }
  const blocked = (min: number, asClock = clock) => disabled || (min > MAX_BUDGET && (asClock || (min !== full && min !== usual)))
  const select = (min: number, asClock = current.clock) => {
    if (blocked(min, asClock)) return
    current.min = min
    current.clock = asClock
    onPick(asClock ? { kind: 'clock', at: deadline(Date.now(), min) } : { kind: 'left', min })
  }
  const warning = passed || !today.compression.fits
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={clock ? 'Finish by, switch to duration' : 'Duration, switch to finish time'}
      disabled={disabled || (!clock && selected > MAX_BUDGET)} onPress={() => select(current.min, !current.clock)} style={[styles.mode, compact && styles.compactMode]}>
      <Text style={styles.caption}>{clock ? 'Finish by' : 'Duration'}</Text>
      <Icon name="arrow-left-right" size={15} />
      <Text style={[styles.caption, { marginLeft: 'auto' }, warning && { color: colors.warning }]}>
        {passed ? 'Time passed' : warning ? `Minimum ${minimum} min` : clock || Math.abs(estimate - selected) > 1 ? `~${estimate} min` : ''}
      </Text>
    </Pressable>
    <View style={[styles.scale, compact && styles.compactScale]} accessibilityRole="radiogroup" accessibilityLabel="Duration"
      onLayout={e => { gesture.current.width = e.nativeEvent.layout.width }}
      onStartShouldSetResponderCapture={({ nativeEvent: e }) => {
        gesture.current.x = e.pageX
        gesture.current.y = e.pageY
        return false
      }}
      onMoveShouldSetResponderCapture={({ nativeEvent: e }) => !disabled && Math.abs(e.pageX - gesture.current.x) > Math.max(8, Math.abs(e.pageY - gesture.current.y))}
      onResponderGrant={e => e.currentTarget.measureInWindow(x => { gesture.current.left = x })}
      onResponderRelease={({ nativeEvent: e }) => {
        const { left, width } = gesture.current
        if (!disabled && width) select(values[Math.max(0, Math.min(values.length - 1, Math.floor((e.pageX - left) / width * values.length)))]!)
      }}>
      {values.map(min => <Pressable key={min} pointerEvents="box-only" accessibilityRole="radio" accessibilityLabel={`${min === selected ? 'Edit' : 'Select'} ${clock ? 'finish time ' + label(min) : min + ' minutes'}`} accessibilityState={{ checked: min === selected }}
        disabled={blocked(min)} onPress={() => min === current.min ? onOpen() : select(min)} style={styles.point}>
        <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.number, min === selected && styles.selected, clock && { fontSize: min === selected ? 25 : 16 }]}>{label(min)}{min === selected && !clock && <Text style={styles.unit}> min</Text>}</Text>
        {min === selected && <View style={styles.mark} />}
      </Pressable>)}
    </View>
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
  scale: { flexDirection: 'row', marginHorizontal: -5, minHeight: 62 },
  compactScale: { minHeight: 48 },
  point: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  number: { fontFamily: 'InstrumentSans_400Regular', fontSize: 20, color: colors.secondary },
  selected: { fontFamily: 'InstrumentSans_700Bold', fontSize: 35, letterSpacing: -1, color: colors.accent },
  unit: { fontFamily: 'InstrumentSans_400Regular', fontSize: 14, letterSpacing: 0 },
  mark: { position: 'absolute', bottom: -1, height: 2, width: 47, backgroundColor: colors.seam },
  row: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 44 },
  pressed: { opacity: 0.6 },
  chip: { alignItems: 'center', flexDirection: 'row', flexShrink: 0, gap: 6, height: 52, paddingHorizontal: 14, borderRadius: 10, backgroundColor: 'rgba(255, 255, 255, 0.07)', boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.05)' },
  chipText: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15, fontVariant: ['tabular-nums'] },
})
