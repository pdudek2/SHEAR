import { useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type GestureResponderEvent, type LayoutChangeEvent, type StyleProp, type TextStyle } from 'react-native'
import Animated, { Easing, FadeInDown, FadeInRight, FadeInUp, FadeOut, LayoutAnimationConfig, ReduceMotion, StretchInX, useAnimatedStyle, useSharedValue, withDelay, withTiming, type LayoutAnimation, type LayoutAnimationsValues, type SharedValue } from 'react-native-reanimated'
import { scheduleOnUI } from 'react-native-worklets'
import { rowsStart, TODAY_MOTION } from '../../src/shared/motion'
import type { NextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import type { CutPlan } from '../../src/shared/sessionCut'
import type { weekMeasure } from '../../src/shared/week'
import { sessionBlocks } from '../../src/shared/workoutDisplay'
import { workoutMove } from '../../src/shared/workoutPress'
import { chooseExercise, resumeRows } from '../../src/shared/workoutSelection'
import { useWorkoutSelection } from './runtime'
import { kgStringToDisplayWeight } from '../../src/shared/weightUnits'
import { pluralize } from '../../src/lib/pluralize'
import { weekCountLabel } from '../../src/lib/workoutCopy'
import type { ActiveWorkout } from './session'
import type { TemplateExercise } from './workoutLaunch'
import { layoutGlide } from './layoutGlide'
import { rowsToHide, trainCutRowHeight, trainNameSize, trainRowHeight, trainRowLabel } from './trainFit'
import { Icon } from './icons'
import { colors } from './theme'
import { useReduceMotion } from './useReduceMotion'

type Units = 'kg' | 'lbs'
interface Row {
  key: string
  name: string
  // A set count that changed today, or the current set, stands in bold before the rest.
  strong?: string
  previousSets?: number
  countLabel?: string
  // The current set, on a second line under the name, so the numbers column keeps its width.
  note?: string
  sets: string
  kg: string | null
  state?: 'done' | 'cut'
  // Without it the row is not a button: a cut exercise, or a preview.
  onOpen?: (event: GestureResponderEvent) => void
}
interface Group { key: string; members: Row[] }

// Only mount transitions when the live accessibility setting permits them. Reanimated caches the startup value.
const ease = Easing.bezier(...TODAY_MOTION.ease)
const strike = StretchInX.delay(20).duration(160).easing(ease).reduceMotion(ReduceMotion.Never)
const previous = FadeInRight.withInitialValues({ opacity: 1, transform: [{ translateX: 18 }] }).duration(150).reduceMotion(ReduceMotion.Never)
const count = FadeInDown.withInitialValues({ transform: [{ translateY: 6 }] }).delay(80).duration(120).reduceMotion(ReduceMotion.Never)
const tally = FadeInDown.withInitialValues({ opacity: 0.47, transform: [{ translateY: 3 }] }).duration(130).reduceMotion(ReduceMotion.Never)
const leave = FadeOut.duration(TODAY_MOTION.leave).reduceMotion(ReduceMotion.Never)
const restore = FadeInUp.withInitialValues({ transform: [{ translateY: -4 }] }).delay(TODAY_MOTION.enter).duration(TODAY_MOTION.reveal).easing(ease).reduceMotion(ReduceMotion.Never)
const line = { duration: TODAY_MOTION.line, easing: ease, reduceMotion: ReduceMotion.Never }
const retract = { duration: TODAY_MOTION.shift, reduceMotion: ReduceMotion.Never }
const goUnseen = { duration: TODAY_MOTION.leave / 2, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never }
const comeBack = { duration: TODAY_MOTION.reveal, easing: ease, reduceMotion: ReduceMotion.Never }
const CUT_ROW = 44
const GROUP_TITLE = 36
const SEAM = 10
const weightLabel = (kg: number | string, units: Units) => (Number(kg) > 0 ? `${kgStringToDisplayWeight(String(kg), units)} ${units}` : null)

interface Fade { out: SharedValue<number>; back: SharedValue<number> }

// Moves what a change of time displaces, in step: `start` is when the rows set off.
interface Flow { start: SharedValue<number>; move: (values: LayoutAnimationsValues) => LayoutAnimation }
function useFlow(): Flow {
  const start = useSharedValue(0)
  return useMemo(() => ({
    start,
    // The content takes its new height at once, so a row that changes height starts from its old middle, not its old top.
    move: (values) => {
      'worklet'
      const { targetOriginX: originX, targetOriginY, targetWidth: width, targetHeight: height } = values
      return {
        initialValues: { originX, originY: values.currentOriginY + (values.currentHeight - height) / 2, width, height },
        animations: {
          originX: layoutGlide(originX, TODAY_MOTION.rows),
          originY: layoutGlide(targetOriginY, TODAY_MOTION.rows, { wait: Math.max(0, start.value - Date.now()) }),
          width: layoutGlide(width, TODAY_MOTION.rows),
          height: layoutGlide(height, TODAY_MOTION.rows),
        },
      }
    },
  }), [start])
}

// One Today row or group title, kept as one view wherever it stands; the list decides when it fades.
function PassedRow({ id, fades, cut, children }: { id: string; fades: Map<string, Fade>; cut: boolean; children: ReactElement }) {
  const out = useSharedValue(0)
  const back = useSharedValue(1)
  useLayoutEffect(() => {
    fades.set(id, { out, back })
    return () => { fades.delete(id) }
  }, [fades, id, out, back])
  const style = useAnimatedStyle(() => {
    const opacity = Math.max(out.value, back.value)
    return { opacity, transform: [{ translateY: (1 - opacity) * (cut ? 5 : -4) }] }
  }, [cut])
  return <Animated.View style={style}>{children}</Animated.View>
}

// The red line over the struck rows. It keeps how much of it is drawn, so a quick change retracts it from there.
function Seam({ move }: Pick<Flow, 'move'>) {
  const drawn = useSharedValue(1)
  const motion = useMemo(() => ({
    entering: () => {
      'worklet'
      drawn.value = 0
      drawn.value = withDelay(TODAY_MOTION.enter, withTiming(1, line), ReduceMotion.Never)
      return { initialValues: { transform: [{ scaleX: 0 }] }, animations: { transform: [{ scaleX: withDelay(TODAY_MOTION.enter, withTiming(1, line), ReduceMotion.Never) }] } }
    },
    exiting: () => {
      'worklet'
      return { initialValues: { transform: [{ scaleX: drawn.value }] }, animations: { transform: [{ scaleX: withTiming(0, retract) }] } }
    },
  }), [drawn])
  return <Animated.View layout={move} entering={motion.entering} exiting={motion.exiting} style={[styles.seam, { transformOrigin: 'left center' }]} />
}

// Rows grow when the day is short; sets × reps and the weight stand in two columns shared by every row.
// `space` is the height the screen leaves for the list; without it only the number of rows sets their height.
function Rows({ kept, cut, preview, flow, compact = false, space = null }: { flow?: Flow; compact?: boolean; kept: (Row | Group)[]; cut: Row[]; preview?: boolean; space?: number | null }) {
  // No shared grid tracks here: each column takes the width of its widest cell once the cells are measured.
  const [widths, setWidths] = useState({ sets: 0, kg: preview === false ? 60 : 0 })
  const grow = (column: 'sets' | 'kg') => (event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width)
    setWidths((current) => (width > current[column] ? { ...current, [column]: width } : current))
  }
  const animate = !!flow
  const [fades] = useState(() => new Map<string, Fade>())
  const shown = useRef<{ key: string; cut: boolean }[]>([])
  // Names that would pass one in sight are gone before the rows move. A change made meanwhile only puts off their return,
  // and a name already coming back is left alone unless it has to go again.
  useLayoutEffect(() => {
    const before = shown.current
    const now = animate ? [...kept.flatMap((item) => 'members' in item ? [item, ...item.members] : [item]), ...cut].map((item) => ({ key: item.key, cut: 'state' in item && item.state === 'cut' })) : []
    if (now.length === before.length && now.every((item, at) => item.key === before[at]!.key && item.cut === before[at]!.cut)) return
    shown.current = now
    const rows = now.flatMap((item) => {
      const from = before.findIndex((was) => was.key === item.key)
      const fade = fades.get(item.key)
      return from >= 0 && fade ? [{ ...fade, from, turned: before[from]!.cut !== item.cut }] : []
    })
    const start = flow?.start
    if (rows.length) scheduleOnUI(() => {
      'worklet'
      const unseen = rows.map((item) => item.back.value === 0)
      const hidden = rowsToHide(rows, unseen)
      if (start) start.value = rowsStart(Date.now(), start.value, hidden.some((hide, at) => hide && !unseen[at]))
      hidden.forEach((hide, at) => {
        if (!hide) return
        const { out, back } = rows[at]!
        if (!unseen[at]) {
          out.value = back.value
          out.value = withTiming(0, goUnseen)
        }
        back.value = 0
        back.value = withDelay(TODAY_MOTION.enter, withTiming(1, comeBack), ReduceMotion.Never)
      })
    })
  })
  const members = kept.reduce((sum, item) => sum + ('members' in item ? item.members.length : 1), 0)
  const room = space === null ? null : space - kept.filter((item) => 'members' in item).length * GROUP_TITLE
  const height = preview ? 48 : trainRowHeight(members + cut.length, members, room === null ? null : room - (cut.length ? SEAM + cut.length * CUT_ROW : 0))
  const cutHeight = preview ? CUT_ROW : trainCutRowHeight(members, cut.length, room)
  const nameSize = preview ? 16 : trainNameSize(members + cut.length)

  const row = (item: Row, letter?: string) => {
    const tone = item.state === 'cut' ? styles.cut : item.state === 'done' ? styles.done : null
    // A button says the count in its own label.
    const countLabel = item.onOpen ? undefined : item.countLabel
    const cells = <>
      <View style={styles.nameColumn}>
        <View style={styles.nameCell}>
          {letter && <Text style={styles.letter}>{letter}</Text>}
          <Text numberOfLines={compact || item.previousSets ? 2 : 1} style={[styles.name, { fontSize: compact ? Math.min(nameSize, 17) : nameSize }, preview && styles.nameSmall, tone, item.state === 'cut' && styles.cutName]}>{item.name}</Text>
        </View>
        {item.note && <Text numberOfLines={1} style={[styles.note, letter && styles.noteIndent]}>{item.note}</Text>}
      </View>
      <View onLayout={grow('sets')} accessible={!!countLabel} accessibilityLabel={countLabel} style={[styles.setColumn, { minWidth: widths.sets }]}>
        {item.previousSets !== undefined && <Animated.View entering={animate ? previous : undefined} style={styles.previous}>
          <Text style={[styles.sets, styles.previousCount]}>{item.previousSets}</Text>
          <View style={styles.diagonal}><Animated.View entering={animate ? strike : undefined} style={styles.strike} /></View>
        </Animated.View>}
        {animate && item.strong && <Animated.Text entering={count} style={[styles.sets, styles.strong]}>{item.strong}</Animated.Text>}
        <Text style={[styles.sets, tone]}>{!animate && item.strong && <Text style={styles.strong}>{item.strong}</Text>}{item.sets}</Text>
      </View>
      <Text onLayout={grow('kg')} style={[styles.kg, tone, { minWidth: widths.kg }]}>{item.kg}</Text>
      {!preview && <View style={styles.icon}>{item.state === 'done' ? <Icon name="check" size={16} color={colors.text} /> : item.onOpen && <View style={styles.chevron}><Icon name="chevron-right" size={16} /></View>}</View>}
    </>
    return item.onOpen
      ? <Pressable key={item.key} accessibilityRole="button" accessibilityLabel={trainRowLabel(item, letter)}
        onPress={item.onOpen} style={({ pressed }) => [styles.row, compact && styles.compactRow, { minHeight: height }, pressed && styles.pressed]}>{cells}</Pressable>
      : <View key={item.key} style={[styles.row, compact && styles.compactRow, { minHeight: item.state === 'cut' ? cutHeight : height }]}>{cells}</View>
  }

  // The session's marking of a pair or circuit: its kind and a letter per member.
  const kindOf = (group: Group) => group.members.length === 2 ? 'Superset' : 'Circuit'
  const heading = (group: Group) => <Text style={[styles.groupTitle, styles.groupKind]}>{kindOf(group)}</Text>
  const letterOf = (position: number) => String.fromCharCode(65 + position)

  if (!flow) return <View>
    {kept.map((item) => 'members' in item
      ? <View key={item.key} accessibilityLabel={kindOf(item)}>
        {heading(item)}
        {item.members.map((member, position) => row(member, letterOf(position)))}
      </View>
      : row(item))}
    {cut.length > 0 && <View style={styles.seam} />}
    {cut.map((item) => row(item))}
  </View>

  const place = (key: string, content: ReactElement, cut = false) => <Animated.View key={key} layout={flow.move} entering={restore} exiting={leave}><PassedRow id={key} fades={fades} cut={cut}>{content}</PassedRow></Animated.View>
  const placeRow = (item: Row, letter?: string) => place(item.key, row(item, letter), item.state === 'cut')
  // One list of siblings, so a row can keep its view on either side of the line.
  return <LayoutAnimationConfig skipEntering skipExiting><View>
    {[
      ...kept.flatMap((item) => 'members' in item
        ? [place(item.key, heading(item)), ...item.members.map((member, position) => placeRow(member, letterOf(position)))]
        : [placeRow(item)]),
      cut.length > 0 && <Seam move={flow.move} key={`seam:${cut.map((item) => item.key).join('|')}`} />,
      ...cut.map((item) => placeRow(item)),
    ]}
  </View></LayoutAnimationConfig>
}

