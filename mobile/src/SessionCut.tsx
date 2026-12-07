import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { CUT_STEP_MS, finishByClock, offeredMinutes, planCut, type CutChoice, type CutPick } from '../../src/shared/sessionCut'
import type { ExerciseMeta, NextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import { readExerciseMetadata } from './firebase'
import { pluralize } from '../../src/lib/pluralize'
import type { ActiveWorkout } from './session'
import { approx, minutes, setsLabel } from './TimeControl'
import { CutList } from './TrainList'
import { colors, primaryGradient } from './theme'
import { Icon } from './icons'

const clockLabel = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <Pressable accessibilityRole="switch" accessibilityState={{ checked }} accessibilityLabel={label} onPress={() => onChange(!checked)} style={styles.switchRow}>
    <Text style={styles.switchText}>{label}</Text>
    <View style={[styles.track, checked && styles.trackOn]}><View style={[styles.thumb, checked && styles.thumbOn]} /></View>
  </Pressable>
}

function Choice({ label, checked, first, onPress }: { label: string; checked: boolean; first: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked }} onPress={onPress} style={[styles.timeButton, first && styles.timeFirst, checked && styles.timeChecked]}>
    <Text style={[styles.timeText, checked && styles.timeTextChecked]}>{label}</Text>
  </Pressable>
}

function FinishBy({ pick, clockAt, onPick }: { pick: CutPick; clockAt: number; onPick: (pick: CutPick) => void }) {
  const chosen = pick?.kind === 'clock'
  return <View style={styles.clock}>
    <Text style={styles.clockLabel}>Finish by</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="Five minutes earlier" onPress={() => onPick({ kind: 'clock', at: clockAt - CUT_STEP_MS })} style={styles.step}><Icon name="minus" size={16} color={colors.text} /></Pressable>
    <Pressable accessibilityRole="button" accessibilityState={{ selected: chosen }} accessibilityLabel={`Finish by ${clockLabel(clockAt)}`} onPress={() => onPick({ kind: 'clock', at: clockAt })}
      style={[styles.step, styles.clockTime, chosen && styles.timeChecked]}>
      <Text style={[styles.timeText, chosen && styles.timeTextChecked]}>{clockLabel(clockAt)}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="Five minutes later" onPress={() => onPick({ kind: 'clock', at: clockAt + CUT_STEP_MS })} style={styles.step}><Icon name="plus" size={16} color={colors.text} /></Pressable>
  </View>
}

// The preview scrolls on its own, so the times and the button stay in view under a long list.
function Preview({ switches, children }: { switches: number; children: ReactNode }) {
  const { height } = useWindowDimensions()
  return <ScrollView nestedScrollEnabled style={{ flexGrow: 0, maxHeight: Math.max(96, height * 0.7 - 240 - 52 * switches) }}>{children}</ScrollView>
}

// „Shorten” before a start: the session's times, and Full sets when a break or a low check-in took sets off.
export function TrainTimeSheet({ today, plannedSets, pick, minutesOffered, budgetMin, passed, grouped, canMerge, fullSets, startLabel, startDisabled, preview, onPick, onGrouped, onFullSets, onSkip, onStart, close }: {
  today: NextSessionRecommendation
  plannedSets: number
  pick: CutPick
  minutesOffered: number[]
  budgetMin: number | null
  passed: boolean
  grouped: boolean
  // Grouping into supersets would change today's version.
  canMerge: boolean
  fullSets: boolean
  startLabel: string
  startDisabled: boolean
  // Today's list without buttons, shown once the day differs from the plan.
  preview: ReactNode
  onPick: (pick: CutPick) => void
  onGrouped: (grouped: boolean) => void
  onFullSets: (fullSets: boolean) => void
  onSkip: () => void
  onStart: () => void
  close: (after?: () => void) => void
}) {
  const [now] = useState(() => Date.now())
  const { compression } = today
  const full = minutes(compression.fullEstimateSec)
  const fullSetCount = today.exercises.reduce((sum, exercise) => sum + exercise.sets, 0)
  const clockAt = finishByClock(pick, now, compression.fullEstimateSec)
  const fits = budgetMin === null || compression.fits
  const fullSetsOffered = today.breakDays !== null || today.tone === 'low'

  return <View style={styles.body}>
    <Text style={styles.lead}>{approx(today)}{full} min · {fullSetCount} {pluralize(fullSetCount, 'set', 'sets')}</Text>
    {passed ? <Text accessibilityLiveRegion="polite" style={styles.line}>That time has passed.</Text>
      : !fits ? <Text accessibilityLiveRegion="polite" style={styles.line}><Text style={styles.strong}>Doesn’t fit in {budgetMin} min.</Text> The shortest version takes {approx(today)}{minutes(compression.estimateSec)} min.</Text>
      : today.record ? <Text accessibilityLiveRegion="polite" style={styles.line}><Text style={styles.strong}>{approx(today)}{minutes(compression.estimateSec)} min</Text> · {setsLabel(today, plannedSets)} · Same weights</Text>
      : null}

    {today.record && <Preview switches={Number(canMerge) + Number(fullSetsOffered)}>{preview}</Preview>}

    {canMerge && <Switch label="Supersets" checked={grouped} onChange={onGrouped} />}

    <View accessibilityRole="radiogroup" accessibilityLabel="Time today" style={styles.time}>
      <Choice first label="Usual" checked={pick === null} onPress={() => onPick(null)} />
      {minutesOffered.map((left) => <Choice key={left} first={false} label={`${left} min`} checked={pick?.kind === 'left' && pick.min === left} onPress={() => onPick({ kind: 'left', min: left })} />)}
    </View>
    <FinishBy pick={pick} clockAt={clockAt} onPick={onPick} />
    {fullSetsOffered && <Switch label="Full sets" checked={fullSets} onChange={onFullSets} />}

    <View style={styles.actions}>
      {!fits && <Pressable accessibilityRole="button" onPress={() => close(onSkip)} style={({ pressed }) => [styles.action, styles.actionQuiet, pressed && styles.pressed]}>
        <Text style={[styles.actionText, styles.actionQuietText]}>Skip today</Text>
      </Pressable>}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: startDisabled }} disabled={startDisabled} onPress={() => close(onStart)} style={({ pressed }) => [styles.action, styles.actionPrimary, startDisabled && styles.disabled, pressed && styles.pressed]}>
        <Text numberOfLines={1} style={styles.actionText}>{startLabel}</Text>
      </Pressable>
    </View>
  </View>
}

