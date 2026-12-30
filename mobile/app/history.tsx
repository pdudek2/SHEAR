import historyArt from '../../src/assets/session/history.webp'
import WorkoutDraftRecovery from '../src/WorkoutDraftRecovery'
import BottomNavigation from '../src/BottomNavigation'
import { memo, useCallback, useMemo, useState, useRef } from 'react'
import { ActivityIndicator, BackHandler, Image, Pressable, useWindowDimensions, SectionList, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeaderScreen } from '../src/HeaderScreen'
import { StatusBar } from 'expo-status-bar'
import { useFocusEffect, useRouter } from 'expo-router'
import Svg, { Circle, Path } from 'react-native-svg'

import { exercises as exerciseCatalog } from '../../data/exercises'
import { EXERCISE_CATEGORY_LABELS } from '../../src/lib/exerciseLabels'
import { pluralize } from '../../src/lib/pluralize'
import { workoutTitle } from '../../src/lib/workoutCopy'
import { readExerciseMetadata, readWorkoutHistory } from '../src/firebase'
import {
  deriveWorkout,
  filterWorkouts,
  formatWorkoutDuration,
  hasRecordedDuration,
  groupWorkoutsByMonth,
  type HistoryRange,
  type SavedWorkout,
  workoutVolumeLabel,
} from '../src/history'
import { useSessionRead } from '../src/useSessionRead'
import { useActiveRuntime, useAuthRuntime } from '../src/runtime'
import HistoryHeader from '../src/HistoryHeader'
import { BottomSheet } from '../src/BottomSheet'
import { monthCalendar } from '../../src/shared/monthCalendar'
import { colors, fieldColors } from '../src/theme'
import { Icon } from '../src/icons'
import { ResultPicker } from '../src/ResultPicker'
import { historyPeriods, savedBest } from '../../src/shared/workoutHistory'
import type { WeightUnits } from '../../src/shared/weightUnits'

const noWorkouts: SavedWorkout[] = []
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

type HistoryRowItem = ReturnType<typeof filterWorkouts<SavedWorkout>>[number]

const HistoryRow = memo(function HistoryRow({ item: { workout, totalSets, totalVolume, matches }, units, onOpen }: {
  item: HistoryRowItem; units: WeightUnits; onOpen: (workoutId: string) => void
}) {
  const started = new Date(workout.startedAt)
  return (
    <Pressable accessibilityRole="button" onPress={() => onOpen(workout.id)} style={styles.workoutRow}>
      <View style={styles.workoutMain}>
        <View style={styles.workoutDate}>
          <Text style={styles.workoutWeekday}>{WEEKDAYS[started.getDay()]}</Text>
          <Text style={styles.workoutDay}>{started.getDate()}</Text>
        </View>
        <View style={styles.workoutCopy}>
          <View style={styles.info}>
            <Text style={styles.workoutTitle}>{workoutTitle(workout)}</Text>
            {hasRecordedDuration(workout.startedAt, workout.finishedAt) && <Text style={styles.duration}>{formatWorkoutDuration(workout.startedAt, workout.finishedAt)}</Text>}
          </View>
          {matches.length ? matches.map((ex, index) => <View key={index} style={[styles.info, { marginTop: 7 }]}>
            <Text style={[styles.workoutMetaText, { flexShrink: 1 }]}>{ex.name}</Text>
            <Text style={styles.best}>{savedBest(ex, units)}</Text>
          </View>) : <Text style={styles.workoutMetaText}>{totalSets} {pluralize(totalSets, 'set', 'sets')} · {workoutVolumeLabel(totalVolume, units)}</Text>}
        </View>
        <View style={{ marginTop: 5 }}><Icon name="chevron-right" /></View>
      </View>
    </Pressable>
  )
})