export function TodayList({ exercises, today, saved, weightOf, units, space, onOpen, below }: {
  exercises: TemplateExercise[]
  // Null when today's version cannot be worked out (plans or workouts from the device's copy): the day as written.
  today: NextSessionRecommendation | null
  // A saved start's own version, shown instead of today's.
  saved?: NextSessionRecommendation['compression']['blocks']
  // The weight a start would load, 0 while it is unknown.
  weightOf: (exercise: TemplateExercise) => number
  units: Units
  space?: number | null
  // Without it the list is a preview: no buttons.
  onOpen?: (exercise: TemplateExercise) => void
  // What stands under the list; it moves in step with the rows, so none of them slides across it.
  below?: ReactNode
}) {
  const { width } = useWindowDimensions()
  const reduced = useReduceMotion()
  const flow = useFlow()
  const blocks = saved ?? today?.compression.blocks ?? exercises.map((exercise, index) => ({ items: [{ index, sets: exercise.sets }] }))
  const toRow = (index: number, sets: number): Row | null => {
    const exercise = exercises[index]
    if (!exercise) return null
    const changed = sets > 0 && sets < exercise.sets
    return {
      key: `${exercise.exerciseSource}:${exercise.exerciseId}:${index}`,
      name: exercise.name,
      strong: changed ? String(sets) : undefined,
      previousSets: changed ? exercise.sets : undefined,
      countLabel: changed ? `${sets} of ${exercise.sets} sets, ${exercise.targetReps} reps` : undefined,
      sets: `${changed ? '' : exercise.sets} × ${exercise.targetReps}`,
      kg: weightLabel(weightOf(exercise), units),
      state: sets === 0 ? 'cut' : undefined,
      onOpen: sets > 0 && onOpen ? () => onOpen(exercise) : undefined,
    }
  }
  const kept = blocks.flatMap((block): (Row | Group)[] => {
    const live = block.items.filter((item) => item.sets > 0)
    const members = live.flatMap((item) => toRow(item.index, item.sets) ?? [])
    return members.length > 1 ? [{ key: `group:${members[0]!.key}`, members }] : members
  })
  const cut = blocks.flatMap((block) => block.items.filter((item) => item.sets === 0))
    .sort((a, b) => a.index - b.index)
    .flatMap((item) => toRow(item.index, 0) ?? [])
  const animate = !!onOpen && !!today && reduced === false
  return <>
    <Rows flow={animate ? flow : undefined} kept={kept} cut={cut} compact={!!onOpen && width <= 380} preview={!onOpen} space={space} />
    {below && (animate ? <Animated.View layout={flow.move}>{below}</Animated.View> : below)}
  </>
}