// Own exercises need their muscles for roles and pairs, as on web and the dashboard; one joining the session reads them again.
export function useUserExerciseMeta(uid: string, session: ActiveWorkout | null): ReadonlyMap<string, ExerciseMeta> | undefined {
  const [userExercises, setUserExercises] = useState<{ key: string; meta: Map<string, ExerciseMeta> } | null>(null)
  const custom = session?.exercises.filter((exercise) => exercise.exerciseSource === 'user').map((exercise) => exercise.exerciseId).join(',') ?? ''
  const key = `${uid}:${custom}`
  useEffect(() => {
    if (!custom) return
    let current = true
    void readExerciseMetadata(uid).then(({ data }) => { if (current) setUserExercises({ key, meta: new Map(data.map((exercise) => [`user:${exercise.id}`, exercise])) }) }, () => {})
    return () => { current = false }
  }, [uid, custom, key])
  return userExercises?.key === key ? userExercises.meta : undefined
}

// „Shorten” in a session, the same sheet as web: the time left, a preview of the rest and one tap that cuts it.
export function SessionCut({ uid, session, disabled, onCut, onFinish, close }: {
  uid: string
  session: ActiveWorkout
  disabled: boolean
  onCut: (choice: CutChoice, now: number, userExercises?: ReadonlyMap<string, ExerciseMeta>) => void
  onFinish: () => void
  close: (after?: () => void) => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const [pick, setPick] = useState<CutPick>(null)
  const [straight, setStraight] = useState(true)
  const meta = useUserExerciseMeta(uid, session)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])

  const choiceAt = (time: number): CutChoice => ({
    leftMin: pick === null ? null : pick.kind === 'left' ? pick.min : Math.max(0, Math.floor((pick.at - time) / 60_000)),
    clock: pick?.kind === 'clock',
    straight,
  })
  const base = planCut(session, { leftMin: null, clock: false, straight: false }, now, meta)
  const remaining = minutes(base.result.fullEstimateSec)
  const choice = choiceAt(now)
  const passed = choice.leftMin !== null && choice.leftMin < 1
  const plan = choice.leftMin !== null && !passed ? planCut(session, choice, now, meta) : null
  const clockAt = finishByClock(pick, now, base.result.fullEstimateSec)
  // Offered whenever grouping would add a superset, also when only the grouped version fits; existing groups stay either way.
  const merged = choice.leftMin !== null && !passed ? planCut(session, { ...choice, straight: false }, now, meta) : null
  const canMerge = merged?.groups.some((group, index) => group && group !== session.exercises[index]?.group) ?? false
  const apply = () => {
    const time = Date.now()
    // A finish time that ran out since the preview would cut every open set; show that instead.
    if (choiceAt(time).leftMin! < 1) { setNow(time); return }
    onCut(choiceAt(time), time, meta)
    close()
  }

  return <View style={styles.body}>
    <Text style={styles.lead}>~{remaining} min of work left · {base.openBefore} {pluralize(base.openBefore, 'set', 'sets')}</Text>
    {passed ? <Text accessibilityLiveRegion="polite" style={styles.line}>That time has passed.</Text>
      : plan && !plan.changed && plan.result.fits ? <Text accessibilityLiveRegion="polite" style={styles.line}><Text style={styles.strong}>You have time.</Text> The rest takes ~{minutes(plan.result.estimateSec)} min.</Text>
      : plan && plan.openAfter === 0 ? <Text accessibilityLiveRegion="polite" style={styles.line}><Text style={styles.strong}>Nothing more fits.</Text> Finish here.</Text>
      : plan && !plan.result.fits ? <Text accessibilityLiveRegion="polite" style={styles.line}><Text style={styles.strong}>Doesn’t fit in {choice.leftMin} min.</Text> The shortest finish takes ~{minutes(plan.result.estimateSec)} min.</Text>
      : plan ? <Text accessibilityLiveRegion="polite" style={styles.line}><Text style={styles.strong}>~{minutes(plan.result.estimateSec)} min</Text> · {plan.openAfter} of {plan.openBefore} sets left · Same weights</Text>
      : null}

    {plan?.changed && plan.openAfter > 0 && <Preview switches={Number(canMerge)}><CutList session={session} plan={plan} /></Preview>}

    {canMerge && <Switch label="Supersets" checked={!straight} onChange={(grouped) => setStraight(!grouped)} />}

    <View accessibilityRole="radiogroup" accessibilityLabel="Time left" style={styles.time}>
      {offeredMinutes((left) => planCut(session, { leftMin: left, clock: false, straight }, now, meta).result, pick).map((left, index) => <Choice key={left} first={index === 0} label={`${left} min`} checked={pick?.kind === 'left' && pick.min === left} onPress={() => setPick({ kind: 'left', min: left })} />)}
    </View>
    <FinishBy pick={pick} clockAt={clockAt} onPick={setPick} />

    {/* The time controls and the button stay put under the thumb; what changes grows above them. */}
    <View style={styles.actions}>
      {plan && !plan.result.fits && plan.openAfter > 0 && <Pressable accessibilityRole="button" disabled={disabled} onPress={() => close(onFinish)} style={({ pressed }) => [styles.action, styles.actionQuiet, pressed && styles.pressed]}>
        <Text style={[styles.actionText, styles.actionQuietText]}>Finish</Text>
      </Pressable>}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: disabled || !plan?.changed }} disabled={disabled || !plan?.changed} onPress={apply} style={({ pressed }) => [styles.action, styles.actionPrimary, (disabled || !plan?.changed) && styles.disabled, pressed && styles.pressed]}>
        <Text style={styles.actionText}>{plan?.changed && plan.openAfter === 0 ? 'End here' : 'Shorten the rest'}</Text>
      </Pressable>
    </View>
  </View>
}

