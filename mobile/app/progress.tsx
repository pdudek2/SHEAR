import { FlatTabs } from '../src/TrainSubNav'
import BottomNavigation from '../src/BottomNavigation'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, AppState, BackHandler, Image, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeaderScreen } from '../src/HeaderScreen'
import { StatusBar } from 'expo-status-bar'

import { pluralize } from '../../src/lib/pluralize'
import { formatCompactVolume } from '../../src/shared/weightUnits'
import { weekCountLabel } from '../../src/lib/workoutCopy'
import { weekMeasure } from '../../src/shared/week'
import { formatCountChange, progressDay, progressView, summarizeAllExercises, workoutVolume, type ExerciseSummaryRow, type ProgressSessionLite } from '../../src/shared/progress'
import { initialView, sections, type ResultsView } from '../../src/shared/results'
import { periods } from '../../src/shared/workoutHistory'
import stairs from '../../src/assets/session/stairs.png'
import { ResultPicker } from '../src/ResultPicker'
import { LiftList, LiftDetail } from '../src/LiftResults'
import { ResultsOverview } from '../src/ResultsOverview'
import type { SavedWorkout } from '../src/history'
import HistoryHeader from '../src/HistoryHeader'
import { MuscleResults } from '../src/MuscleResults'
import { getMuscleLabel } from '../../src/lib/exerciseLabels'
import { readFirstWorkoutAt, readLatestProgressRecord, readProgressSessions, readRecentProgressWorkouts, readWeeklyGoal, retryProgressMaterialization } from '../src/firebase'
import { canReuseProgress, loadProgressData, mergeProgressSnapshot, recallProgress, recallProgressRecent, rememberProgress, rememberProgressRecent, startProgressRead, type ProgressRecent, type ProgressSnapshot } from '../src/progressData'
import { readGeneration, subscribeReadGeneration } from '../src/scopedRead'
import { useActiveRuntime, useAuthRuntime } from '../src/runtime'
import { colors } from '../src/theme'
import { Icon } from '../src/icons'

const noSessions: ProgressSessionLite[] = []

export default function ProgressScreen() {
  const { user } = useAuthRuntime()
  if (!user) return <SafeAreaView edges={['top']} style={styles.screen}><StatusBar style="light" /><Text style={styles.muted}>Restoring sign-in…</Text></SafeAreaView>
  return <ProgressContent key={user.uid} uid={user.uid} />
}

