import type { ReactNode } from 'react'
import { ActivityIndicator, type GestureResponderEvent, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import archiveLight from '../../src/assets/today/full.webp'
import galleryLight from '../../src/assets/session/Gallery.webp'
import { workoutTitle } from '../../src/lib/workoutCopy'
import { pluralize } from '../../src/lib/pluralize'
import type { FinishPreview } from './workoutClosure'
import { setCount } from '../../src/shared/finishReview'
import { workoutVolume } from '../../src/shared/progress'
import { formatSavedWorkoutDate, savedBest } from '../../src/shared/workoutHistory'
import { workoutSetCount } from '../../src/shared/workoutLimits'
import { kgToDisplayWeight, type WeightUnits } from '../../src/shared/weightUnits'
import { formatWorkoutDuration, hasRecordedDuration, type SavedWorkout, type SavedWorkoutExercise } from './history'
import { BrandMark, Icon } from './icons'
import { SetProgress } from './SetProgress'
import { colors } from './theme'
import { HeaderScreen } from './HeaderScreen'
import BottomNavigation from './BottomNavigation'
import { useReduceMotion } from './useReduceMotion'

function ResultFact({ label, value, total, right }: { label: string; value: string; total?: number; right?: boolean }) {
  return <View style={{ maxWidth: '46%', alignItems: right ? 'flex-end' : 'flex-start', gap: 3 }}>
    <Text style={styles.date}>{label}</Text>
    <Text numberOfLines={1} adjustsFontSizeToFit style={styles.number}>{value}{total && <Text style={styles.total}> / {total}</Text>}</Text>
  </View>
}

type DisplayWorkout = Pick<SavedWorkout, 'startedAt' | 'finishedAt' | 'label' | 'exercises' | 'sessionSetCount'>

export function ResultHeader({ workout, units, status, focusLabel }: {
  workout: DisplayWorkout
  units: WeightUnits
  status: 'archive' | 'saved' | 'saving' | 'unconfirmed'
  focusLabel?: string | null
}) {
  const { width } = useWindowDimensions()
  const archive = status === 'archive'
  const unknown = status === 'unconfirmed'
  const count = workoutSetCount(workout.exercises)
  const reps = workout.exercises.reduce((sum, exercise) => sum + exercise.sets.reduce((value, set) => value + set.reps, 0), 0)
  const volume = workoutVolume(workout.exercises)
  const date = formatSavedWorkoutDate(workout.startedAt)
  const title = archive ? date + (focusLabel ? ' · ' + focusLabel : '')
    : unknown ? 'Save not confirmed' : status === 'saving' ? 'Workout' : 'Workout saved'
  return <>
    <View style={[styles.hero, archive && styles.archive]}>
      <Image source={archive ? archiveLight : galleryLight} defaultSource={archive ? archiveLight : galleryLight} fadeDuration={0} style={archive ? [styles.archiveRoom, { width }] : styles.room} resizeMode={archive ? 'stretch' : 'cover'} />
      <View style={[StyleSheet.absoluteFill, archive ? styles.archiveFade : styles.fade]} />
      {!archive && <View style={styles.byline}><BrandMark width={23} /><Text style={styles.date}>{date}</Text></View>}
      <Text accessibilityLiveRegion="polite" style={[styles.complete, unknown && styles.warning]}>{title}</Text>
      <View style={styles.resultHeading}>
        <Text accessibilityRole="header" style={styles.resultName}>{workoutTitle(workout)}</Text>
        {hasRecordedDuration(workout.startedAt, workout.finishedAt) && <Text style={styles.duration}>{formatWorkoutDuration(workout.startedAt, workout.finishedAt)}</Text>}
      </View>
    </View>
    <View accessibilityLabel="Workout summary" style={styles.resultFacts}>
      <ResultFact label={workout.sessionSetCount ? 'Sets' : pluralize(count, 'Set', 'Sets')} value={String(count)} total={workout.sessionSetCount} />
      <ResultFact label={pluralize(reps, 'Rep', 'Reps')} value={String(reps)} />
      <ResultFact label={`Volume · ${units}`} value={kgToDisplayWeight(volume, units).toLocaleString('en-US')} right />
    </View>
    <SetProgress exercises={workout.exercises} />
  </>
}

export function ResultEntry({ exercise, units, archive, open, onToggle, taxonomy, children }: {
  exercise: SavedWorkoutExercise
  units: WeightUnits
  archive?: boolean
  open?: boolean
  onToggle?: () => void
  taxonomy?: string
  children?: ReactNode
}) {
  const best = savedBest(exercise, units, !archive)
  const count = setCount(exercise.sets.length)
  return <View style={[styles.exercisePanel, archive ? styles.archiveExercise : styles.resultExercise]}>
    <Pressable accessibilityRole={onToggle ? 'button' : 'text'} accessibilityState={{ expanded: open }}
      accessibilityLabel={`${exercise.name}, ${count}, ${best}`} disabled={!onToggle} onPress={onToggle} style={styles.exerciseRow}>
      <View style={styles.exerciseRowCopy}>
        <Text style={[styles.exerciseName, archive ? styles.archiveName : styles.resultExerciseName]}>{exercise.name}</Text>
        <Text style={styles.taxonomy}>{count}{open ? taxonomy : archive && exercise.sets.length > 1 ? ' · Best set' : ''}</Text>
      </View>
      <Text style={archive ? styles.archiveBest : styles.resultBest}>{best}</Text>
      <View style={[open && styles.chevronOpen, !onToggle && styles.hidden]}><Icon name="chevron-down" size={16} /></View>
    </Pressable>
    {children}
  </View>
}

export function ResultDock({ done, check, checking, notice }: { notice?: ReactNode; checking?: boolean; done?: (event: GestureResponderEvent) => void; check?: () => void }) {
  const reduced = useReduceMotion()
  const pending = !done && !check
  return <>
    {notice ?? <View style={styles.doneDock}>
      <Pressable accessibilityRole="button" disabled={pending} accessibilityState={{ disabled: pending, busy: pending }}
        onPress={done ?? check} style={({ pressed }) => [styles.done, (pressed || pending) && styles.donePressed]}>
        {pending && !reduced && <ActivityIndicator size="small" color={colors.onPrimary} />}
        <Text accessibilityLiveRegion="polite" style={styles.doneText}>{done ? 'Done' : check ? 'Check save' : checking ? 'Checking save…' : 'Saving workout…'}</Text>
      </Pressable>
    </View>}
    <View pointerEvents={done ? 'auto' : 'none'} importantForAccessibility={done ? 'auto' : 'no-hide-descendants'}>
      <BottomNavigation savedWorkout />
    </View>
  </>
}

export function WorkoutSaving({ workout, units, onCheck, notice }: { workout: FinishPreview; units: WeightUnits; onCheck?: () => void; notice?: ReactNode }) {
  return <HeaderScreen>
    <ScrollView contentContainerStyle={styles.content}>
      <ResultHeader workout={workout} units={units} status={onCheck ? 'unconfirmed' : 'saving'} />
      {workout.exercises.map((exercise, index) => <ResultEntry key={index} exercise={exercise} units={units} />)}
    </ScrollView>
    <ResultDock check={onCheck} checking={workout.checking} notice={notice} />
  </HeaderScreen>
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, paddingBottom: 36, paddingHorizontal: 20 },
  archive: { minHeight: 153, paddingBottom: 30 },
  archiveRoom: { ...StyleSheet.absoluteFill, height: 153 },
  archiveFade: { experimental_backgroundImage: `linear-gradient(180deg, ${colors.surface}00 55%, ${colors.background})` },
  archiveExercise: { paddingVertical: 8.5 },
  archiveName: { fontFamily: 'InstrumentSans_600SemiBold', fontSize: 19, lineHeight: 24, letterSpacing: -0.5 },
  archiveBest: { color: colors.secondary, fontFamily: 'InstrumentSans_500Medium', fontSize: 16 },
  hero: { marginHorizontal: -20, minHeight: 224, paddingHorizontal: 20, backgroundColor: colors.surface },
  room: { position: 'absolute', top: 64, width: '100%', height: 160, left: 0 },
  fade: { experimental_backgroundImage: `linear-gradient(180deg, ${colors.surface}, transparent 40%, transparent 65%, ${colors.background})` },
  byline: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 64 },
  date: { color: colors.secondary, fontSize: 15, fontFamily: 'InstrumentSans_400Regular' },
  complete: { marginTop: 40, fontSize: 15, fontFamily: 'InstrumentSans_400Regular', color: colors.text },
  resultHeading: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 5 },
  resultName: { flex: 1, color: colors.text, fontSize: 43, fontFamily: 'InstrumentSans_700Bold', letterSpacing: -2 },
  duration: { color: colors.text, fontSize: 22, fontFamily: 'InstrumentSans_600SemiBold' },
  resultFacts: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 16 },
  total: { color: colors.muted, fontSize: 18, fontFamily: 'InstrumentSans_500Medium' },
  number: { color: colors.text, fontSize: 27, fontFamily: 'InstrumentSans_600SemiBold', letterSpacing: -0.8 },
  resultExercise: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingVertical: 6.5 },
  resultExerciseName: { fontFamily: 'InstrumentSans_600SemiBold', fontSize: 17, letterSpacing: -0.4, marginBottom: 4 },
  resultBest: { color: colors.accent, fontSize: 15, fontFamily: 'InstrumentSans_400Regular' },
  doneDock: { paddingHorizontal: 20, paddingVertical: 12 },
  done: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.primaryStart, borderRadius: 11, justifyContent: 'center', minHeight: 54 },
  donePressed: { opacity: 0.8 },
  doneText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  exercisePanel: { paddingVertical: 2 },
  exerciseRow: { alignItems: 'center', flexDirection: 'row', gap: 8, minHeight: 56 },
  exerciseRowCopy: { flex: 1, minWidth: 0 },
  exerciseName: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 15, lineHeight: 20 },
  taxonomy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 18, marginTop: 1 },
  chevronOpen: { transform: [{ rotate: '180deg' }] },
  hidden: { opacity: 0 },
  warning: { color: colors.warning },
})
