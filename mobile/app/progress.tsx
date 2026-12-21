import { FlatTabs } from '../src/TrainSubNav'
import BottomNavigation from '../src/BottomNavigation'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'

import { pluralize } from '../../src/lib/pluralize'
import { formatCompactVolume, formatRoundedVolume } from '../../src/shared/weightUnits'
import { weekCountLabel } from '../../src/lib/workoutCopy'
import { weekMeasure } from '../../src/shared/week'
import {
  formatBestSet, formatCountChange, formatPercentChange, formatSetChange,
  previousPeriodLabel, formatAverageBasis, summarizeAllExercises, workoutVolume, type ProgressSessionLite,
} from '../../src/shared/progress'
import type { SavedWorkout } from '../src/history'
import HistoryHeader from '../src/HistoryHeader'
import { MuscleBars, WeeklyVolumeChart } from '../src/ProgressCharts'
import { readFirstWorkoutAt, readProgressRecords, readProgressSessions, readRecentProgressWorkouts, readWeeklyGoal, retryProgressMaterialization } from '../src/firebase'
import { loadProgressData, mergeProgressSnapshot, recallProgress, rememberProgress, startProgressRead, type ProgressSnapshot } from '../src/progressData'
import { readGeneration } from '../src/scopedRead'
import { useActiveRuntime, useAuthRuntime } from '../src/runtime'
import { colors, pageTitle } from '../src/theme'
import { Icon } from '../src/icons'