function ProgressContent({ uid }: { uid: string }) {
  const active = useActiveRuntime()
  const units = active.state.units
  const { width } = useWindowDimensions()
  const scroll = useRef<ScrollView>(null)
  const contentRef = useRef<View>(null!)
  const position = useRef({ y: 0, parent: 0, list: 0, target: null as number | null })
  const [view, setView] = useState<ResultsView>(initialView)
  const update = useCallback((patch: Partial<ResultsView>) => setView(current => ({ ...current, ...patch })), [])
  const open = useCallback((row: ExerciseSummaryRow, ids?: string[]) => {
    position.current.parent = position.current.y
    position.current.target = 0
    update({ exercise: row.key, metric: 'load', open: ids ?? null })
  }, [update])
  const back = useCallback(() => {
    if (!view.exercise && !view.muscle) return false
    position.current.target = view.exercise ? position.current.parent : position.current.list
    setView(current => view.exercise ? { ...current, exercise: null } : { ...current, muscle: null })
    return true
  }, [view.exercise, view.muscle])
  useFocusEffect(useCallback(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', back)
    return () => listener.remove()
  }, [back]))
  const [rangeDays, setRangeDays] = useState(90)
  const selectedDays = useRef(90)
  const request = useRef<{ days: number; day: string; generation: number; cancel: () => void } | null>(null)
  const [loading, setLoading] = useState(true)
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(() => recallProgress(uid))
  // Null until the latest workouts and the goal are read, and again when either read fails: no tiles then, not an empty week.
  const [recent, setRecent] = useState<ProgressRecent<SavedWorkout> | null>(() => recallProgressRecent<SavedWorkout>(uid))
  const router = useRouter()

  const refresh = useCallback(() => {
    request.current?.cancel()
    const days = selectedDays.current
    setLoading(true)
    const since = readGeneration()
    const cancel = startProgressRead(signal => loadProgressData(uid, days, {
      signal, recent: readRecentProgressWorkouts, retryMaterialization: retryProgressMaterialization,
      sessions: readProgressSessions, records: readLatestProgressRecord, firstWorkout: id => readFirstWorkoutAt(id, 'finishedAt'), weeklyGoal: readWeeklyGoal,
    }), (result) => {
      const nextRecent = result.recentWorkouts && result.weeklyGoal !== null ? {
        workouts: result.recentWorkouts, goal: result.weeklyGoal, at: result.fetchedAt, firstWorkoutAt: result.firstWorkoutAt,
      } : null
      setRecent(nextRecent)
      rememberProgressRecent(uid, result.freshness === 'fresh' ? nextRecent : null, since)
      setSnapshot((previous) => {
        const next = mergeProgressSnapshot(previous, result, days)
        rememberProgress(uid, next, since)
        return next
      })
    },
    () => {
      setRecent(null)
      rememberProgressRecent(uid, null, since)
      setSnapshot((previous) => ({ sessions: previous?.sessions ?? null, records: previous?.records ?? null,
        sessionsError: true, recordsError: true, freshness: 'uncertain' }))
    }, () => setLoading(false))
    request.current = { days, day: progressDay(), generation: since, cancel }
  }, [uid])

  useFocusEffect(useCallback(() => {
    refresh()
    const unsubscribe = subscribeReadGeneration(refresh)
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active' && request.current && request.current.day !== progressDay()) refresh()
    })
    return () => {
      unsubscribe()
      subscription.remove()
      request.current?.cancel()
      request.current = null
    }
  }, [refresh]))

  function changeRange(days: number) {
    if (selectedDays.current === days) return
    selectedDays.current = days
    setRangeDays(days)
    update({ filter: null, week: null, open: null })
    const active = request.current
    if (!active) return
    const covered = loading
      ? active.days >= days && active.generation === readGeneration() && active.day === progressDay()
      : canReuseProgress(uid, snapshot, days)
    if (!covered) refresh()
  }

  const coverage = (snapshot?.sessions?.rangeDays ?? 0) >= rangeDays
  const sessions = coverage ? snapshot?.sessions?.sessions ?? noSessions : noSessions
  const fetchedAt = coverage ? snapshot?.sessions?.fetchedAt ?? 0 : 0
  const firstWorkoutAt = coverage ? snapshot?.sessions?.firstWorkoutAt ?? null : null
  const omittedAt = coverage ? snapshot?.sessions?.omittedAt ?? null : null
  const summary = useMemo(() => summarizeAllExercises(sessions, rangeDays, fetchedAt, firstWorkoutAt, omittedAt), [sessions, rangeDays, fetchedAt, firstWorkoutAt, omittedAt])
  const selected = summary.exercises.find(row => row.key === view.exercise)
  const { content, retryableIssues } = progressView({
    sessions: coverage ? sessions : null,
    records: snapshot?.recordsError ? null : snapshot?.records?.records ?? null,
    recent, rangeDays, fetchedAt, sessionsError: !!snapshot?.sessionsError, freshness: snapshot?.freshness ?? 'fresh',
  })
  const retryable = retryableIssues.length > 0
  const nothingLoaded = !snapshot?.sessions && !snapshot?.records
  // With nothing loaded one connection message says it all; partial data lists what is stale.
  const notices = retryable && nothingLoaded ? ['Check your connection and try again.'] : [
    ...retryableIssues,
    ...(summary.limited ? ['Workout analytics include the 5,000 most recent entries.'] : []),
  ]
  const detail = !!(view.exercise || view.muscle)
  const workout = (workoutId: string) => router.push({ pathname: '/workout/[workoutId]', params: { workoutId, from: 'progress' } })
  const overview = view.section === 'Overview'
  const height = overview ? Math.min(180, Math.max(132, width * 0.36)) : 125
  const range = <ResultPicker title="Date range" options={periods} value={String(rangeDays)}
    onChange={value => changeRange(Number(value))} />
  const week = useMemo(() => recent && weekMeasure(recent.workouts, new Date(recent.at), w => workoutVolume(w.exercises)), [recent])
  const restore = () => {
    if (position.current.target === null) return
    scroll.current?.scrollTo({ y: position.current.target, animated: false })
    position.current.target = null
  }
  return <HeaderScreen>
    <HistoryHeader hideBrand={detail}>
      {detail ? <Pressable accessibilityRole="button" onPress={back} style={styles.back}><Icon name="arrow-left" size={20} color={colors.text} /><Text style={styles.backText}>{view.exercise && view.muscle ? getMuscleLabel(view.muscle) : view.section}</Text></Pressable>
        : <View style={{ flex: 1, alignItems: 'center' }}>
          <FlatTabs label="Progress sections" current={view.section} items={sections.map(label => [label, label] as const)}
            onPress={section => { scroll.current?.scrollTo({ y: 0, animated: false }); update({ section }) }} />
        </View>}
    </HistoryHeader>
    <ScrollView ref={scroll} innerViewRef={contentRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
      onScroll={event => { position.current.y = event.nativeEvent.contentOffset.y }} scrollEventThrottle={32}>
      {!selected && !(view.muscle && !view.exercise && content === 'results') && <View style={[styles.heading, { minHeight: height, paddingTop: overview ? 28 : 18 }]}>
        {overview && <Image source={stairs} fadeDuration={0} resizeMode="stretch" style={[StyleSheet.absoluteFill, { width, height }]} />}
        <View style={[StyleSheet.absoluteFill, overview ? styles.shade : styles.fade]} />
        <Text accessibilityRole="header" style={[styles.title, width < 380 && { fontSize: 35 }]}>{overview ? 'Progress' : view.section === 'Exercises' ? 'Best sets' : 'Weekly sets'}</Text>
        {range}
        {!coverage && !notices.length && !loading && <Text style={styles.subtitle}>Workout data is temporarily unavailable.</Text>}
      </View>}

      {loading && content === 'unknown' && !retryable && <View style={styles.loading}><ActivityIndicator color={colors.accent} /><Text style={styles.muted}>Loading progress…</Text></View>}
      {notices.length > 0 && <View accessibilityRole="alert" style={styles.notice}><View style={styles.noticeText}><Text style={styles.noticeTitle}>{retryable ? (nothingLoaded ? 'Could not load data' : 'Data needs refreshing') : 'Data range has been limited'}</Text>{notices.map((notice) => <Text key={notice} style={styles.noticeCopy}>{notice}</Text>)}</View>{retryable && <Pressable accessibilityRole="button" disabled={loading} onPress={refresh} style={styles.retry}><Text style={styles.link}>{loading ? 'Refreshing…' : 'Try again'}</Text></Pressable>}</View>}


      {content === 'results' && <View key={view.exercise ?? view.muscle ?? view.section} onLayout={restore}>
        {selected ? <LiftDetail row={selected} scroll={scroll} contentRef={contentRef} units={units} range={range} view={view} update={update}
          workout={workout} />
          : view.exercise ? <Text style={styles.muted}>No workouts in this date range</Text>
          : overview ? <ResultsOverview summary={summary} units={units} days={rangeDays} open={open}
            week={week && recent && { done: week.done, goal: recent.goal, content: <WeekTiles {...recent} units={units} /> }}
            exercises={filter => { position.current.target = 0; update({ section: 'Exercises', filter, search: '' }) }} />
          : view.section === 'Exercises' ? <LiftList rows={summary.exercises} units={units} view={view} update={update} open={open} />
          : <MuscleResults summary={summary} range={range} view={view} update={update} open={open} workout={workout}
            select={muscle => { position.current.list = position.current.y; position.current.target = 0; update({ muscle }) }} />}
      </View>}

      {content === 'earlier' && <View style={styles.empty}><Text style={styles.emptyTitle}>No workouts in this date range</Text><Text style={styles.muted}>Earlier workouts are still saved.</Text>{rangeDays < 365 && <Pressable accessibilityRole="button" onPress={() => changeRange(365)} style={styles.emptyAction}><Text style={styles.link}>Show year</Text></Pressable>}</View>}
      {content === 'empty' && <View style={styles.empty}><Text style={styles.emptyTitle}>No workouts yet</Text><Pressable accessibilityRole="button" onPress={() => router.navigate('/dashboard')} style={styles.emptyAction}><Text style={styles.link}>Go to Today</Text></Pressable></View>}
    </ScrollView>
  <BottomNavigation />
  </HeaderScreen>
}

