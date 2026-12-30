import { SelectOnFocusInput } from './SelectOnFocusInput'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { AppState, Pressable, ScrollView, StyleSheet, Text, View, type GestureResponderEvent, type TextInput } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { captureWorkoutTouch, workoutMove } from '../../src/shared/workoutPress'
import { addsWork, CUT_STEP_MS, cutClock, cutPoints, cutSheet, pickBudget, remainingMinutes, type CutChoice, type CutPick } from '../../src/shared/sessionCut'
import type { ExerciseMeta } from '../../src/shared/nextSessionRecommendation'
import { readExerciseMetadata } from './firebase'
import { pluralize } from '../../src/lib/pluralize'
import type { ActiveWorkout } from './session'
import { BottomSheet, type CloseSheet } from './BottomSheet'
import { clockText, TimeScale } from './TimeControl'
import { CutList, Tally } from './TrainList'
import { MAX_BUDGET, finishTime } from '../../src/shared/todayScale'
import { colors, fieldColors, primaryGradient } from './theme'
import { Icon } from './icons'

const minutesPick = (value: string): CutPick => /^\d{1,3}$/.test(value) && +value > 0 && +value <= MAX_BUDGET ? { kind: 'left', min: +value } : null

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean, event: GestureResponderEvent) => void }) {
  return <Pressable accessibilityRole="switch" accessibilityState={{ checked }} accessibilityLabel={label} onPress={(event) => onChange(!checked, event)} style={styles.switchRow}>
    <Text style={styles.switchText}>{label}</Text>
    <View style={[styles.track, checked && styles.trackOn]}><View style={[styles.thumb, checked && styles.thumbOn]} /></View>
  </Pressable>
}