const styles = StyleSheet.create({
  body: { gap: 8, paddingBottom: 4 },
  lead: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'], marginTop: -4 },
  time: { flexDirection: 'row', gap: 4 },
  timeButton: { flexGrow: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, borderRadius: 12, backgroundColor: 'rgba(255, 255, 255, 0.07)', boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.05)' },
  timeFirst: { flexGrow: 1.6 },
  timeChecked: { backgroundColor: colors.accent, boxShadow: '0 2px 6px rgba(0, 0, 0, 0.35)' },
  timeText: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 14, fontVariant: ['tabular-nums'] }, timeTextChecked: { color: colors.onPrimary },
  clock: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingLeft: 4 },
  clockLabel: { flex: 1, color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  step: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: 'rgba(255, 255, 255, 0.07)' },
  clockTime: { minWidth: 76, paddingHorizontal: 12 },
  line: { paddingTop: 6, paddingHorizontal: 4, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'] },
  strong: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold' },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 44, paddingHorizontal: 4 },
  switchText: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  track: { width: 36, height: 20, borderRadius: 999, backgroundColor: colors.surfaceHigh }, trackOn: { backgroundColor: colors.accent },
  thumb: { position: 'absolute', top: 3, left: 3, width: 14, height: 14, borderRadius: 7, backgroundColor: colors.muted }, thumbOn: { backgroundColor: colors.surface, transform: [{ translateX: 16 }] },
  actions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  action: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 15, paddingHorizontal: 18 },
  actionPrimary: { backgroundColor: colors.primaryEnd, experimental_backgroundImage: primaryGradient },
  actionQuiet: { flexGrow: 0, flexBasis: 136, backgroundColor: 'rgba(255, 255, 255, 0.09)' },
  actionText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_700Bold', fontSize: 16 }, actionQuietText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold' },
  pressed: { opacity: 0.82 }, disabled: { opacity: 0.55 },
})