// This week in Train's measure; a tile without a value is left out.
function WeekTiles({ workouts, goal, at, units }: { workouts: SavedWorkout[]; goal: number; at: number; units: 'kg' | 'lbs' }) {
  const week = weekMeasure(workouts, new Date(at), (workout) => workoutVolume(workout.exercises))
  const delta = week.done - week.previousDone
  const peak = week.peakDay
  const tiles = [
    { label: 'Workouts', value: weekCountLabel(week.done, goal), copy: `${delta === 0 ? 'No change' : formatCountChange(delta)} compared with last week` },
    // With one training day its volume is the week's, which the chart above already shows.
    peak && { label: 'Strong day', value: peak.label, copy: `${peak.volume === week.volume ? '' : `${formatCompactVolume(peak.volume, units)} • `}${peak.sets} ${pluralize(peak.sets, 'set', 'sets')}` },
    week.averageMinutes > 0 && {
      label: 'Average session', value: `${week.averageMinutes} min`,
      copy: week.done > 1 && week.volume > 0 ? `${formatCompactVolume(Math.round(week.volume / week.done), units)} per workout` : null,
    },
  ].filter((tile) => !!tile)
  return <View style={styles.week}>
    <View style={styles.weekTiles}>{tiles.map((tile) => <View key={tile.label} accessible style={styles.weekTile}>
      <Text style={styles.weekLabel}>{tile.label}</Text><Text style={styles.weekValue}>{tile.value}</Text>{tile.copy && <Text style={styles.weekCopy}>{tile.copy}</Text>}
    </View>)}</View>
  </View>
}