export function TrainTimeSheet({ pick, minimum, selected, grouped, canMerge, onApply, close }: {
  pick: CutPick; minimum: number; selected: number; grouped: boolean; canMerge: boolean
  onApply: (value: CutPick, grouped: boolean) => void; close: (after?: () => void) => void
}) {
  const clock = pick?.kind === 'clock'
  const [value, setValue] = useState(clock ? clockText(pick.at) : String(selected))
  const [merge, setMerge] = useState(grouped)
  const read = (at: number): CutPick => clock ? finishTime(value, at) : minutesPick(value)
  const now = Date.now()
  const valid = read(now)
  const apply = () => {
    const next = read(Date.now())
    if (next) close(() => onApply(next, merge))
  }
  return <View style={styles.body}>
    <SelectOnFocusInput accessibilityLabel={clock ? 'Finish by' : 'Available minutes'} value={value} onChangeText={setValue}
      keyboardType={clock ? 'default' : 'number-pad'} placeholder={clock ? 'HH:MM' : 'Minutes'} placeholderTextColor={colors.muted} maxLength={clock ? 5 : 3}
      onSubmitEditing={apply} {...fieldColors} style={styles.custom} />
    <Text accessibilityLiveRegion="polite" style={styles.line}>{!valid ? clock ? 'Use HH:MM within the next four hours.' : 'Enter 1–240 minutes.'
      : (pickBudget(valid, now) ?? 0) < minimum ? `Minimum ${minimum} min` : 'Only for this workout'}</Text>
    {canMerge && <Switch label="Supersets" checked={merge} onChange={setMerge} />}
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" onPress={() => close()} style={[styles.action, styles.actionQuiet]}><Text style={styles.actionQuietText}>Cancel</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={!valid} onPress={apply} style={[styles.action, styles.actionPrimary, !valid && styles.disabled]}><Text style={styles.actionText}>Apply</Text></Pressable>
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

// The exact time, over the sheet it changes: closing it any way but "Preview changes" leaves the preview as it was.
function CutTimeSheet({ clock, initial, now, refresh, onApply, onClose }: {
  clock: boolean; initial: string; now: number; refresh: (time: number) => void; onApply: (pick: CutPick) => void; onClose: () => void
}) {
  const input = useRef<TextInput>(null)
  const [value, setValue] = useState(initial)
  const read = (time: number) => {
    const pick = clock ? finishTime(value, time) : minutesPick(value)
    // A finish time within this minute leaves nothing to plan.
    return pick?.kind === 'clock' && pick.at - time < 60_000 ? null : pick
  }
  const pick = read(now)
  const step = (by: number) => {
    const time = Date.now()
    const typed = finishTime(value, time)
    const at = (typed?.kind === 'clock' ? typed.at : cutClock(5, time)) + by
    setValue(clockText(Math.max(cutClock(1, time), Math.min(at, (Math.floor(time / 60_000) + MAX_BUDGET) * 60_000))))
    refresh(time)
  }
  const stepButton = (label: string, name: string, by: number) => <Pressable accessibilityRole="button" accessibilityLabel={name} onPress={() => step(by)} style={({ pressed }) => [styles.step, pressed && styles.pressed]}>
    <Text style={styles.stepText}>{label}</Text>
  </Pressable>
  return <BottomSheet title={clock ? 'Finish by' : 'Time available'} onOpened={() => input.current?.focus()} onClose={onClose}>{(close) => {
    const apply = () => {
      const time = Date.now()
      const next = read(time)
      if (next) close(() => onApply(next))
      else refresh(time)
    }
    return <View style={styles.body}>
      <View style={styles.editor}>
        {clock && stepButton('−5', 'Five minutes earlier', -CUT_STEP_MS)}
        <SelectOnFocusInput ref={input} accessibilityLabel={clock ? 'Finish by' : 'Available minutes'} value={value} onChangeText={setValue}
          keyboardType={clock ? 'default' : 'number-pad'} placeholder={clock ? 'HH:MM' : 'Minutes'} placeholderTextColor={colors.muted} maxLength={clock ? 5 : 3}
          onSubmitEditing={apply} {...fieldColors} style={[styles.custom, styles.flex]} />
        {clock && stepButton('+5', 'Five minutes later', CUT_STEP_MS)}
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.line}>{!pick ? clock ? 'Choose a time 1 minute to 4 hours from now.' : 'Enter 1–240 minutes.'
        : pick.kind === 'clock' ? `${pickBudget(pick, now)} min left` : `Finish by ${clockText(cutClock(pick.min, now))}`}</Text>
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={() => close()} style={[styles.action, styles.actionQuiet]}><Text style={styles.actionQuietText}>Cancel</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: !pick }} disabled={!pick} onPress={workoutMove(apply, 'dock')} style={[styles.action, styles.actionPrimary, !pick && styles.disabled]}>
          <Text adjustsFontSizeToFit numberOfLines={1} style={styles.actionText}>Preview changes</Text>
        </Pressable>
      </View>
    </View>
  }}</BottomSheet>
}

interface Asked { pick: CutPick; grouped: boolean; clock: boolean }