// The running workout: a thin bar of logged sets, then its exercises in session order with the current one on its next set.
export function TrainLive({ session, units, space, onOpen }: { session: ActiveWorkout; units: Units; space: number | null; onOpen: () => void }) {
  const sets = session.exercises.flatMap((exercise) => exercise.sets)
  const done = sets.filter((set) => set.done).length
  const [selection, setSelection] = useWorkoutSelection()
  const { index: focus, sets: selected } = resumeRows(session, selection)
  // With every set logged the session's pointer rests on the last exercise, which is done, not current.
  const current = session.exercises[focus]?.sets.some((set) => !set.done) ? focus : -1
  const toRow = (index: number): Row => {
    const exercise = session.exercises[index]!
    const at = selected[index]!
    const next = exercise.sets[at]
    const count = exercise.sets.length
    return {
      key: exercise.clientId,
      name: exercise.name,
      note: index === current ? `Set ${at + 1} of ${count}` : undefined,
      sets: next?.reps ? `${count} × ${next.reps}` : count ? `${count} ${pluralize(count, 'set', 'sets')}` : '',
      kg: next ? weightLabel(next.weight, units) : null,
      state: count > 0 && exercise.sets.every((set) => set.done) ? 'done' : undefined,
      onOpen: workoutMove(() => {
        setSelection(previous => chooseExercise(previous, session.sessionId, exercise.clientId))
        onOpen()
      }),
    }
  }
  const kept = sessionBlocks(session.exercises).map((block): Row | Group => (block.kind === 'single' ? toRow(block.index) : {
    key: `group:${block.group}`,
    members: block.indices.map(toRow),
  }))
  return <>
    {sets.length > 0 && <View accessible accessibilityRole="progressbar" accessibilityLabel="Sets done"
      accessibilityValue={{ min: 0, max: sets.length, now: done, text: `${done} of ${sets.length} ${pluralize(sets.length, 'set', 'sets')}` }} style={styles.bar}>
      <View style={[styles.barFill, { width: `${(done / sets.length) * 100}%` }]} />
    </View>}
    <Rows kept={kept} cut={[]} space={space === null || !sets.length ? space : space - 6} />
  </>
}