const styles = StyleSheet.create({
  week: { marginTop: 24 }, weekTiles: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 16, marginTop: 8 }, weekTile: { flexBasis: '45%', flexGrow: 1 },
  weekLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 }, weekValue: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 18, fontVariant: ['tabular-nums'] }, weekCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 16 },
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingHorizontal: 20, paddingBottom: 44 },
  heading: { marginHorizontal: -20, paddingHorizontal: 20, alignItems: 'flex-start' },
  shade: { experimental_backgroundImage: `linear-gradient(180deg, ${colors.surface}, ${colors.surface}00 14%, ${colors.background}00 76%, ${colors.background})` },
  fade: { experimental_backgroundImage: `linear-gradient(180deg, ${colors.surface}, ${colors.background})` },
  title: { color: colors.text, fontSize: 38, lineHeight: 45, letterSpacing: -1.9, fontFamily: 'InstrumentSans_700Bold' },
  link: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 15 },
  subtitle: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  back: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 8, paddingLeft: 10 },
  backText: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 16 },
  loading: { paddingVertical: 50, alignItems: 'center', gap: 12 }, notice: { flexDirection: 'row', alignItems: 'center', gap: 8, borderColor: 'rgba(244, 238, 232, 0.15)', borderWidth: 1, borderRadius: 8, padding: 12, backgroundColor: 'rgba(244, 238, 232, 0.036)', marginBottom: 14 }, noticeText: { flex: 1 }, noticeTitle: { color: colors.text, fontFamily: 'InstrumentSans_700Bold', fontSize: 13 }, noticeCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 11, lineHeight: 16, marginTop: 4 }, retry: { minHeight: 44, justifyContent: 'center' },
  muted: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  empty: { gap: 8, paddingVertical: 22, marginBottom: 15 }, emptyTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 }, emptyAction: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
})