export default function HistoryScreen() {
  const { user } = useAuthRuntime()
  const active = useActiveRuntime()
  const router = useRouter()
  const uid = user?.uid ?? null
  const historyLoader = useCallback(() => uid ? readWorkoutHistory(uid) : Promise.resolve({ data: { workouts: [], truncated: false }, fromCache: false }), [uid])
  const metadataLoader = useCallback(() => uid ? readExerciseMetadata(uid) : Promise.resolve({ data: [], fromCache: false }), [uid])
  const [range, setRange] = useState<HistoryRange>('90')
  const [rangeAnchorMs, setRangeAnchorMs] = useState(() => Date.now())
  const refreshRange = useCallback(() => setRangeAnchorMs(Date.now()), [])
  const openWorkout = useCallback((workoutId: string) => router.push({ pathname: '/workout/[workoutId]', params: { workoutId } }), [router])
  const history = useSessionRead(`history:${uid ?? ''}`, historyLoader, Boolean(uid), { remember: true, refreshOnWrite: true, onReady: refreshRange })
  const metadata = useSessionRead(`history-exercises:${uid ?? ''}`, metadataLoader, Boolean(uid), { remember: true })
  const [search, setSearch] = useState('')
  const { width } = useWindowDimensions()
  const heroHeight = Math.min(190, Math.max(132, width * 0.3535))
  const [expanded, setExpanded] = useState(false)
  const input = useRef<TextInput>(null)
  const closeSearch = useCallback(() => {
    input.current?.blur()
    setSearch('')
    setExpanded(false)
    return true
  }, [])
  useFocusEffect(useCallback(() => {
    if (!expanded) return
    const listener = BackHandler.addEventListener('hardwareBackPress', closeSearch)
    return () => listener.remove()
  }, [expanded, closeSearch]))
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [category, setCategory] = useState<string | null>(null)
  const custom = metadata.state.status === 'ready' ? metadata.state.data : null

  const exerciseMap = useMemo(() => {
    const entries: Array<[string, { category?: string }]> = exerciseCatalog.map((exercise) => [`global:${exercise.id}`, exercise])
    if (custom) {
      entries.push(...custom.map((exercise) => [`user:${exercise.id}`, exercise] as [string, { category?: string }]))
    }
    return new Map(entries)
  }, [custom])
  const workouts = history.state.status === 'ready' ? history.state.data.workouts : noWorkouts
  const derived = useMemo(() => workouts.map((workout) => deriveWorkout(workout, exerciseMap)), [exerciseMap, workouts])
  const availableCategories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { categories } of derived) for (const value of categories) counts.set(value, (counts.get(value) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value]) => value)
  }, [derived])
  const filtered = useMemo(() => filterWorkouts(derived, {
    range, rangeAnchorMs, search, category,
  }), [category, derived, range, rangeAnchorMs, search])
  const sections = useMemo(() => groupWorkoutsByMonth(filtered).map(({ key, label, workouts }) =>
    ({ key, label, data: workouts })), [filtered])
  const totalVolume = useMemo(() => filtered.reduce((sum, item) => sum + item.totalVolume, 0), [filtered])
  const hasFilters = Boolean(search.trim() || category)
  const showRangeEmpty = workouts.length > 0 && filtered.length === 0 && !hasFilters
  const showFilterEmpty = filtered.length === 0 && hasFilters
  const retryCategories = metadata.state.status === 'error' || (metadata.state.status === 'ready' && metadata.state.fromCache)
  function retryHistory() {
    history.retry()
    if (retryCategories) metadata.retry()
  }

  if (!user) return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <StatusBar style="light" />
      <Text accessibilityLiveRegion="polite" style={styles.feedbackText}>Restoring sign-in…</Text>
    </SafeAreaView>
  )

  return (
    <HeaderScreen>
      <HistoryHeader expanded={expanded}>
        {history.state.status === 'ready' && !(history.state.fromCache && workouts.length === 0) && (
          <View style={styles.searchWrap}>
            {expanded ? <Pressable accessibilityRole="button" accessibilityLabel="Close search" style={styles.calendarLink} onPress={closeSearch}><Icon name="arrow-left" size={20} /></Pressable>
              : <Svg accessibilityElementsHidden height={18} width={18} style={styles.searchIcon} viewBox="0 0 24 24"><Circle cx={10.8} cy={10.8} r={6.3} fill="none" stroke={colors.secondary} strokeWidth={2} /><Path d="m16 16 4.3 4.3" fill="none" stroke={colors.secondary} strokeLinecap="round" strokeWidth={2} /></Svg>}
            <TextInput ref={input} onFocus={() => setExpanded(true)} accessibilityLabel="Search workout history" {...fieldColors} onChangeText={setSearch} placeholder="Workout or exercise" placeholderTextColor={colors.secondary} returnKeyType="search" style={[styles.searchInput, expanded && { fontSize: 18 }]} value={search} />
            {expanded && <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setSearch('')} style={styles.clearSearch}><Icon name="close" size={18} /></Pressable>}
            {!expanded && workouts.length > 0 && <Pressable accessibilityRole="button" accessibilityLabel="Calendar" onPress={() => setCalendarOpen(true)} style={styles.calendarLink}><Icon name="calendar" size={19} color={colors.secondary} /></Pressable>}
          </View>
        )}
      </HistoryHeader>
      <SectionList
        sections={sections}
        keyExtractor={row => row.workout.id}
        windowSize={5}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.content, { paddingBottom: sections.length ? 42 : 32 }]}
        ListHeaderComponent={<>
          <WorkoutDraftRecovery uid={user.uid} />
          {!expanded && <View style={[styles.header, { minHeight: heroHeight }]}>
            <Image source={historyArt} fadeDuration={0} resizeMode="stretch" style={[StyleSheet.absoluteFill, { width, height: heroHeight }]} />
            <View style={styles.shade} />
            <Text accessibilityRole="header" style={styles.title}>History</Text>
            {filtered.length > 0 && <Text style={styles.subtitle}>{filtered.length} {pluralize(filtered.length, 'session', 'sessions')} · {workoutVolumeLabel(totalVolume, active.state.units)}</Text>}
          </View>}

          {history.state.status === 'loading' && <View style={styles.loading}><ActivityIndicator color={colors.accent} /><Text style={styles.mutedText}>Loading history…</Text></View>}
          {history.state.status === 'error' && (
            <View accessibilityRole="alert" style={styles.errorNotice}>
              <Text style={styles.errorTitle}>Could not load history</Text>
              <Text style={styles.mutedText}>Could not load data. Try again.</Text>
              <Pressable accessibilityRole="button" onPress={retryHistory} style={styles.actionButton}><Text style={styles.actionText}>Try again</Text></Pressable>
            </View>
          )}
          {history.state.status === 'ready' && history.state.fromCache && workouts.length > 0 && (
            <View style={styles.cacheNoticeRow}>
              <Text accessibilityLiveRegion="polite" style={styles.cacheNotice}>Showing history saved on this device. Some workouts may be missing.</Text>
              <Pressable accessibilityRole="button" onPress={retryHistory} style={styles.retryTextButton}><Text style={styles.retryText}>Try again</Text></Pressable>
            </View>
          )}
          {history.state.status === 'ready' && history.state.fromCache && workouts.length === 0 && (
            <View accessibilityRole="alert" style={styles.errorNotice}>
              <Text style={styles.errorTitle}>History could not be confirmed</Text>
              <Text style={styles.mutedText}>This device has no saved history to check while offline.</Text>
              <Pressable accessibilityRole="button" onPress={retryHistory} style={styles.actionButton}><Text style={styles.actionText}>Try again</Text></Pressable>
            </View>
          )}
          {history.state.status === 'ready' && !history.state.fromCache && retryCategories && (
            <View accessibilityRole="alert" style={styles.metadataNotice}>
              <Text style={styles.mutedText}>Some exercise categories may be missing. Your workout history is still available.</Text>
              <Pressable accessibilityRole="button" onPress={metadata.retry} style={styles.retryTextButton}><Text style={styles.retryText}>Try again</Text></Pressable>
            </View>
          )}
          {history.state.status === 'ready' && history.state.data.truncated && (
            <Text style={styles.limitNotice}>History is limited to your 2,000 most recent workouts to keep this view responsive.</Text>
          )}

          {history.state.status === 'ready' && !(history.state.fromCache && workouts.length === 0) && (
            <>
              {workouts.length > 0 && <View accessibilityLabel="History filters" style={styles.filters}>
                <ResultPicker title="History range" value={range} options={historyPeriods} onChange={value => { setRange(value); refreshRange() }} />
                {availableCategories.length > 0 && <ResultPicker title="Exercise categories"
                  options={[{ key: '', label: 'All muscles' }, ...availableCategories.map(key => ({ key, label: EXERCISE_CATEGORY_LABELS[key] ?? key }))]}
                  value={category ?? ''} onChange={key => setCategory(key || null)} />}
              </View>}
              {expanded && filtered.length > 0 && <Text style={styles.searchCount}>{filtered.length} {pluralize(filtered.length, 'session', 'sessions')}{filtered.some(row => row.matches.length) && ' · Best set per exercise'}</Text>}

              {showRangeEmpty ? (
                <EmptyState title="No workouts in this date range" copy="Earlier sessions are still in your history." action="Show all" onPress={() => setRange('all')} />
              ) : showFilterEmpty ? (
                <EmptyState title="No results" copy="No workouts match your search and selected muscle groups." action="Clear filters" onPress={() => { setSearch(''); setCategory(null) }} />
              ) : filtered.length === 0 ? (
                <View style={styles.emptyState}><Text style={styles.emptyTitle}>Your history is empty</Text><Text style={styles.mutedText}>Your first completed workout will appear here.</Text></View>
              ) : null}
            </>
          )}
        </>}
        renderSectionHeader={({ section }) => (
          <View style={[styles.monthHeading, section !== sections[0] && styles.divider]}>
            <Text style={styles.monthTitle}>{section.label}</Text>
            <Text style={styles.monthCount}>{section.data.length} {pluralize(section.data.length, 'session', 'sessions')}</Text>
          </View>
        )}
        renderItem={({ item }) => <HistoryRow item={item} units={active.state.units} onOpen={openWorkout} />}
      />
    {calendarOpen && <CalendarSheet workouts={workouts} onClose={() => setCalendarOpen(false)}
      onOpenWorkout={(workoutId) => router.push({ pathname: '/workout/[workoutId]', params: { workoutId } })} />}
    <BottomNavigation />
  </HeaderScreen>
  )
}