// A count that shows it has changed.
export function Tally({ value, style }: { value: string | number; style: StyleProp<TextStyle> }) {
  const animate = useReduceMotion() === false
  return <LayoutAnimationConfig skipEntering><Animated.Text key={value} entering={animate ? tally : undefined} style={style}>{value}</Animated.Text></LayoutAnimationConfig>
}

// The rest of a running workout in the Adjust time sheet: open sets per exercise, in session order, before → after a cut.
// When nothing more fits it lists what is already logged.
export function CutList({ session, plan }: { session: ActiveWorkout; plan: CutPlan }) {
  const animate = useReduceMotion() === false
  const { move } = useFlow()
  const logged = plan.changed && plan.openAfter === 0
  const rows = session.exercises.flatMap(({ clientId, name }, index) => {
    const done = plan.done[index]!
    const had = logged ? done : plan.before[index]! - done
    return had > 0 ? [{ key: clientId, name, had, left: logged ? done : Math.max(0, plan.after[index]! - done), group: logged ? undefined : plan.groups[index] }] : []
  })
  const seen = new Set<typeof rows[number]>()
  const blocks = rows.flatMap((row) => {
    if (seen.has(row)) return []
    const members = row.group && row.left > 0 ? rows.filter((other) => other.group === row.group && other.left > 0) : [row]
    for (const member of members) seen.add(member)
    return [members]
  })
  const place = (key: string, content: ReactElement) => <Animated.View key={key} layout={animate ? move : undefined} entering={animate ? tally : undefined}>{content}</Animated.View>
  const row = ({ key, name, had, left }: typeof rows[number], letter?: string) => {
    const sets = `${had} ${pluralize(had, 'set', 'sets')}`
    return place(key, <View accessible accessibilityLabel={`${name}, ${left === had ? sets : left ? `${left} of ${sets}` : 'out'}`} style={styles.cutRow}>
      {letter && <Text style={styles.letter}>{letter}</Text>}
      <Text numberOfLines={2} style={[styles.cutRowName, !left && styles.cutRowOut]}>{name}</Text>
      {plan.changed && !logged ? <>
        {left !== had && <><Text style={[styles.sets, styles.cutRowOut]}>{had}</Text><Icon name="arrow-right" size={14} color={colors.mutedSoft} /></>}
        <Tally value={left || 'Out'} style={[styles.sets, styles.cutRowLeft, left ? styles.strong : styles.cutRowOut]} />
      </> : <Text style={[styles.sets, styles.cutRowOut]}>{sets}</Text>}
    </View>)
  }
  return <LayoutAnimationConfig skipEntering><View>
    {blocks.flatMap((members) => members.length < 2 ? [row(members[0]!)] : [
      place(`group:${members[0]!.key}`, <Text style={styles.groupTitle}>{members.length === 2 ? 'Superset' : 'Circuit'}</Text>),
      ...members.map((member, position) => row(member, String.fromCharCode(65 + position))),
    ])}
  </View></LayoutAnimationConfig>
}

