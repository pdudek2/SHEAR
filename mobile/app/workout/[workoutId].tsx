import galleryLight from '../../../src/assets/session/Gallery.webp'
import WorkoutDraftRecovery from '../../src/WorkoutDraftRecovery'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import Svg, { Path } from 'react-native-svg'

import { exercises as exerciseCatalog } from '../../../data/exercises'
import { EXERCISE_CATEGORY_LABELS, getEquipmentLabel } from '../../../src/lib/exerciseLabels'
import { exerciseSummaryLabel } from '../../../src/shared/workoutDisplay'
import { workoutVolume } from '../../../src/shared/progress'
import { formatCompactVolume, kgToDisplayWeight } from '../../../src/shared/weightUnits'
import { readExerciseMetadata, readSavedWorkout } from '../../src/firebase'
import { useSessionRead } from '../../src/useSessionRead'
import { useActiveRuntime, useAuthRuntime, useOptionalClosureRuntime } from '../../src/runtime'
import ActiveWorkoutReturnBar from '../../src/ActiveWorkoutReturnBar'
import HistoryHeader from '../../src/HistoryHeader'
import { formatWorkoutDate, formatWorkoutDuration, hasRecordedDuration, workoutFocusLabel, workoutSetVolumeLabel } from '../../src/history'
import { workoutTitle } from '../../../src/lib/workoutCopy'
import { colors } from '../../src/theme'
import { BrandMark, Icon } from '../../src/icons'
import { WorkoutSteps } from '../../src/WorkoutSteps'
import { BottomSheet } from '../../src/BottomSheet'
import { SetProgress } from '../../src/SetProgress'
import BottomNavigation from '../../src/BottomNavigation'
import { pluralize } from '../../../src/lib/pluralize'