// „Adjust time” in a session, the same sheet as web: the time left, a preview of the rest and one tap that cuts it.
export function SessionCut({ uid, session: live, disabled, onCut, onFinish, onDiscard, onClose }: {
  uid: string
  session: ActiveWorkout
  disabled: boolean
  onCut: (choice: CutChoice, now: number, userExercises?: ReadonlyMap<string, ExerciseMeta>) => void
  onFinish: () => void
  onDiscard: () => void
  onClose: () => void
}) {
  const bottom = Math.max(28, useSafeAreaInsets().bottom + 12)
  const [leaving, setLeaving] = useState<ActiveWorkout | null>(null)
  const session = leaving ?? live
  const meta = useUserExerciseMeta(uid, session)
  const [now, setNow] = useState(() => Date.now())
  const [asked, setAsked] = useState<Asked>({ pick: null, grouped: false, clock: false })
  const [editing, setEditing] = useState(false)
  const at = (time: number, pick = asked.pick, grouped = asked.grouped) => cutSheet(session, pick, grouped, time, meta)
  const sheet = at(now)
  const { base, plan, choice, action, alternative, stop, mismatch, passed, canMerge, logged } = sheet

  // The scale's end and the sheet's height stay as they were when it opened; own exercises' muscles may come in later.
  const opening = () => ({ meta, full: remainingMinutes(base.result.fullEstimateSec), rows: base.before.filter((sets, index) => sets > base.done[index]!).length })
  const [opened, setOpened] = useState(opening)
  if (opened.meta !== meta) setOpened(opening)
  const { full } = opened

  // Null when time changed what the buttons do. Then they show it first, and a tap already on its way does nothing.
  const review = useRef(0)
  const seen = useRef({ key: sheet.key, asked })
  useLayoutEffect(() => {
    if (seen.current.asked === asked && seen.current.key !== sheet.key) review.current = performance.now() + 300
    seen.current = { key: sheet.key, asked }
  }, [sheet.key, asked])
  const refresh = (time: number) => {
    const fresh = at(time)
    setNow(time)
    if (fresh.key === sheet.key) return fresh
    return null
  }
  const tick = useEffectEvent(() => {
    const time = Date.now()
    if (!editing && plan && addsWork(plan, at(time).plan)) return
    setNow(time)
  })
  useEffect(() => {
    const timer = setInterval(() => tick(), 15_000)
    const lifecycle = AppState.addEventListener('change', (state) => { if (state === 'active') tick() })
    return () => { clearInterval(timer); lifecycle.remove() }
  }, [])

  const choose = (pick: CutPick, clock: boolean, from = asked) => {
    const time = Date.now()
    setNow(time)
    // Supersets are agreed to for the time that offered them.
    setAsked({ pick, clock, grouped: from.grouped && at(time, pick, true).canMerge })
  }
  const selected = choice.leftMin ?? full
  const clockAt = (min: number) => asked.pick?.kind === 'clock' && min === selected ? asked.pick.at : cutClock(min, now)
  const sets = (count: number) => `${count} ${pluralize(count, 'set', 'sets')}`

  const act = (what: typeof action | 'discard', close: CloseSheet) => (event: GestureResponderEvent) => {
    if (leaving || performance.now() < review.current) return
    workoutMove(() => {
      if (what === 'keep') close()
      else if (what === 'edit') setEditing(true)
      else if (what === 'discard') close(onDiscard)
      else {
        const time = Date.now()
        const fresh = refresh(time)
        if (!fresh) return
        if (what === 'save') close({ commit: onFinish })
        else close({ commit: () => {
          setLeaving(session)
          onCut(fresh.choice, time, meta)
        } })
      }
    }, 'dock')(event)
  }

  return <>
    <BottomSheet tall maxHeight={340 + bottom + Math.max(2, opened.rows) * 44} title={stop ? 'Nothing more fits' : 'Adjust time'} onClose={onClose}>{(close) => {
      const off = action === 'choose' || (disabled && (action === 'cut' || action === 'save'))
      const other = alternative && <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={act(alternative, close)} style={({ pressed }) => [styles.other, (pressed || disabled) && styles.disabled]}>
        <Text style={styles.otherText}>{sheet.alternateLabel}</Text>
      </Pressable>
      return <View onStartShouldSetResponderCapture={captureWorkoutTouch} style={styles.flex}>
        <Text style={styles.lead}>
          {stop ? `${logged} of ${sets(logged + base.openBefore)} logged` : logged ? `${sets(logged)} logged` : 'No sets logged'}
          {!stop && (mismatch ? <Text style={styles.warning}> · Minimum ~{sheet.minutes} min</Text> : ` · ~${sheet.minutes} min of work`)}
        </Text>
        {!stop && <View accessible accessibilityLiveRegion="polite" style={styles.total}>
          {passed ? <Text style={styles.warning}>That time has passed.</Text>
            : plan && !plan.changed && !mismatch ? <Text style={styles.totalFits}>All {sets(base.openBefore)} fit</Text>
            : <>
              <Text style={styles.totalLabel}>Remaining sets</Text>
              {plan && plan.openAfter !== base.openBefore && <><Text style={styles.totalBefore}>{base.openBefore}</Text><Icon name="arrow-right" size={18} color={colors.mutedSoft} /></>}
              <Tally value={plan?.openAfter ?? base.openBefore} style={styles.totalAfter} />
            </>}
        </View>}
        <ScrollView style={styles.flex}><CutList session={session} plan={plan ?? base} /></ScrollView>

        {/* The scale and the button stay put under the thumb; what changes grows above them. */}
        <View style={[styles.footer, { paddingBottom: bottom }]}>
          {canMerge && other && <View style={styles.otherRow}>{other}</View>}
          <TimeScale name="Time available" compact editMark points={cutPoints(sheet.shorter, full, choice.leftMin)} scope={String(full)} selected={selected} choice={asked}
            clock={asked.clock} clockAt={clockAt} disabled={disabled}
            extra={canMerge ? <Switch label="Supersets" checked={asked.grouped} onChange={(grouped, event) => workoutMove(() => setAsked((current) => ({ ...current, grouped })))(event)} /> : other}
            onSelect={(min, clock, from) => choose(min === full || min < 1 ? null : clock ? { kind: 'clock', at: cutClock(min, Date.now()) } : { kind: 'left', min }, clock, from)}
            onBack={setAsked} onOpen={() => setEditing(true)} />
          <View style={styles.rule} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: off }} disabled={off} onPress={act(action, close)} style={({ pressed }) => [styles.action, styles.main, styles.actionPrimary, off && styles.disabled, pressed && styles.pressed]}>
            <Text adjustsFontSizeToFit numberOfLines={1} style={styles.actionText}>{sheet.label}</Text>
          </Pressable>
        </View>
      </View>
    }}</BottomSheet>
    {editing && <CutTimeSheet clock={asked.clock} initial={asked.clock ? clockText(clockAt(selected)) : String(selected)} now={now} refresh={refresh}
      onApply={(pick) => choose(pick, asked.clock)} onClose={() => setEditing(false)} />}
  </>
}