// Train's week: the strip of days and one number, workouts against the goal.
export function TrainWeek({ week, goal }: { week: ReturnType<typeof weekMeasure>; goal: number }) {
  const count = weekCountLabel(week.done, goal)
  return <View accessible accessibilityLabel={`This week, ${count} workouts`} style={styles.strip}>
    <View style={styles.days}>
      {week.days.map((day) => <View key={day.label} style={[styles.day, day.workouts > 0 && styles.dayDone, day.isToday && styles.dayToday]}>
        <Text style={[styles.dayLabel, (day.workouts > 0 || day.isToday) && styles.dayLabelOn, day.isToday && styles.dayLabelToday]}>{day.label.charAt(0)}</Text>
        {day.workouts > 0 && <View style={styles.dayMark} />}
      </View>)}
    </View>
    <Text style={styles.count}>{count}</Text>
  </View>
}

const styles = StyleSheet.create({
  compactRow: { gap: 9 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 14 },
  pressed: { opacity: 0.6 },
  nameColumn: { flex: 1, minWidth: 0 },
  nameCell: { alignItems: 'baseline', flexDirection: 'row', minWidth: 0 },
  note: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 13, marginTop: 2 }, noteIndent: { marginLeft: 20 },
  name: { color: colors.textStrong, flexShrink: 1, fontFamily: 'InstrumentSans_600SemiBold', letterSpacing: -0.47 },
  nameSmall: { fontFamily: 'InstrumentSans_400Regular' },
  letter: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15, width: 20 },
  setColumn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  previous: { marginRight: 9, justifyContent: 'center' },
  previousCount: { color: colors.secondary },
  diagonal: { position: 'absolute', left: -4, right: -4, transform: [{ rotate: '-38deg' }] },
  strike: { height: 1.25, backgroundColor: colors.seam },
  sets: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 15, fontVariant: ['tabular-nums'], textAlign: 'right' },
  strong: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold' },
  kg: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, fontVariant: ['tabular-nums'], textAlign: 'right' },
  icon: { alignItems: 'flex-end', width: 16 }, chevron: { opacity: 0.7 },
  done: { color: colors.mutedSoft, fontFamily: 'InstrumentSans_400Regular' },
  cut: { color: colors.mutedSoft, fontFamily: 'InstrumentSans_400Regular', textDecorationColor: `${colors.mutedSoft}99`, textDecorationLine: 'line-through' },
  // Only the name gets smaller: the sets and kg columns are shared, so cutting a day moves nothing sideways.
  cutName: { fontSize: 14 },
  groupTitle: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15, lineHeight: 22, marginTop: 8, minHeight: 28 },
  groupKind: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold' },
  seam: { backgroundColor: colors.seam, height: 2, marginVertical: 4 },
  cutRow: { alignItems: 'center', flexDirection: 'row', gap: 6, minHeight: 44 },
  cutRowName: { color: colors.textStrong, flex: 1, fontFamily: 'InstrumentSans_400Regular', fontSize: 16, letterSpacing: -0.3 },
  cutRowLeft: { minWidth: 30 }, cutRowOut: { color: colors.muted },
  bar: { backgroundColor: colors.surfaceHigh, height: 2, marginBottom: 4 }, barFill: { backgroundColor: colors.seam, height: 2 },
  strip: { alignItems: 'center', flexDirection: 'row', gap: 12, marginTop: 24, marginBottom: 16 },
  days: { flex: 1, flexDirection: 'row', gap: 6, maxWidth: 384 },
  day: { alignItems: 'center', borderRadius: 10, flex: 1, height: 30, justifyContent: 'center' },
  dayDone: { backgroundColor: colors.choiceSelected }, dayToday: { borderColor: colors.text, borderWidth: 1.5 },
  dayMark: { backgroundColor: colors.seam, bottom: 5, height: 2, position: 'absolute', width: 14 },
  dayLabel: { color: colors.mutedSoft, fontFamily: 'InstrumentSans_500Medium', fontSize: 13 }, dayLabelOn: { color: colors.text }, dayLabelToday: { fontFamily: 'InstrumentSans_600SemiBold' },
  count: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'], marginLeft: 'auto' },
})
