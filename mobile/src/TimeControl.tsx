import { useEffect, useState, type ReactNode } from 'react'
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native'
import type { ExerciseMeta, NextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import { planCut } from '../../src/shared/sessionCut'
import { pluralize } from '../../src/lib/pluralize'
import type { ActiveWorkout } from './session'
import { Icon } from './icons'
import { colors } from './theme'

export const minutes = (sec: number) => Math.round(sec / 60)
export const approx = (today: NextSessionRecommendation) => (today.calibration.source === 'none' ? '~' : '')
// "9 of 16 sets" once today's version drops sets, the plan's count otherwise.
export function setsLabel(today: NextSessionRecommendation, plannedSets: number) {
  const kept = today.compression.sets.reduce((sum, sets) => sum + sets, 0)
  return `${kept < plannedSets ? `${kept} of ${plannedSets}` : plannedSets} ${pluralize(plannedSets, 'set', 'sets')}`
}

// The one time control: the same row on Train and in the session.
function TimeControl({ value, action, boxed, disabled, onOpen }: { value: ReactNode; action: string; boxed?: boolean; disabled?: boolean; onOpen: () => void }) {
  return <View style={[styles.row, boxed && styles.boxed]}>
    <Icon name="clock" size={16} />
    <Text numberOfLines={1} style={styles.value}>{value}</Text>
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onOpen} style={({ pressed }) => [styles.action, (pressed || disabled) && styles.pressed]}>
      <Text style={styles.actionText}>{action}</Text>
    </Pressable>
  </View>
}

// Train's dock: the time alone as the control, left of Start; its action stays in the spoken name.
function TimeChip({ label, action, disabled, onOpen }: { label: string; action: string; disabled?: boolean; onOpen: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${action}`} accessibilityState={{ disabled }} disabled={disabled} onPress={onOpen} style={({ pressed }) => [styles.chip, (pressed || disabled) && styles.pressed]}>
    <Icon name="clock" size={16} />
    <Text numberOfLines={1} style={styles.chipText}>{label}</Text>
  </Pressable>
}

// What Start launches today. `budgetMin` is the time picked, null for the usual day; `passed` marks a finish time
// already reached.
export function TrainTimeControl({ today, budgetMin, passed, disabled, onOpen }: {
  today: NextSessionRecommendation; budgetMin: number | null; passed: boolean; disabled: boolean; onOpen: () => void
}) {
  const { compression } = today
  const label = passed ? 'Time passed' : budgetMin !== null && !compression.fits
    ? `${budgetMin} min`
    : `${approx(today)}${minutes(today.record ? compression.estimateSec : compression.fullEstimateSec)} min`
  // A day that is not the plan as written (a time, a break, a low check-in from an older app) is changed, not shortened.
  return <TimeChip label={label} action={today.record ? 'Change' : 'Shorten'} disabled={disabled} onOpen={onOpen} />
}

// The row of a running workout: what is left, and the only way into Shorten. On Train's dock only the minutes, as a chip.
export function SessionTimeLine({ session, userExercises, boxed, chip, onOpen }: { session: ActiveWorkout; userExercises?: ReadonlyMap<string, ExerciseMeta>; boxed?: boolean; chip?: boolean; onOpen: () => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 15_000)
    const lifecycle = AppState.addEventListener('change', (state) => { if (state === 'active') setNow(Date.now()) })
    return () => { clearInterval(interval); lifecycle.remove() }
  }, [])
  const base = planCut(session, { leftMin: null, clock: false, straight: false }, now, userExercises)
  if (base.openBefore === 0) return null
  const cut = session.compression?.cut
  const finishBy = new Date(now + base.result.fullEstimateSec * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (chip) return <TimeChip label={`~${minutes(base.result.fullEstimateSec)} min left`} action={cut ? 'Change' : 'Shorten'} onOpen={onOpen} />
  return <TimeControl boxed={boxed} action={cut ? 'Change' : 'Shorten'} onOpen={onOpen}
    value={<><Text style={styles.strong}>~{minutes(base.result.fullEstimateSec)} min</Text> left · {cut ? `finish by ${finishBy}` : `${base.openBefore} ${pluralize(base.openBefore, 'set', 'sets')}`}</>} />
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 44 },
  boxed: { minHeight: 48, marginTop: 4, marginBottom: 8, paddingHorizontal: 14, borderRadius: 12, backgroundColor: 'rgba(255, 255, 255, 0.035)' },
  value: { flex: 1, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] },
  strong: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold' },
  action: { minHeight: 44, justifyContent: 'center', paddingLeft: 12 },
  actionText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14 },
  pressed: { opacity: 0.6 },
  chip: { alignItems: 'center', flexDirection: 'row', flexShrink: 0, gap: 6, height: 52, paddingHorizontal: 14, borderRadius: 10, backgroundColor: 'rgba(255, 255, 255, 0.07)', boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.05)' },
  chipText: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15, fontVariant: ['tabular-nums'] },
})