const noSessions: ProgressSessionLite[] = []
const ranges = [{ label: '30 days', days: 30 }, { label: '90 days', days: 90 }, { label: 'Year', days: 365 }]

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
  const offsets = useRef({ top: 0, Overview: 0, Muscles: 0, Exercises: 0 })
  const [section, setSection] = useState<'Overview' | 'Exercises' | 'Muscles'>('Overview')
  const [rangeDays, setRangeDays] = useState(90)
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(() => recallProgress(uid))
  // Null until the latest workouts and the goal are read, and again when either read fails: no tiles then, not an empty week.
  const [recent, setRecent] = useState<{ workouts: SavedWorkout[]; goal: number; at: number } | null>(null)
  const router = useRouter()

  useFocusEffect(useCallback(() => {
    setLoading(true)
    const since = readGeneration()
    return startProgressRead(() => loadProgressData(uid, rangeDays, {
      recent: readRecentProgressWorkouts, retryMaterialization: retryProgressMaterialization,
      sessions: readProgressSessions, records: readProgressRecords, firstWorkout: readFirstWorkoutAt, weeklyGoal: readWeeklyGoal,
    }), (result) => {
      setRecent(result.recentWorkouts && result.weeklyGoal !== null ? { workouts: result.recentWorkouts, goal: result.weeklyGoal, at: result.fetchedAt } : null)
      setSnapshot((previous) => {
        const next = mergeProgressSnapshot(previous, result, rangeDays)
        rememberProgress(uid, next, since)
        return next
      })
    },
    () => {
      setRecent(null)
      setSnapshot((previous) => ({ sessions: previous?.sessions ?? null, records: previous?.records ?? null,
        sessionsError: true, recordsError: true, freshnessUncertain: true }))
    }, () => setLoading(false))
  }, [uid, rangeDays, attempt]))

  const coverage = (snapshot?.sessions?.rangeDays ?? 0) >= rangeDays
  const sessions = coverage ? snapshot?.sessions?.sessions ?? noSessions : noSessions
  const fetchedAt = coverage ? snapshot?.sessions?.fetchedAt ?? 0 : 0
  const records = snapshot?.records?.records ?? []
  const currentSessions = useMemo(() => sessions.filter((session) => session.finishedAt >= fetchedAt - rangeDays * 86_400_000), [sessions, fetchedAt, rangeDays])
  const firstWorkoutAt = coverage ? snapshot?.sessions?.firstWorkoutAt ?? null : null
  const summary = useMemo(() => summarizeAllExercises(sessions, rangeDays, fetchedAt, firstWorkoutAt), [sessions, rangeDays, fetchedAt, firstWorkoutAt])
  const compared = summary.exercisesCompared
  const rangeEmpty = coverage && currentSessions.length === 0 && !(sessions.length === 0 && records.length === 0 && !!snapshot?.records && !snapshot.sessionsError && !snapshot.recordsError)
  const empty = coverage && !rangeEmpty && sessions.length === 0 && records.length === 0 && !!snapshot?.records && !snapshot.sessionsError && !snapshot.recordsError
  // Records only decide whether an empty range means an empty account.
  const sessionsStale = !!(snapshot?.sessionsError || (snapshot?.recordsError && sessions.length === 0))
  const retryable = !!snapshot?.freshnessUncertain || sessionsStale
  const nothingLoaded = !snapshot?.sessions && !snapshot?.records
  // With nothing loaded one connection message says it all; partial data lists what is stale.
  const notices = retryable && nothingLoaded ? ['Check your connection and try again.'] : [
    ...(snapshot?.freshnessUncertain ? ['Could not confirm data freshness. Recent workouts may not be visible yet.'] : []),
    ...(sessionsStale ? ['Could not refresh workout data.'] : []),
    ...(coverage && snapshot?.sessions?.truncated ? ['Workout analytics include the 5,000 most recent entries.'] : []),
  ]
  const chartWidth = Math.max(280, width - 58)

  return <SafeAreaView edges={['top']} style={styles.screen}>
    <StatusBar style="light" />
    <HistoryHeader>
      {coverage && currentSessions.length > 0 && <View style={{ flex: 1, alignItems: 'center' }}>
        <FlatTabs label="Progress sections" current={section === 'Muscles' && !summary.muscles.length ? 'Overview' : section}
          items={summary.muscles.length ? [['Overview', 'Overview'], ['Exercises', 'Exercises'], ['Muscles', 'Muscles']] : [['Overview', 'Overview'], ['Exercises', 'Exercises']]}
          onPress={value => { setSection(value); scroll.current?.scrollTo({ y: offsets.current.top + offsets.current[value], animated: false }) }} />
      </View>}
    </HistoryHeader>
    <ScrollView ref={scroll} contentContainerStyle={[styles.content, { paddingBottom: 44 }]} keyboardShouldPersistTaps="handled">
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>Progress</Text>
        {/* Loading shows below the range switch, so the switch does not move when it ends. */}
        {!coverage && !notices.length && !loading && <Text style={styles.subtitle}>Workout data is temporarily unavailable.</Text>}
        <View accessibilityRole="radiogroup" accessibilityLabel="Date range" style={styles.ranges}>{ranges.map(({ label, days }) => <Pressable key={days} accessibilityRole="radio" accessibilityState={{ selected: rangeDays === days }} onPress={() => { setRangeDays(days); setSection('Overview') }} style={[styles.rangeButton, rangeDays === days && styles.rangeActive]}><Text style={[styles.rangeText, rangeDays === days && styles.rangeTextActive]}>{label}</Text></Pressable>)}</View>
      </View>

      {loading && !coverage && <View style={styles.loading}><ActivityIndicator color={colors.accent} /><Text style={styles.muted}>Loading progress…</Text></View>}
      {notices.length > 0 && <View accessibilityRole="alert" style={styles.notice}><View style={styles.noticeText}><Text style={styles.noticeTitle}>{retryable ? (nothingLoaded ? 'Could not load data' : 'Data needs refreshing') : 'Data range has been limited'}</Text>{notices.map((notice) => <Text key={notice} style={styles.noticeCopy}>{notice}</Text>)}</View>{retryable && <Pressable accessibilityRole="button" disabled={loading} onPress={() => setAttempt((value) => value + 1)} style={styles.retry}><Text style={styles.link}>{loading ? 'Refreshing…' : 'Try again'}</Text></Pressable>}</View>}


      {coverage && currentSessions.length > 0 && <View style={styles.analysis} onLayout={e => { offsets.current.top = e.nativeEvent.layout.y }}>
        <View accessibilityLabel="All exercises" onLayout={e => { offsets.current.Overview = e.nativeEvent.layout.y }}>
          <View style={styles.heroRow}>
            <Text accessibilityRole="header" style={styles.heroLabel}><Text style={styles.heroStrong}>All exercises</Text> · {formatAverageBasis(summary)}</Text>
            <Text style={[styles.heroLabel, styles.heroEnd]}>Workouts</Text>
          </View>
          <View style={styles.heroRow}>
            <Text numberOfLines={1} style={styles.heroValue}>{summary.headlineVolume === null ? '—' : <>{formatRoundedVolume(summary.headlineVolume, units)}<Text style={styles.heroUnit}> {units}{summary.averageVolume === null ? '' : ' / week'}</Text></>}</Text>
            <Text style={styles.heroCount}>{summary.workouts}</Text>
          </View>
          {(summary.comparable || summary.averageDelta !== null) && <View style={[styles.heroRow, styles.heroDeltaRow]}>
            <Text style={styles.heroLabel}>{summary.averageDelta !== null && <><Text style={styles.heroStrong}>{formatPercentChange(summary.averageDelta)}</Text> vs {previousPeriodLabel(rangeDays)}</>}</Text>
            {summary.comparable && <Text style={[styles.heroLabel, styles.heroStrong]}>{formatCountChange(summary.workouts - summary.previousWorkouts)}</Text>}
          </View>}
          <View style={styles.weekly}><WeeklyVolumeChart key={rangeDays} weeks={summary.weeks} trainingWeeks={summary.trainingWeeks} average={summary.averageVolume} units={units} width={chartWidth} /></View>
          {recent && <WeekTiles workouts={recent.workouts} goal={recent.goal} at={recent.at} units={units} />}
        </View>
        {summary.muscles.length > 0 && <View onLayout={e => { offsets.current.Muscles = e.nativeEvent.layout.y }}>
          <View style={styles.panelHead}><Text accessibilityRole="header" style={styles.panelTitle}>Sets per muscle group</Text><Text style={styles.panelBadge}>{summary.muscleBasis === 'average' ? 'avg / training week' : 'this week'}</Text></View>
          <MuscleBars points={summary.muscles} />
          <Text style={styles.note}>Assisting muscles count half.</Text>
        </View>}
        <View onLayout={e => { offsets.current.Exercises = e.nativeEvent.layout.y }}>
          <View style={styles.panelHead}><Text accessibilityRole="header" style={styles.panelTitle}>Exercises</Text><Text style={styles.panelBadge}>best set{compared ? ` · vs ${previousPeriodLabel(rangeDays)}` : ''}</Text></View>
          {summary.exercises.map((row) => {
            const change = formatSetChange(row.change, units)
            const label = `${row.exerciseName}, best set ${formatBestSet(row.best, units)}${change ? `, ${change}` : ''}`
            const cells = <><Text numberOfLines={1} style={styles.exerciseName}>{row.exerciseName}</Text><Text style={styles.exerciseBest}>{formatBestSet(row.best, units)}</Text>{compared && <Text numberOfLines={1} style={styles.exerciseChange}>{change}</Text>}</>
            return <Pressable key={row.key} accessibilityRole="button" accessibilityLabel={label} onPress={() => router.push({ pathname: '/exercises/[source]/[id]', params: { source: row.exerciseSource, id: row.exerciseId, from: 'progress' } })} style={styles.exerciseRow}>{cells}<Icon name="chevron-right" size={16} color={colors.mutedSoft} /></Pressable>
          })}
        </View>
      </View>}

      {rangeEmpty && <View style={styles.empty}><Text style={styles.emptyTitle}>No workouts in this date range</Text><Text style={styles.muted}>Earlier workouts are still saved.</Text>{rangeDays < 365 && <Pressable accessibilityRole="button" onPress={() => setRangeDays(365)} style={styles.emptyAction}><Text style={styles.link}>Show year</Text></Pressable>}</View>}
      {empty && <View style={styles.empty}><Text style={styles.emptyTitle}>No data</Text><Text style={styles.muted}>Complete a few workouts to see your progress.</Text></View>}
    </ScrollView>
  <BottomNavigation />
  </SafeAreaView>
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
    <Text accessibilityRole="header" style={styles.panelTitle}>This week</Text>
    <View style={styles.weekTiles}>{tiles.map((tile) => <View key={tile.label} accessible style={styles.weekTile}>
      <Text style={styles.weekLabel}>{tile.label}</Text><Text style={styles.weekValue}>{tile.value}</Text>{tile.copy && <Text style={styles.weekCopy}>{tile.copy}</Text>}
    </View>)}</View>
  </View>
}