export default function SavedWorkoutScreen() {
  const { workoutId: routeId, saved, from } = useLocalSearchParams<{ workoutId: string; saved?: string; from?: string }>()
  const workoutId = Array.isArray(routeId) ? routeId[0] ?? '' : routeId ?? ''
  const validWorkoutId = Boolean(workoutId && !workoutId.includes('/'))
  const { user } = useAuthRuntime()
  const active = useActiveRuntime()
  const closure = useOptionalClosureRuntime()
  const router = useRouter()
  const uid = user?.uid ?? null
  const workoutLoader = useCallback(() => uid && validWorkoutId
    ? readSavedWorkout(uid, workoutId)
    : Promise.resolve({ data: null, fromCache: false }), [uid, validWorkoutId, workoutId])
  const metadataLoader = useCallback(() => uid ? readExerciseMetadata(uid) : Promise.resolve({ data: [], fromCache: false }), [uid])
  const workoutRead = useSessionRead(`saved-workout:${uid ?? ''}:${workoutId}`, workoutLoader, Boolean(uid && validWorkoutId))
  const metadata = useSessionRead(`history-exercises:${uid ?? ''}`, metadataLoader, Boolean(uid))
  const workout = workoutRead.state.status === 'ready' ? workoutRead.state.data : null

  // Like web, only the navigation that follows Finish shows the result, and its Back leaves for Train.
  const resultIsValid = saved === '1' && closure?.completed?.action === 'finish' && closure.completed.workoutId === workoutId
  const back = () => {
    if (resultIsValid) router.dismissTo('/dashboard')
    else if (router.canGoBack()) router.back()
    else router.replace('/history')
  }
  // After a cold start Finish replaces the only route with this screen, so Android Back would leave the app.
  const latestBack = useRef(back)
  latestBack.current = back
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { latestBack.current(); return true })
    return () => subscription.remove()
  }, []))
  const retryWorkout = workoutRead.retry
  const exerciseMap = useMemo(() => {
    const entries = new Map<string, { category?: string; equipment?: string }>(exerciseCatalog.map((exercise) => [`global:${exercise.id}`, exercise]))
    if (metadata.state.status === 'ready') {
      for (const exercise of metadata.state.data) entries.set(`user:${exercise.id}`, exercise)
    }
    return entries
  }, [metadata.state])
  const [openExercises, setOpenExercises] = useState<number[]>([])
  const [moreOpen, setMoreOpen] = useState(false)
  const heroLabel = workout ? workoutTitle(workout) : ''
  // A labelled session already names its focus; the top muscle only helps an unlabelled one.
  const focusLabel = workout?.label?.trim() ? null : workoutFocusLabel(workout?.exercises.map((exercise) => exercise.exerciseId
    ? exerciseMap.get(`${exercise.exerciseSource}:${exercise.exerciseId}`)?.category : undefined) ?? [])
  const totalSets = workout?.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0) ?? 0
  const totalReps = workout?.exercises.reduce((sum, exercise) => sum + exercise.sets.reduce((inner, set) => inner + set.reps, 0), 0) ?? 0
  const volume = workoutVolume(workout?.exercises ?? [])

  if (!user) return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <StatusBar style="light" />
      <Text accessibilityLiveRegion="polite" style={styles.statusText}>Restoring sign-in…</Text>
    </SafeAreaView>
  )

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <StatusBar style="light" />
      {!resultIsValid && <HistoryHeader />}
      {!resultIsValid && <ActiveWorkoutReturnBar top />}
      <ScrollView contentContainerStyle={[styles.content, resultIsValid && styles.resultContent]}>
        {!resultIsValid && <View style={styles.navRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={resultIsValid ? 'Back to Train' : `Back to ${from === 'train' ? 'Train' : 'History'}`} onPress={back} style={styles.backButton}>
            {resultIsValid ? <Svg accessibilityElementsHidden height={16} width={16} viewBox="0 0 24 24"><Path d="m12 19-7-7 7-7" fill="none" stroke={colors.muted} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} /><Path d="M19 12H5" fill="none" stroke={colors.muted} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} /></Svg> : <Icon name="chevron-left" size={16} />}<Text style={styles.backText}>{resultIsValid ? 'Back to Train' : from === 'train' ? 'Train' : 'History'}</Text>
          </Pressable>
        </View>}

        <WorkoutDraftRecovery uid={user.uid} workoutId={workoutId} />


        {validWorkoutId && workoutRead.state.status === 'loading' && <View style={styles.feedbackRow}><ActivityIndicator color={colors.accent} /><Text style={styles.statusText}>Loading workout…</Text></View>}
        {!validWorkoutId && <View style={styles.emptyState}><Text style={styles.statusText}>Workout not found.</Text></View>}
        {workoutRead.state.status === 'error' && <View accessibilityRole="alert" style={styles.notice}>
          <Text style={styles.noticeTitle}>{resultIsValid ? 'Workout saved, but its summary could not load.' : 'Could not load workout.'}</Text>
          <Pressable accessibilityRole="button" onPress={retryWorkout} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable>
        </View>}
        {workoutRead.state.status === 'ready' && !workoutRead.state.data && workoutRead.state.fromCache && <View accessibilityRole="alert" style={styles.notice}>
          <Text style={styles.noticeTitle}>Could not confirm this workout is missing.</Text>
          <Text style={styles.statusText}>This device has no saved copy to check while offline.</Text>
          <Pressable accessibilityRole="button" onPress={retryWorkout} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable>
        </View>}
        {workoutRead.state.status === 'ready' && workoutRead.state.data && workoutRead.state.fromCache && <View style={styles.cacheNoticeRow}>
          <Text style={styles.cacheNotice}>Showing the saved copy on this device.</Text>
          <Pressable accessibilityRole="button" onPress={retryWorkout} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable>
        </View>}
        {workoutRead.state.status === 'ready' && !workoutRead.state.data && !workoutRead.state.fromCache && <View style={styles.emptyState}><Text style={styles.statusText}>Workout not found.</Text></View>}

        {metadata.state.status === 'error' && <View accessibilityRole="alert" style={styles.metadataNotice}>
          <Text style={styles.statusText}>Could not load your exercises. The saved workout is still available, but some categories may be incomplete.</Text>
          <Pressable accessibilityRole="button" onPress={metadata.retry} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></Pressable>
        </View>}

        {workout && <>
          {resultIsValid ? <>
            <View style={styles.hero}>
              <Image source={galleryLight} style={styles.room} resizeMode="cover" />
              <View style={[StyleSheet.absoluteFill, styles.fade]} />
              <View style={styles.byline}><BrandMark width={23} /><Text style={styles.date}>{new Date(workout.startedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</Text></View>
              <Text style={styles.complete}>Workout complete</Text>
              <View style={styles.resultHeading}>
                <Text accessibilityRole="header" style={styles.resultName}>{heroLabel}</Text>
                {hasRecordedDuration(workout.startedAt, workout.finishedAt) && <Text style={styles.duration}>{formatWorkoutDuration(workout.startedAt, workout.finishedAt)}</Text>}
              </View>
            </View>
            <View accessibilityLabel="Workout summary" style={styles.resultFacts}>
              <ResultFact label={pluralize(totalSets, 'Set', 'Sets')} value={String(totalSets)} />
              <ResultFact label={pluralize(totalReps, 'Rep', 'Reps')} value={String(totalReps)} />
              <ResultFact label={`Volume · ${active.state.units}`} value={Math.round(kgToDisplayWeight(volume, active.state.units)).toLocaleString('en-US')} right />
            </View>
            <SetProgress exercises={workout.exercises} />
          </> : <>
          <View style={styles.sessionHead}>
            <View style={styles.titleRow}>
              <Text accessibilityRole="header" style={styles.workoutName}>{heroLabel}</Text>
              <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/workout-edit/[workoutId]', params: { workoutId } })} style={styles.editAction}><Text style={styles.editText}>Edit workout</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="More workout actions" onPress={() => setMoreOpen(true)} style={styles.moreAction}><Icon name="more" size={20} /></Pressable>
            </View>
            <Text style={styles.kicker}>{formatWorkoutDate(workout.startedAt)}{focusLabel ? ` · ${focusLabel}` : ''}</Text>
          </View>

          {uid && <WorkoutSteps uid={uid} workout={workout} units={active.state.units} />}

          <View accessibilityLabel="Workout summary" style={styles.facts}>
            {hasRecordedDuration(workout.startedAt, workout.finishedAt) && <SummaryFact label="Time" value={formatWorkoutDuration(workout.startedAt, workout.finishedAt)} />}
            <SummaryFact label={pluralize(totalSets, 'Set', 'Sets')} value={String(totalSets)} />
            <SummaryFact label={pluralize(totalReps, 'Rep', 'Reps')} value={String(totalReps)} />
            <SummaryFact label="Volume" value={formatCompactVolume(volume, active.state.units)} />
          </View>

          </>}
          {!workout.materialized && <Text accessibilityLiveRegion="polite" style={styles.projectionStatus}>Stats are still syncing.</Text>}

          <View style={styles.exerciseList}>
            {workout.exercises.map((exercise, index) => {
              const exerciseData = exercise.exerciseId ? exerciseMap.get(`${exercise.exerciseSource}:${exercise.exerciseId}`) : undefined
              const category = exerciseData?.category ? EXERCISE_CATEGORY_LABELS[exerciseData.category] ?? exerciseData.category : null
              const equipment = exerciseData?.equipment ? getEquipmentLabel(exerciseData.equipment) : null
              const open = openExercises.includes(index)
              const summary = exerciseSummaryLabel(exercise.sets, active.state.units)
              return <View key={`${exercise.exerciseSource}:${exercise.exerciseId ?? exercise.name}:${index}`} style={[styles.exercisePanel, resultIsValid && styles.resultExercise]}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${exercise.name}, ${summary}`}
                  onPress={() => setOpenExercises(open ? openExercises.filter((item) => item !== index) : [...openExercises, index])} style={styles.exerciseRow}>
                  <View style={styles.exerciseRowCopy}>
                    <Text style={[styles.exerciseName, resultIsValid && styles.resultExerciseName]}>{exercise.name}</Text>
                    {resultIsValid && <Text style={styles.taxonomy}>{exercise.sets.length} {pluralize(exercise.sets.length, 'set', 'sets')}</Text>}
                    {(!resultIsValid || open) && (category || equipment) && <Text style={styles.taxonomy}>{category}{category && equipment ? ' · ' : ''}{equipment}</Text>}
                  </View>
                  <Text style={[styles.exerciseTotals, resultIsValid && styles.resultBest]}>{resultIsValid ? summary.split(' · ')[1] : summary}</Text>
                  <View style={open ? styles.chevronOpen : undefined}><Icon name="chevron-down" size={16} /></View>
                </Pressable>
                {open && <View accessibilityLabel={`Sets: ${exercise.name}`} style={styles.table}>
                  <View style={styles.tableHeader}>
                    <Text style={[styles.cell, styles.indexCell, styles.headerCell]}>Set</Text>
                    <Text style={[styles.cell, styles.headerCell]}>Weight {active.state.units}</Text>
                    <Text style={[styles.cell, styles.headerCell]}>Reps</Text>
                    <Text style={[styles.cell, styles.headerCell]}>Vol. {active.state.units}</Text>
                  </View>
                  {exercise.sets.map((set, setIndex) => <View key={setIndex} style={[styles.tableRow, setIndex % 2 === 0 && styles.tableRowShaded]}>
                    <Text style={[styles.cell, styles.indexCell, styles.setIndex]}>{setIndex + 1}</Text>
                    <Text style={styles.cell}>{kgToDisplayWeight(set.weight, active.state.units)}</Text>
                    <Text style={styles.cell}>{set.reps}</Text>
                    <Text style={styles.cell}>{workoutSetVolumeLabel(set.weight, set.reps, active.state.units)}</Text>
                  </View>)}
                </View>}
              </View>
            })}
          </View>
        </>}
        {resultIsValid && workout && uid && <WorkoutSteps uid={uid} workout={workout} units={active.state.units} />}
      </ScrollView>
      {resultIsValid && <View style={styles.doneDock}>
        <Pressable accessibilityRole="button" onPress={back} style={({ pressed }) => [styles.done, pressed && styles.donePressed]}><Text style={styles.doneText}>Done</Text></Pressable>
      </View>}
      {resultIsValid && <BottomNavigation savedWorkout />}
      {moreOpen && <BottomSheet title={heroLabel} onClose={() => setMoreOpen(false)}>
        {(close) => <Pressable accessibilityRole="button" onPress={() => close(() => router.push({ pathname: '/workout-edit/[workoutId]', params: { workoutId, action: 'delete' } }))} style={styles.sheetRow}>
          <Text style={styles.sheetRowQuiet}>Delete workout</Text><Icon name="trash" size={16} />
        </Pressable>}
      </BottomSheet>}
    </SafeAreaView>
  )
}

function ResultFact({ label, value, right }: { label: string; value: string; right?: boolean }) {
  return <View style={{ maxWidth: '46%', alignItems: right ? 'flex-end' : 'flex-start', gap: 3 }}>
    <Text style={styles.date}>{label}</Text>
    <Text numberOfLines={1} adjustsFontSizeToFit style={styles.number}>{value}</Text>
  </View>
}

function SummaryFact({ label, value }: { label: string; value: string }) {
  return <View style={styles.fact}>
    <Text numberOfLines={1} adjustsFontSizeToFit style={styles.factValue}>{value}</Text>
    <Text style={styles.factLabel}>{label.toLowerCase()}</Text>
  </View>
}

const styles = StyleSheet.create({
  titleRow: { alignItems: 'center', flexDirection: 'row', gap: 4 },
  editAction: { justifyContent: 'center', marginLeft: 'auto', minHeight: 44, paddingHorizontal: 8 },
  editText: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14 },
  moreAction: { alignItems: 'center', height: 44, justifyContent: 'center', marginRight: -10, width: 44 },
  sheetRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', minHeight: 50 },
  sheetRowQuiet: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15.5 },
  screen: { backgroundColor: colors.background, flex: 1 },
  content: { flexGrow: 1, paddingBottom: 36, paddingHorizontal: 16, paddingTop: 16 },
      navRow: { alignItems: 'center', flexDirection: 'row', minHeight: 44 },
  backButton: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', gap: 5, minHeight: 44, paddingHorizontal: 1 },
  backText: { color: colors.muted, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 13 },
  resultLine: { alignItems: 'center', flexDirection: 'row', gap: 6, marginBottom: 4 },
  resultTitle: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 14 },
  resultContent: { paddingTop: 0, paddingHorizontal: 20 },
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
  number: { color: colors.text, fontSize: 27, fontFamily: 'InstrumentSans_700Bold', letterSpacing: -0.8 },
  resultExercise: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line, paddingVertical: 6.5 },
  resultExerciseName: { fontFamily: 'InstrumentSans_600SemiBold', fontSize: 17, letterSpacing: -0.4, marginBottom: 4 },
  resultBest: { color: colors.accent, fontSize: 15 },
  doneDock: { paddingHorizontal: 20, paddingVertical: 12 },
  done: { alignItems: 'center', backgroundColor: colors.primaryStart, borderRadius: 11, justifyContent: 'center', minHeight: 54 },
  donePressed: { opacity: 0.8 },
  doneText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  sessionHead: { paddingBottom: 12 },
  kicker: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, marginTop: 4 },
  workoutName: { flexShrink: 1, color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 28, lineHeight: 31, letterSpacing: -0.67 },
  facts: { flexDirection: 'row' },
  fact: { flex: 1, minWidth: 0, paddingVertical: 8 },
  factLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12.5, marginTop: 1 },
  factValue: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 18 },
  projectionStatus: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 18, marginTop: 9 },
  exerciseList: { minWidth: 0 },
  exercisePanel: { paddingVertical: 2 },
  exerciseRow: { alignItems: 'center', flexDirection: 'row', gap: 8, minHeight: 56 },
  exerciseRowCopy: { flex: 1, minWidth: 0 },
  exerciseName: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 15, lineHeight: 20 },
  taxonomy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 18, marginTop: 1 },
  exerciseTotals: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] },
  chevronOpen: { transform: [{ rotate: '180deg' }] },
  table: { marginHorizontal: 0 },
  tableHeader: { alignItems: 'center', flexDirection: 'row', minHeight: 32 },
  tableRow: { alignItems: 'center', flexDirection: 'row', minHeight: 36 },
  tableRowShaded: { },
  cell: { color: colors.text, flex: 1, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'], textAlign: 'right' },
  headerCell: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 },
  indexCell: { flex: 0, width: 44, textAlign: 'left' },
  setIndex: { color: colors.muted },
  feedbackRow: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingVertical: 15 },
  notice: { backgroundColor: colors.surfaceRaised, gap: 6, marginTop: 10, padding: 14 },
  noticeTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 15 },
  retryButton: { alignItems: 'center', alignSelf: 'flex-start', justifyContent: 'center', minHeight: 44, minWidth: 44, paddingHorizontal: 2 },
  retryText: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 12 },
  cacheNoticeRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingTop: 10 },
  cacheNotice: { color: colors.muted, flex: 1, fontFamily: 'InstrumentSans_500Medium', fontSize: 12 },
  metadataNotice: { borderBottomColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth, gap: 4, marginTop: 10, paddingVertical: 8 },
  emptyState: { paddingVertical: 22 },
  statusText: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 19 },
})
