import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { BackHandler, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import { useFocusEffect, useRouter, type Href } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import Svg, { Path } from 'react-native-svg'
import { exercises, type Exercise } from '../../data/exercises'
import { EXERCISE_CATEGORY_COLORS, EXERCISE_CATEGORY_LABELS, getEquipmentLabel, getMuscleLabel } from '../../src/lib/exerciseLabels'
import { pluralize } from '../../src/lib/pluralize'
import { formatCompactVolume, kgToDisplayWeight } from '../../src/shared/weightUnits'
import { estimatedOneRepMax } from '../../src/shared/workoutDisplay'
import { categories, equipmentOptions, exerciseTaxonomy, filterExercises, type ExerciseSession } from './exerciseCatalogue'
import { readExerciseMetadata, readProgressRecords } from './firebase'
import { readExerciseDetail } from './nativeExercises'
import { useActiveRuntime, useAuthRuntime } from './runtime'
import { readStateForKey, startRead, type ReadResult, type ReadState } from './scopedRead'
import type { ExerciseSource } from './session'
import BottomNavigation from './BottomNavigation'
import { AddToPlanSheet } from './AddToPlanSheet'
import { exerciseBack, type NavigationTab } from './navigation'
import { ExerciseTrendChart } from './ProgressCharts'
import { TrainSubNav } from './TrainSubNav'
import HistoryHeader from './HistoryHeader'
import ExerciseForm from './ExerciseForm'
import { colors, pageBackground, pageTitle, fieldColors } from './theme'
import { Icon as LineIcon } from './icons'

// `remember` keeps the last result for the next visit to the library list; the key holds the uid.
function useFocusedRead<T>(key: string, load: () => Promise<ReadResult<T>>, enabled = true, remember?: string) {
  const [stored, setStored] = useState<{ key: string; state: ReadState<T> } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useFocusEffect(useCallback(() => {
    if (enabled) return startRead(load, state => setStored({ key, state }), remember)
  }, [key, load, attempt, enabled, remember]))
  return { state: readStateForKey(key, stored, remember), retry: () => setAttempt(value => value + 1) }
}

function Frame({ children, section }: { children: ReactNode; section?: NavigationTab }) {
  return <SafeAreaView edges={['top']} style={styles.screen}>
    <StatusBar style="light" /><HistoryHeader />
    <View style={styles.body}>{children}</View>
    <BottomNavigation section={section} />
  </SafeAreaView>
}
function Icon({ kind }: { kind: 'search' | 'edit' | 'right' | 'filters' }) {
  return <Svg accessibilityElementsHidden width={16} height={16} viewBox="0 0 24 24"><Path d={kind === 'search' ? 'm21 21-4.34-4.34M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z' : kind === 'edit' ? 'M4 20h4l11-11-4-4L4 16v4Zm9-13 4 4' : kind === 'filters' ? 'M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6' : 'm9 18 6-6-6-6'} stroke={colors.muted} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
}

export function ExerciseLibraryScreen() {
  const { user } = useAuthRuntime()
  return user ? <Library key={user.uid} uid={user.uid} /> : <SafeAreaView style={styles.screen}><Text style={styles.copy}>Restoring sign-in…</Text></SafeAreaView>
}
type LibraryItem = { kind: 'section'; title: string; count: number | string; key: string } | { kind: 'status'; key: string } | { kind: 'exercise'; exercise: Exercise; source: ExerciseSource; key: string }
function Library({ uid }: { uid: string }) {
  const router = useRouter()
  const load = useCallback(() => readExerciseMetadata(uid), [uid])
  const catalog = useFocusedRead(uid, load, true, `library:${uid}`)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [equipment, setEquipment] = useState('all')
  const [expanded, setExpanded] = useState(false)
  const [form, setForm] = useState<{ exercise: Exercise | null } | null>(null)
  const custom = catalog.state.status === 'ready' ? catalog.state.data as Exercise[] : []
  const loadRecords = useCallback(() => readProgressRecords(uid), [uid])
  const recordsRead = useFocusedRead(`${uid}:records`, loadRecords, true, `library-records:${uid}`)
  const units = useActiveRuntime().state.units
  const bestSets = useMemo(() => new Map(recordsRead.state.status === 'ready'
    ? recordsRead.state.data.records.map((record) => [`${record.exerciseSource}:${record.exerciseId}`, record.maxWeight]) : []), [recordsRead.state])
  const own = filterExercises(custom, search, category, equipment)
  const global = filterExercises(exercises, search, category, equipment)
  const activeFilters = search.trim() || category !== 'all' || equipment !== 'all'
  const clear = () => { setSearch(''); setCategory('all'); setEquipment('all') }
  const filterCount = Number(category !== 'all') + Number(equipment !== 'all')
  const noCustom = catalog.state.status === 'ready' && !catalog.state.fromCache && custom.length === 0
  const items: LibraryItem[] = [
    ...(noCustom ? [] : [
      { kind: 'section' as const, key: 'custom-head', title: 'My exercises', count: catalog.state.status === 'ready' && !catalog.state.fromCache ? own.length : '—' },
      { kind: 'status' as const, key: 'custom-status' },
    ]),
    ...own.map(exercise => ({ kind: 'exercise' as const, key: `user:${exercise.id}`, exercise, source: 'user' as const })),
    { kind: 'section', key: 'shared-head', title: 'Shared library', count: global.length },
    ...global.map(exercise => ({ kind: 'exercise' as const, key: `global:${exercise.id}`, exercise, source: 'global' as const })),
  ]
  return <Frame>
    <FlatList data={items} keyExtractor={item => item.key} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: 96 }]}
      ListHeaderComponent={<View style={styles.libraryHeader}><View><TrainSubNav current="Exercises" /><Text accessibilityRole="header" style={styles.title}>Exercises</Text></View><View style={styles.commands}>
        <View style={styles.search}><View style={styles.searchRow}><Icon kind="search" /><TextInput accessibilityLabel="Search exercises" {...fieldColors} placeholder="Search exercises..." placeholderTextColor={colors.mutedSoft} value={search} onChangeText={setSearch} style={styles.searchInput} /></View>{activeFilters && <Pressable accessibilityRole="button" accessibilityLabel="Clear filters" hitSlop={6} onPress={clear} style={styles.clear}><Text style={styles.action}>Clear</Text></Pressable>}</View>
        <View style={styles.commandRow}><Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={styles.filterToggle}><Icon kind="filters" /><Text style={styles.commandText}>Filters</Text>{filterCount > 0 && <Text style={styles.filterCount}>{filterCount}</Text>}<View style={styles.chevron}><LineIcon name={expanded ? 'chevron-up' : 'chevron-down'} /></View></Pressable><Pressable accessibilityRole="button" accessibilityState={{ disabled: catalog.state.status !== 'ready' || catalog.state.fromCache }} disabled={catalog.state.status !== 'ready' || catalog.state.fromCache} onPress={() => setForm({ exercise: null })} style={[styles.add, catalog.state.status !== 'ready' && { opacity: 0.5 }]}><LineIcon name="plus" size={14} color={colors.textStrong} /><Text style={styles.commandText}>Add custom</Text></Pressable></View>
        {expanded && <View style={styles.filterBoard}><Filter label="Exercise category" options={['all', ...categories]} value={category} getLabel={value => value === 'all' ? 'All' : EXERCISE_CATEGORY_LABELS[value]!} onChange={setCategory} /><Filter label="Equipment" options={['all', ...equipmentOptions]} value={equipment} getLabel={value => value === 'all' ? 'All' : getEquipmentLabel(value)} onChange={setEquipment} /></View>}
      </View></View>}
      ListFooterComponent={global.length === 0 && own.length === 0 && catalog.state.status === 'ready' && !catalog.state.fromCache ? <View style={styles.empty}><Text style={styles.emptyTitle}>No results</Text><Text style={styles.copy}>Change filters or enter another name.</Text></View> : null}
      renderItem={({ item }) => item.kind === 'section' ? <View style={[styles.section, item.key === 'shared-head' && !noCustom && styles.shared]}><Text accessibilityRole="header" style={styles.sectionTitle}>{item.title}</Text><Text style={styles.count}>{item.count}</Text></View>
        : item.kind === 'status' ? catalog.state.status === 'loading' ? <View style={styles.empty}><Text style={styles.copy}>Loading...</Text></View>
          : catalog.state.status === 'error' ? <Feedback title="Could not load your exercises" copy="The shared library is still available. Check your connection and try again." retry={catalog.retry} />
            : catalog.state.fromCache ? <Feedback copy="Showing exercises saved on this device. Reconnect to confirm your library." retry={catalog.retry} />
              : own.length === 0 && custom.length > 0 ? <View style={styles.empty}><Text style={styles.copy}>None of your exercises match these filters.</Text></View> : null
        : <View style={styles.row}><Pressable accessibilityRole="button" accessibilityLabel={`Open exercise ${item.exercise.name}`} onPress={() => router.push(`/exercises/${item.source}/${item.exercise.id}`)} style={styles.rowMain}><Text numberOfLines={1} style={styles.rowName}>{item.exercise.name}</Text><Text numberOfLines={1} style={styles.rowMeta}>{exerciseTaxonomy(item.exercise)}</Text></Pressable>{bestSets.get(`${item.source}:${item.exercise.id}`) ? <Text style={styles.rowBest}>{kgToDisplayWeight(bestSets.get(`${item.source}:${item.exercise.id}`)!, units)} {units}</Text> : null}{item.source === 'user' ? <Pressable accessibilityRole="button" accessibilityLabel={`Edit exercise ${item.exercise.name}`} onPress={() => setForm({ exercise: item.exercise })} style={styles.rowAction}><Icon kind="edit" /></Pressable> : <View style={styles.rowAction}><Icon kind="right" /></View>}</View>}
    />
    {form && <ExerciseForm uid={uid} exercise={form.exercise} onClose={() => setForm(null)} onSaved={() => { setForm(null); catalog.retry() }} />}
  </Frame>
}
function Filter({ label, options, value, getLabel, onChange }: { label: string; options: string[]; value: string; getLabel: (value: string) => string; onChange: (value: string) => void }) {
  return <View style={styles.filterGroup}><Text style={styles.filterLabel}>{label}</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.filterChips}>{options.map(option => <Pressable key={option} accessibilityRole="button" accessibilityLabel={`${label}: ${getLabel(option)}`} accessibilityState={{ selected: value === option }} onPress={() => onChange(option)} style={[styles.filterChip, value === option && styles.filterActive]}><Text style={[styles.filterChipText, value === option && styles.filterChipTextActive]}>{getLabel(option)}</Text></Pressable>)}</ScrollView></View>
}
function Feedback({ title, copy, retry }: { title?: string; copy: string; retry: () => void }) {
  return <View accessibilityRole="alert" style={styles.empty}>{title && <Text style={styles.emptyTitle}>{title}</Text>}<Text style={styles.copy}>{copy}</Text><Pressable accessibilityRole="button" onPress={retry} style={[styles.retry, styles.feedbackRetry]}><Text style={[styles.commandText, { fontSize: 13.12 }]}>Try again</Text></Pressable></View>
}