const styles = StyleSheet.create({
  week: { marginTop: 24 }, weekTiles: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 16, marginTop: 8 }, weekTile: { flexBasis: '45%', flexGrow: 1 },
  weekLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 }, weekValue: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 18, fontVariant: ['tabular-nums'] }, weekCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 16 },
  screen: { flex: 1, backgroundColor: colors.background }, content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 44 },
  heading: { gap: 12, paddingBottom: 20 }, title: pageTitle, link: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 13 }, subtitle: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 21 }, muted: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 20 },
  ranges: { flexDirection: 'row', gap: 2, padding: 3, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.035)' }, rangeButton: { flex: 1, minHeight: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 9 }, rangeActive: { backgroundColor: colors.choiceSelected }, rangeText: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 13 }, rangeTextActive: { color: colors.text },
  loading: { paddingVertical: 50, alignItems: 'center', gap: 12 }, notice: { flexDirection: 'row', alignItems: 'center', gap: 8, borderColor: 'rgba(244, 238, 232, 0.15)', borderWidth: 1, borderRadius: 8, padding: 12, backgroundColor: 'rgba(244, 238, 232, 0.036)', marginBottom: 14 }, noticeText: { flex: 1 }, noticeTitle: { color: colors.text, fontFamily: 'InstrumentSans_700Bold', fontSize: 13 }, noticeCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 11, lineHeight: 16, marginTop: 4 }, retry: { minHeight: 44, justifyContent: 'center' },
  analysis: { gap: 24, marginBottom: 24 }, panelHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', minHeight: 28, marginBottom: 4, gap: 12 }, panelTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 17, letterSpacing: -0.2 }, panelBadge: { flexShrink: 1, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, textAlign: 'right' },
  heroRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 16 }, heroDeltaRow: { marginTop: 4 }, heroLabel: { flexShrink: 1, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20 }, heroStrong: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold' },
  heroEnd: { flexShrink: 0 }, heroValue: { flexShrink: 1, color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 40, lineHeight: 44, letterSpacing: -1.3, fontVariant: ['tabular-nums'] }, heroUnit: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 18, letterSpacing: 0 }, heroCount: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 26, lineHeight: 44, letterSpacing: -0.4, fontVariant: ['tabular-nums'] }, weekly: { marginTop: 4 },
  note: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 22, marginTop: 4 },
  exerciseRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }, exerciseName: { flex: 1, color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 15 }, exerciseBest: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15, textAlign: 'right', fontVariant: ['tabular-nums'] }, exerciseChange: { width: 68, color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, textAlign: 'right', fontVariant: ['tabular-nums'] }, 
  empty: { gap: 8, paddingVertical: 22, marginBottom: 15 }, emptyTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 }, emptyAction: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' },
})