function CalendarSheet({ workouts, onOpenWorkout, onClose }: { workouts: { id: string; startedAt: number }[]; onOpenWorkout: (workoutId: string) => void; onClose: () => void }) {
  const [offset, setOffset] = useState(0)
  const { label, leadingBlanks, days } = monthCalendar(offset, workouts)
  return <BottomSheet title="Calendar" onClose={onClose}>{(close) => <View>
    <View style={styles.calendarNav}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => setOffset(offset - 1)} style={styles.calendarNavButton}><Icon name="chevron-left" size={18} /></Pressable>
      <Text style={styles.label}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Next month" accessibilityState={{ disabled: offset === 0 }} disabled={offset === 0} onPress={() => setOffset(offset + 1)} style={[styles.calendarNavButton, offset === 0 && styles.calendarNavDisabled]}><Icon name="chevron-right" size={18} /></Pressable>
    </View>
    <View style={styles.calendarGrid}>
      {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => <View key={index} style={styles.calendarCell}><Text style={styles.calendarWeekday}>{day}</Text></View>)}
      {Array.from({ length: leadingBlanks }, (_, index) => <View key={index} style={styles.calendarCell} />)}
      {days.map(({ day, today, workoutId }) => <View key={day} style={styles.calendarCell}>
        <Pressable accessibilityRole="button" accessibilityLabel={workoutId ? `Open workout from ${label.split(' ')[0]} ${day}` : `${day}`} disabled={!workoutId}
          onPress={() => close(() => { if (workoutId) onOpenWorkout(workoutId) })} style={[styles.calendarDay, today && styles.calendarDayToday]}>
          <Text style={[styles.calendarDayText, workoutId !== null && styles.calendarDayTextActive]}>{day}</Text>
          {workoutId && <View style={styles.seam} />}
        </Pressable>
      </View>)}
    </View>
  </View>}</BottomSheet>
}