export function ExerciseDetailScreen({ source, id, from }: { source: string; id: string; from?: string }) {
  const { user } = useAuthRuntime()
  return user ? <Detail key={`${user.uid}:${source}:${id}`} uid={user.uid} source={source} id={id} from={from} /> : <SafeAreaView style={styles.screen}><Text style={styles.copy}>Restoring sign-in…</Text></SafeAreaView>
}
function Detail({ uid, source, id, from }: { uid: string; source: string; id: string; from?: string }) {
  const router = useRouter()
  const back = () => { const step = exerciseBack(router.canGoBack()); if (step.kind === 'back') router.back(); else router.replace(step.href as Href) }
  // No anchor sits under a cold link, so system Back would leave the app; it takes the same way as the Back button.
  const latestBack = useRef(back)
  latestBack.current = back
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { latestBack.current(); return true })
    return () => subscription.remove()
  }, []))
  return <Frame section={from === 'progress' ? 'Progress' : undefined}><ExerciseDetail uid={uid} source={source} id={id} onBack={back} /></Frame>
}

// The plan editor's picker shows it inside its sheet (`embedded`): no Back of its own, no edit and no Add to plan.
export function ExerciseDetail({ uid, source, id, onBack, embedded = false }: { uid: string; source: string; id: string; onBack: () => void; embedded?: boolean }) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  const [form, setForm] = useState(false)
  const [adding, setAdding] = useState(false)
  const valid = (source === 'global' || source === 'user') && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(id)
  const global = source === 'global' ? exercises.find(exercise => exercise.id === id) : null
  const loadMetadata = useCallback(() => readExerciseMetadata(uid), [uid])
  const metadata = useFocusedRead(uid, loadMetadata, valid && source === 'user')
  const loadHistory = useCallback(() => readExerciseDetail(uid, id, source as ExerciseSource), [uid, id, source])
  const history = useFocusedRead(`${uid}:${source}:${id}`, loadHistory, valid && (source === 'user' || !!global))
  const exercise = source === 'global' ? global : metadata.state.status === 'ready' ? metadata.state.data.find(exercise => exercise.id === id) : null
  const own = source === 'user' && metadata.state.status === 'ready' && !metadata.state.fromCache ? exercise : null
  const data = history.state.status === 'ready' ? history.state.data : null
  const sessions = data?.sessions ?? []
  const recent = sessions.slice(0, 10)
  const record = data?.record
  const missing = source === 'global' ? !global : metadata.state.status === 'ready' && !metadata.state.fromCache && !exercise
  const absent = !valid || (missing && !record && sessions.length === 0 && (source === 'global' || history.state.status === 'ready'))
  const loading = valid && !absent && (history.state.status === 'loading' || (source === 'user' && metadata.state.status === 'loading'))
  const accent = EXERCISE_CATEGORY_COLORS[exercise?.category ?? ''] ?? colors.accent
  const units = data?.units ?? 'kg'
  const taxonomy = [exercise?.category ? EXERCISE_CATEGORY_LABELS[exercise.category] : null, exercise?.equipment ? getEquipmentLabel(exercise.equipment) : null, source === 'user' ? 'Custom' : null].filter(Boolean)
  const muscles = [...new Set((exercise?.muscles ?? []).map(getMuscleLabel).filter(label => label !== EXERCISE_CATEGORY_LABELS[exercise?.category ?? '']))]
  const allTime = Math.max(record?.totalSessions ?? 0, sessions.length)
  const historyLine = [
    `${allTime} ${pluralize(allTime, 'session', 'sessions')} total`,
    recent.length > 0 && allTime > recent.length ? `${recent.length} most recent below` : null,
    record && record.maxWeight <= 0 ? `best ${record.maxReps} reps` : null,
    record && record.maxWeight > 0 ? `best ${kgToDisplayWeight(record.maxWeight, units)} ${units} × ${record.maxReps}` : null,
    record && record.maxWeight > 0 ? `est. max ${kgToDisplayWeight(estimatedOneRepMax(record.maxWeight, record.maxReps), units)} ${units}` : null,
  ].filter(Boolean).join(' · ')
  return <ScrollView contentContainerStyle={[styles.detailContent, embedded && styles.embedded]}>
    {absent ? <View style={styles.notFound}><Text style={styles.copy}>Exercise library</Text><Text accessibilityRole="header" style={styles.notFoundTitle}>Exercise not found</Text><Text style={styles.copy}>This link is outdated or the exercise has been deleted.</Text><Pressable accessibilityRole="button" onPress={() => embedded ? onBack() : router.dismissTo('/exercises')} style={styles.retry}><Text style={styles.commandText}>Back to library</Text></Pressable></View>
      : loading ? <View style={styles.empty}><Text style={styles.copy}>Loading exercise...</Text></View>
        : history.state.status === 'error' ? <Feedback title="Could not load exercise" copy="History data did not load. Check your connection and try again." retry={history.retry} />
          : <><View style={styles.hero}>
            {!embedded && <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={styles.back}><LineIcon name="chevron-left" size={16} /><Text style={styles.backText}>Back</Text></Pressable>}
            {source === 'user' && (metadata.state.status === 'error' || (metadata.state.status === 'ready' && metadata.state.fromCache)) && <Feedback copy="Could not load this exercise name and category. History and records are still available." retry={metadata.retry} />}
            <View style={[styles.titleRow, !embedded && styles.detailTitleAfterBack]}><Text accessibilityRole="header" textBreakStrategy="simple" style={[styles.detailTitle, styles.titleText]}>{exercise?.name || record?.exerciseName || sessions[0]?.exerciseName || id}</Text>
              {!embedded && own && <Pressable accessibilityRole="button" accessibilityLabel="Edit exercise" onPress={() => setForm(true)} style={styles.rowAction}><Icon kind="edit" /></Pressable>}</View>
            {(taxonomy.length > 0 || muscles.length > 0) && <View style={styles.classification}>{taxonomy.length > 0 && <Text style={styles.taxonomy}>{taxonomy.join(' · ')}</Text>}{muscles.length > 0 && <Text accessibilityLabel={`Also works ${muscles.join(', ')}`} style={styles.muscles}>{muscles.map((label, index) => index === 0 ? label : label.toLowerCase()).join(', ')}</Text>}</View>}
            <Text style={styles.subtitle}>{allTime > 0 || record ? historyLine : 'No history yet. Add this exercise to a session to start tracking progress.'}</Text>
            {!embedded && exercise && <Pressable accessibilityRole="button" onPress={() => setAdding(true)} style={({ pressed }) => [styles.addToPlan, pressed && { opacity: 0.6 }]}><LineIcon name="plus" size={16} color={colors.textStrong} /><Text style={styles.addToPlanText}>Add to plan</Text></Pressable>}
          </View>
          {sessions.length > 0 && <ExerciseTrendChart sessions={sessions} units={units} width={width - (embedded ? 40 : 32)} />}
          {recent.length > 0 && <View style={styles.panel}><Text accessibilityRole="header" style={styles.panelTitle}>Recent workouts</Text>{recent.map(session => <SessionRow key={session.id} session={session} units={units} accent={accent} />)}</View>}
        </>}
    {adding && exercise && <AddToPlanSheet uid={uid} exercise={{ exerciseId: exercise.id, name: exercise.name, source: source as ExerciseSource }} onClose={() => setAdding(false)} />}
    {form && own && <ExerciseForm uid={uid} exercise={own as Exercise} onClose={() => setForm(false)} onSaved={(_, deleted) => { setForm(false); if (deleted) onBack(); else metadata.retry() }} />}
  </ScrollView>
}
const date = (timestamp: number) => new Date(timestamp).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })
function SessionRow({ session, units, accent }: { session: ExerciseSession; units: 'kg' | 'lbs'; accent: string }) {
  const [open, setOpen] = useState(false)
  return <View style={styles.session}><Pressable accessibilityRole="button" accessibilityLabel={`${date(session.startedAt)}, Details`} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={styles.sessionSummary}><View style={styles.sessionHead}><View style={styles.sessionCopy}><Text style={styles.sessionDate}>{date(session.startedAt)}</Text>{session.label && <Text style={styles.sessionLabel}>{session.label}</Text>}</View><View style={styles.sessionVolume}><Text style={styles.sessionDate}>{session.totalVolume > 0 ? formatCompactVolume(session.totalVolume, units) : `${session.totalReps} reps`}</Text><View style={styles.detailsRow}><Text style={styles.details}>Details</Text><LineIcon name={open ? 'chevron-up' : 'chevron-down'} size={13} /></View></View></View><Text style={styles.metrics}>{session.totalSets} {pluralize(session.totalSets, 'set', 'sets')} · {session.totalReps} reps{session.bestSetWeight > 0 && <> · top <Text style={{ color: accent }}>{kgToDisplayWeight(session.bestSetWeight, units)} {units}</Text></>}</Text></Pressable>{open && session.sets.length > 0 && <View style={styles.sets}><Text style={styles.volumeLabel}>Sets</Text><Text style={styles.setValues}>{session.sets.map(set => set.weight > 0 ? `${kgToDisplayWeight(set.weight, units)} ${units} × ${set.reps}` : `${set.reps} reps`).join(' · ')}</Text></View>}</View>
}

