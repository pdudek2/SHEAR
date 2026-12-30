import { ResultDock, ResultEntry, ResultHeader, WorkoutSaving } from '../../src/WorkoutResult'
import WorkoutDraftRecovery from '../../src/WorkoutDraftRecovery'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeaderScreen } from '../../src/HeaderScreen'
import { StatusBar } from 'expo-status-bar'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'

import { exercises as exerciseCatalog } from '../../../data/exercises'
import { EXERCISE_CATEGORY_LABELS, getEquipmentLabel } from '../../../src/lib/exerciseLabels'
import { workoutTap } from '../../../src/shared/workoutPress'
import { mainExercise } from '../../../src/shared/workoutMoments'
import { countsTowardVolume } from '../../../src/shared/progress'
import { kgToDisplayWeight } from '../../../src/shared/weightUnits'
import { readExerciseMetadata, readSavedWorkout } from '../../src/firebase'
import { useSessionRead } from '../../src/useSessionRead'
import { useActiveRuntime, useAuthRuntime, useOptionalClosureRuntime } from '../../src/runtime'
import ActiveWorkoutReturnBar from '../../src/ActiveWorkoutReturnBar'
import { workoutFocusLabel, workoutSetVolumeLabel } from '../../src/history'
import { workoutTitle } from '../../../src/lib/workoutCopy'
import { colors } from '../../src/theme'
import { Icon } from '../../src/icons'
import { WorkoutSteps } from '../../src/WorkoutSteps'
import { BottomSheet } from '../../src/BottomSheet'
import { WorkoutResultSkeleton } from '../../src/WorkoutResultSkeleton'
import { Reveal } from '../../src/Reveal'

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
  const prepareToday = resultIsValid && !!workout
  useFocusEffect(useCallback(() => {
    if (prepareToday) router.prefetch('/dashboard')
  }, [prepareToday, router]))
  const origin = from === 'exercise' ? 'Exercise' : from === 'train' ? 'Train' : from === 'progress' ? 'Progress' : 'History'
  const progressExercise = workout?.materialized ? mainExercise(workout) : null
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
  if (user && resultIsValid && workoutRead.state.status === 'loading' && closure.preview && closure.preview.id === workoutId) {
    return <WorkoutSaving workout={closure.preview} units={active.state.units} />
  }

  if (!user) return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <StatusBar style="light" />
      <Text accessibilityLiveRegion="polite" style={styles.statusText}>Restoring sign-in…</Text>
    </SafeAreaView>
  )

  return (
    <HeaderScreen>
      {!resultIsValid && <ActiveWorkoutReturnBar top />}
      <ScrollView contentContainerStyle={styles.content}>
        {!resultIsValid && <View style={styles.navRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${origin}`} onPress={back} style={styles.backButton}>
            <Icon name="chevron-left" size={18} /><Text style={styles.backText}>{origin}</Text>
          </Pressable>
          {workout && <>
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/workout-edit/[workoutId]', params: { workoutId } })} style={styles.editAction}><Text style={styles.editText}>Edit workout</Text></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="More workout actions" onPress={() => setMoreOpen(true)} style={styles.moreAction}><Icon name="more" size={20} color={colors.text} /></Pressable>
          </>}
        </View>}

        <WorkoutDraftRecovery uid={user.uid} workoutId={workoutId} />


        {validWorkoutId && workoutRead.state.status === 'loading' && (resultIsValid
          ? <WorkoutResultSkeleton />
          : <View style={styles.feedbackRow}><ActivityIndicator color={colors.accent} /><Text style={styles.statusText}>Loading workout…</Text></View>)}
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
          <ResultHeader workout={workout} units={active.state.units} status={resultIsValid ? 'saved' : 'archive'} focusLabel={focusLabel} />
          {!workout.materialized && <Text accessibilityLiveRegion="polite" style={styles.projectionStatus}>Stats are still syncing.</Text>}

          <View style={styles.exerciseList}>
            {workout.exercises.map((exercise, index) => {
              const exerciseData = exercise.exerciseId ? exerciseMap.get(`${exercise.exerciseSource}:${exercise.exerciseId}`) : undefined
              const category = exerciseData?.category ? EXERCISE_CATEGORY_LABELS[exerciseData.category] ?? exerciseData.category : null
              const equipment = exerciseData?.equipment ? getEquipmentLabel(exerciseData.equipment) : null
              const open = openExercises.includes(index)
              const volumeCounts = countsTowardVolume(exercise.exerciseId, exercise.exerciseSource)
              return <ResultEntry key={`${exercise.exerciseSource}:${exercise.exerciseId ?? exercise.name}:${index}`}
                exercise={exercise} units={active.state.units} open={open} archive={!resultIsValid}
                taxonomy={[category, equipment].filter(Boolean).map(item => ' · ' + item).join('')}
                onToggle={() => setOpenExercises(open ? openExercises.filter((item) => item !== index) : [...openExercises, index])}>
                {volumeCounts && exercise === progressExercise && uid && <WorkoutSteps uid={uid} workout={workout} units={active.state.units} expanded={open} />}
                <Reveal open={open}><View accessibilityLabel={`Sets: ${exercise.name}`} style={styles.table}>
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
                    <Text style={styles.cell}>{volumeCounts ? workoutSetVolumeLabel(set.weight, set.reps, active.state.units) : '—'}</Text>
                  </View>)}
                </View></Reveal>
              </ResultEntry>
            })}
          </View>
        </>}
      </ScrollView>
      {resultIsValid && <ResultDock done={workoutTap(back, 'train')} />}
      {moreOpen && <BottomSheet title={heroLabel} onClose={() => setMoreOpen(false)}>
        {(close) => <Pressable accessibilityRole="button" onPress={() => close(() => router.push({ pathname: '/workout-edit/[workoutId]', params: { workoutId, action: 'delete' } }))} style={styles.sheetRow}>
          <Text style={styles.sheetRowQuiet}>Delete workout</Text><Icon name="trash" size={16} />
        </Pressable>}
      </BottomSheet>}
    </HeaderScreen>
  )
}

const styles = StyleSheet.create({
  editAction: { justifyContent: 'center', marginLeft: 'auto', minHeight: 44, paddingHorizontal: 8 },
  editText: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14 },
  moreAction: { alignItems: 'center', height: 44, justifyContent: 'center', marginRight: -10, width: 44 },
  sheetRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', minHeight: 50 },
  sheetRowQuiet: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15.5 },
  screen: { backgroundColor: colors.background, flex: 1 },
  content: { flexGrow: 1, paddingBottom: 36, paddingHorizontal: 20 },
  navRow: { alignItems: 'center', flexDirection: 'row', minHeight: 62, paddingHorizontal: 20, marginHorizontal: -20, backgroundColor: colors.surface },
  backButton: { alignItems: 'center', flexDirection: 'row', minHeight: 44, marginLeft: -5 },
  backText: { color: colors.secondary, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15 },
  projectionStatus: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 18, marginTop: 9 },
  exerciseList: { minWidth: 0 },
  exerciseTotals: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] },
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