function EmptyState({ title, copy, action, onPress }: { title: string; copy: string; action: string; onPress: () => void }) {
  return <View style={styles.emptyState}>
    <Text style={styles.emptyTitle}>{title}</Text>
    <Text style={styles.mutedText}>{copy}</Text>
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.actionButton}><Text style={styles.actionText}>{action}</Text></Pressable>
  </View>
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.background, flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 20 },
  header: { paddingHorizontal: 20, marginHorizontal: -20, justifyContent: 'flex-end', paddingVertical: 20 },
  shade: { ...StyleSheet.absoluteFill, experimental_backgroundImage: `linear-gradient(180deg, ${colors.surface}, ${colors.surface}00 13%, ${colors.background}00 68%, ${colors.background})` },
  title: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 36, lineHeight: 42, letterSpacing: -1.98 },
  subtitle: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 15, lineHeight: 22, marginTop: 9 },
  filters: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 50, marginHorizontal: -20, paddingHorizontal: 20, borderBottomWidth: 1, borderColor: colors.lineStrong },
  calendarLink: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  calendarNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  calendarNavButton: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  calendarNavDisabled: { opacity: 0.35 },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' }, calendarCell: { alignItems: 'center', height: 46, justifyContent: 'center', width: '14.28%' },
  calendarWeekday: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  calendarDay: { alignItems: 'center', borderRadius: 9, height: 44, justifyContent: 'center', width: '100%' },
  calendarDayToday: { borderColor: colors.mutedSoft, borderWidth: 1 },
  calendarDayText: { color: colors.mutedSoft, fontFamily: 'InstrumentSans_400Regular', fontSize: 16 },
  calendarDayTextActive: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold' },
  seam: { backgroundColor: colors.seam, position: 'absolute', bottom: 4, height: 2, width: 18, transform: [{ skewX: '-32deg' }] },
  workoutDate: { alignItems: 'center', width: 36, paddingTop: 3 },
  workoutWeekday: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 13, lineHeight: 15 },
  workoutDay: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 19, lineHeight: 22 },
  searchWrap: { flex: 1, alignItems: 'center', flexDirection: 'row', minHeight: 44, paddingLeft: 6 },
  searchIcon: { marginHorizontal: 9 },
  searchInput: { color: colors.text, flex: 1, fontFamily: 'InstrumentSans_400Regular', fontSize: 16, minHeight: 44, paddingVertical: 0 },
  clearSearch: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  searchCount: { fontSize: 14, fontFamily: 'InstrumentSans_400Regular', color: colors.secondary, paddingTop: 14 },
  divider: { marginTop: 10, borderTopWidth: 1, borderColor: colors.line },
  monthHeading: { paddingTop: 14, alignItems: 'baseline', flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 7 },
  monthTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16, lineHeight: 24 },
  monthCount: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15 },
  workoutRow: { minHeight: 72 },
  workoutMain: { flexDirection: 'row', gap: 4, paddingVertical: 12 },
  workoutCopy: { flex: 1, minWidth: 0, paddingLeft: 9 },
  info: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'space-between' },
  workoutMetaText: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 21 },
  best: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 14 },
  duration: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 16, letterSpacing: -0.32 },
  label: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 19 },
  workoutTitle: { flexShrink: 1, color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 19, lineHeight: 28, letterSpacing: -0.65 },
  loading: { alignItems: 'center', flexDirection: 'row', gap: 10, paddingVertical: 20 },
  errorNotice: { backgroundColor: colors.surfaceRaised, gap: 7, marginBottom: 10, padding: 14 },
  errorTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 16 },
  mutedText: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 20 },
  cacheNoticeRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  cacheNotice: { color: colors.muted, flex: 1, fontFamily: 'InstrumentSans_500Medium', fontSize: 12 },
  metadataNotice: { borderBottomColor: colors.line, borderTopColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth, borderTopWidth: StyleSheet.hairlineWidth, gap: 4, marginBottom: 8, paddingVertical: 8 },
  retryTextButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  retryText: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 12 },
  limitNotice: { backgroundColor: colors.surface, borderRadius: 12, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 19, marginBottom: 8, padding: 12 },
  emptyState: { alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 40, textAlign: 'center' },
  emptyTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 16, textAlign: 'center' },
  actionButton: { alignItems: 'center', backgroundColor: 'rgba(244, 238, 232, 0.072)', borderRadius: 12, justifyContent: 'center', marginTop: 8, minHeight: 44, paddingHorizontal: 16 },
  actionText: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 12 },
  feedbackText: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', margin: 20 },
})