const styles = StyleSheet.create({
  custom: { minHeight: 64, color: colors.text, fontSize: 30, textAlign: 'center', fontFamily: 'InstrumentSans_600SemiBold', backgroundColor: colors.background, borderRadius: 12 },
  body: { gap: 8, paddingBottom: 4 },
  flex: { flex: 1 },
  lead: { marginTop: -10, paddingBottom: 12, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] }, warning: { color: colors.warning },
  total: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  totalLabel: { flex: 1, color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 14 },
  totalFits: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  totalBefore: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 19, fontVariant: ['tabular-nums'] },
  totalAfter: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 26, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  footer: { paddingTop: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  other: { minHeight: 44, justifyContent: 'center' }, otherRow: { alignItems: 'flex-end' },
  otherText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14 },
  rule: { height: StyleSheet.hairlineWidth, marginBottom: 16, backgroundColor: colors.line },
  editor: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  step: { minWidth: 56, minHeight: 64, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: 'rgba(255, 255, 255, 0.07)' },
  stepText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16, fontVariant: ['tabular-nums'] },
  line: { paddingTop: 6, paddingHorizontal: 4, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'] },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 44, paddingHorizontal: 4 },
  switchText: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  track: { width: 36, height: 20, borderRadius: 999, backgroundColor: colors.surfaceHigh }, trackOn: { backgroundColor: colors.accent },
  thumb: { position: 'absolute', top: 3, left: 3, width: 14, height: 14, borderRadius: 7, backgroundColor: colors.muted }, thumbOn: { backgroundColor: colors.surface, transform: [{ translateX: 16 }] },
  actions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  action: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 15, paddingHorizontal: 18 },
  main: { flex: 0 },
  actionPrimary: { backgroundColor: colors.primaryEnd, experimental_backgroundImage: primaryGradient },
  actionQuiet: { flexGrow: 0, flexBasis: 136, backgroundColor: 'rgba(255, 255, 255, 0.09)' },
  actionText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_700Bold', fontSize: 16 }, actionQuietText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold' },
  pressed: { opacity: 0.82 }, disabled: { opacity: 0.55 },
})