const styles = StyleSheet.create({
  detailsRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  feedbackRetry: { alignSelf: 'stretch', alignItems: 'center', borderWidth: 1, borderColor: colors.line, backgroundColor: 'rgba(255,255,255,0.035)' },
  screen: { flex: 1, backgroundColor: colors.background }, body: { flex: 1, experimental_backgroundImage: pageBackground }, content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 96 }, libraryHeader: { paddingBottom: 12, gap: 12 }, title: pageTitle, commands: { gap: 8.8 }, search: { gap: 10, backgroundColor: 'rgba(255,255,255,0.035)', borderRadius: 12, paddingHorizontal: 12, minHeight: 44, justifyContent: 'center' }, searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10.4 }, searchInput: { flex: 1, minWidth: 0, padding: 0, minHeight: 44, color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 }, clear: { minHeight: 33.1, minWidth: 70.6, alignSelf: 'flex-start', marginLeft: 31.2, alignItems: 'center', justifyContent: 'center' }, action: { fontFamily: 'InstrumentSans_600SemiBold', color: colors.muted, fontSize: 11.84 }, commandRow: { flexDirection: 'row', gap: 8.8 }, filterToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }, commandText: { fontFamily: 'InstrumentSans_500Medium', color: colors.muted, fontSize: 14 }, chevron: { marginLeft: 'auto' }, filterCount: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 12 }, add: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: 'center' }, filterBoard: { gap: 12 }, filterGroup: { gap: 7.2 }, filterLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 }, filterChips: { flexDirection: 'row', gap: 6.72, paddingBottom: 2.4 }, filterChip: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.035)' }, filterActive: { backgroundColor: colors.choiceSelected }, filterChipTextActive: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold' }, filterChipText: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 13 },
  section: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingBottom: 4 }, shared: { marginTop: 12 }, sectionTitle: { fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14, lineHeight: 20, color: colors.text }, count: { fontFamily: 'InstrumentSans_400Regular', fontSize: 13, color: colors.muted }, row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56 }, rowBest: { color: colors.muted, flexShrink: 0, fontFamily: 'InstrumentSans_400Regular', fontSize: 13.5, fontVariant: ['tabular-nums'], marginLeft: 8 }, rowMain: { flex: 1, gap: 2, minHeight: 56, justifyContent: 'center' }, rowName: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 16, lineHeight: 21 }, rowMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 18 }, rowAction: { width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' }, empty: { padding: 17.6, gap: 8.8 }, copy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13.76, lineHeight: 20.64 }, emptyTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 15.2 }, retry: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, backgroundColor: colors.surface, marginTop: 4 },
  detailContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 40 }, embedded: { paddingHorizontal: 0, paddingTop: 0 }, titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 }, titleText: { flexShrink: 1 },
  addToPlan: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 13, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(244, 238, 232, 0.12)', backgroundColor: 'rgba(255,255,255,0.035)' }, addToPlanText: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14 },
  hero: { paddingBottom: 12, gap: 12 }, classification: { gap: 2 }, taxonomy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20 }, muscles: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20 }, detailTitle: pageTitle, detailTitleAfterBack: { marginTop: -8 }, back: { minHeight: 44, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2, marginLeft: -4, paddingHorizontal: 4 }, backText: { color: colors.muted, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 13 }, subtitle: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 21, marginTop: 4, fontVariant: ['tabular-nums'] }, panel: { paddingVertical: 16, borderTopWidth: 1, borderTopColor: colors.lineStrong }, panelTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16, lineHeight: 21, marginBottom: 12 }, volumeLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12 }, 
  session: { }, sessionSummary: { paddingVertical: 16, gap: 8.8 }, sessionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 }, sessionCopy: { flex: 1, minWidth: 0 }, sessionDate: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14, lineHeight: 20 }, sessionLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, marginTop: 2 }, sessionVolume: { flexDirection: 'row', alignItems: 'center', gap: 8.8 }, details: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 }, metrics: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 18 }, sets: { borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.035)', padding: 12, gap: 8, marginBottom: 16 }, setValues: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 18 }, notFound: { padding: 24, gap: 12, alignItems: 'center' }, notFoundTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 20 },
})
