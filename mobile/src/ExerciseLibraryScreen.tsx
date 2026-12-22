import { planAvailability, libraryRows, libraryTabs, type LibraryTab } from '../../src/shared/library'
import { usePlanTarget } from './usePlanTarget'
import { Action, c } from './CoachUi'
import { BottomSheet } from './BottomSheet'
import plates from '../../src/assets/plans/plates.webp'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { BackHandler, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import { useFocusEffect, useRouter, type Href } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeaderScreen } from './HeaderScreen'
import Svg, { Path } from 'react-native-svg'
import { exercises, type Exercise } from '../../data/exercises'
import { EXERCISE_CATEGORY_COLORS, EXERCISE_CATEGORY_LABELS, getEquipmentLabel, getMuscleLabel } from '../../src/lib/exerciseLabels'
import { pluralize } from '../../src/lib/pluralize'
import { formatCompactVolume, kgToDisplayWeight } from '../../src/shared/weightUnits'
import { estimatedOneRepMax } from '../../src/shared/workoutDisplay'
import { categories, equipmentOptions, type ExerciseSession } from './exerciseCatalogue'
import { readExerciseMetadata, readTemplates } from './firebase'
import { readExerciseDetail } from './nativeExercises'
import { useAuthRuntime } from './runtime'
import { readStateForKey, startRead, type ReadResult, type ReadState } from './scopedRead'
import type { ExerciseSource } from './session'
import BottomNavigation from './BottomNavigation'
import { AddToPlanSheet } from './AddToPlanSheet'
import { exerciseBack, type NavigationTab } from './navigation'
import { ExerciseTrendChart } from './ProgressCharts'
import HistoryHeader from './HistoryHeader'
import ExerciseForm from './ExerciseForm'
import { colors, pageTitle, fieldColors } from './theme'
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

function Frame({ children, section, library }: { children: ReactNode; section?: NavigationTab; library?: boolean }) {
  return <HeaderScreen>
    <HistoryHeader section={library ? 'Exercises' : undefined} />
    <View style={styles.body}>{children}</View>
    <BottomNavigation section={section} />
  </HeaderScreen>
}
function Icon({ kind }: { kind: 'search' | 'edit' | 'right' | 'filters' }) {
  return <Svg accessibilityElementsHidden width={16} height={16} viewBox="0 0 24 24"><Path d={kind === 'search' ? 'm21 21-4.34-4.34M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z' : kind === 'edit' ? 'M4 20h4l11-11-4-4L4 16v4Zm9-13 4 4' : kind === 'filters' ? 'M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6' : 'm9 18 6-6-6-6'} stroke={colors.muted} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
}

export function ExerciseLibraryScreen() {
  const { user } = useAuthRuntime()
  return user ? <Library key={user.uid} uid={user.uid} /> : <SafeAreaView style={styles.screen}><Text style={styles.copy}>Restoring sign-in…</Text></SafeAreaView>
}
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
  const { width,height } = useWindowDimensions()
  const [tab, select] = useState<LibraryTab>('All')
  const plans = useFocusedRead(uid, useCallback(() => readTemplates(uid), [uid]), true, 'libplans:' + uid)
  const templates = plans.state.status === 'ready' ? plans.state.data : []
  const active = usePlanTarget(uid, templates)
  const plan = templates.find(p => p.id === active.target?.templateId)
  const { recent, list, count } = libraryRows(exercises,custom,plan,active.history ?? [],tab,category,equipment,search)
  const waiting = tab === 'Active plan' && (plans.state.status === 'loading' || active.loading)
  const availability = planAvailability(!!plan, active.cached || (plans.state.status === 'ready' && plans.state.fromCache), active.failed || plans.state.status === 'error')
  const missing = tab === 'Active plan' && availability === 'error'
  const retryPlan = () => { plans.retry(); active.retry() }
  const hero = Math.min(151,Math.max(112,height*.176))
  const clear = () => { setCategory('all'); setEquipment('all') }
  function renderRow({ key, source, ...item }: typeof list[number]) {
    return <View style={[c.row,c.line]} key={key}>
      <Pressable accessibilityRole="button" accessibilityLabel={'Open exercise ' + item.name}
        onPress={() => router.push(`/exercises/${source}/${item.id}`)} style={[c.row,c.grow,lib.row]}>
        <View style={c.grow}><Text style={lib.name}>{item.name}</Text>
          <Text style={c.note}>{EXERCISE_CATEGORY_LABELS[item.category]} · {getEquipmentLabel(item.equipment)}</Text></View>
        <Icon kind="right"/>
      </Pressable>
      {source === 'user' && <Action label={'Edit exercise ' + item.name} onPress={() => setForm({ exercise: item })}><Icon kind="edit"/></Action>}
    </View>
  }
  return <Frame library>
    <FlatList keyboardShouldPersistTaps="handled" contentContainerStyle={lib.content}
      data={waiting || missing ? [] : list} keyExtractor={item => item.key} renderItem={({item}) => renderRow(item)}
      ListHeaderComponent={<View>
      <View style={[lib.hero,{ height:hero }]}>
        <Image accessible={false} source={plates} resizeMode="stretch" style={{ position:'absolute', left:0, top:0,width,height:hero }}/>
        <Text accessibilityRole="header" style={lib.title}>Library</Text>
        <Action disabled={catalog.state.status !== 'ready' || catalog.state.fromCache} onPress={() => setForm({ exercise:null })}>
          <LineIcon name="plus" size={18}/><Text style={c.label}>New exercise</Text>
        </Action>
      </View>
      <View style={[c.row,lib.search]}>
        <Icon kind="search"/><TextInput accessibilityLabel="Search exercises" {...fieldColors} placeholderTextColor={colors.muted} placeholder="Search exercises" value={search}
          autoCorrect={false} onChangeText={setSearch} style={[c.body,c.grow]}/>
        <Action label="Filters" onPress={() => setExpanded(true)}><Icon kind="filters"/>
          {(category !== 'all' || equipment !== 'all') && <Text style={c.note}>{Number(category !== 'all') + Number(equipment !== 'all')}</Text>}
        </Action>
      </View>
      <View style={[c.row,lib.tabs]}>{libraryTabs.map(t => <Pressable key={t} accessibilityRole="tab" accessibilityState={{ selected: tab === t }}
        style={[c.grow,lib.tab,t === tab && lib.active]} onPress={() => select(t)}>
        <Text style={tab === t ? c.label : c.note}>{t}{t === 'All' ? ' ' + (catalog.state.status === 'ready' && !catalog.state.fromCache ? count : '—') : ''}</Text>
      </Pressable>)}</View>
      {catalog.state.status === 'error' && <Feedback title="Could not load your exercises" copy="The shared library is still available." retry={catalog.retry}/>}
      {catalog.state.status === 'ready' && catalog.state.fromCache && <Feedback copy="Showing exercises saved on this device." retry={catalog.retry}/>}
      {recent.length > 0 && <View><Text accessibilityRole="header" style={lib.heading}>Recently used</Text>{recent.map(renderRow)}</View>}
      <Text accessibilityRole="header" style={lib.heading}>{tab === 'All' ? 'All exercises' : tab === 'Custom' ? 'Custom exercises' : plan?.name ?? 'Active plan'}</Text>
      {tab === 'Active plan' && availability === 'cached' && <Feedback copy="Showing the plan saved on this device." retry={retryPlan}/>}
      </View>}
      ListEmptyComponent={waiting ? <Text style={c.note}>Loading…</Text> : missing ? <Feedback copy="Could not load the active plan" retry={retryPlan}/>
        : catalog.state.status === 'ready' && !catalog.state.fromCache ?
          <Text style={c.note}>{tab === 'Active plan' && !plan ? 'No active plan' : tab === 'Custom' && !custom.length ? 'No custom exercises' : 'No results'}</Text> : null}/>
    {expanded && <BottomSheet title="Filters" onClose={() => setExpanded(false)}>{dismiss => <>
      <ScrollView style={{ maxHeight: height*.48 }}>
        <Filter label="Muscle group" options={['all', ...categories]} value={category} getLabel={value => value === 'all' ? 'All' : EXERCISE_CATEGORY_LABELS[value]!} onChange={setCategory}/>
        <Filter label="Equipment" options={['all', ...equipmentOptions]} value={equipment} getLabel={value => value === 'all' ? 'All' : getEquipmentLabel(value)} onChange={setEquipment}/>
      </ScrollView>
      <View style={[c.row, { marginTop:16 }]}><Action primary onPress={() => dismiss()}>{'Show ' + list.length + (list.length === 1 ? ' exercise' : ' exercises')}</Action></View>
      <Action onPress={clear}>Reset filters</Action>
    </>}</BottomSheet>}
    {form && <ExerciseForm uid={uid} exercise={form.exercise} onClose={() => setForm(null)} onSaved={created => {
      if (created) { clear(); setSearch(''); select('Custom') }
      setForm(null); catalog.retry()
    }}/>}
  </Frame>
}

const lib = StyleSheet.create({
  content: { paddingHorizontal:20, paddingBottom:96 },
  hero: { marginHorizontal:-20,paddingHorizontal:20,alignItems:'flex-start',justifyContent:'center',marginBottom:6 },
  title: { ...c.title, fontSize:39, lineHeight:45, letterSpacing:-2 },
  search: { backgroundColor:colors.surfaceRaised, minHeight:48, borderRadius:13, paddingLeft:14,paddingRight:6 },
  tabs: { backgroundColor:colors.background,padding:3,borderRadius:12,marginTop:12,gap:0 },
  tab: { minHeight:39,alignItems:'center',justifyContent:'center',borderRadius:10 },
  active: { backgroundColor:colors.surfaceRaised },
  heading: { ...c.label, fontSize:19, fontFamily:'InstrumentSans_600SemiBold', letterSpacing:-.55,marginTop:26,marginBottom:4 },
  row: { minHeight:69,paddingVertical:9 },
  name: { ...c.label,fontSize:17,fontFamily:'InstrumentSans_600SemiBold',letterSpacing:-.4,marginBottom:2 },
  wrap: { flexDirection:'row',flexWrap:'wrap',gap:6,marginVertical:10 },
  chip: { backgroundColor:colors.background,paddingHorizontal:12,borderRadius:10,justifyContent:'center',minHeight:42 },
})
function Filter({ label, options, value, getLabel, onChange }: { label: string; options: string[]; value: string; getLabel: (value: string) => string; onChange: (value: string) => void }) {
  return <View><Text style={c.note}>{label}</Text><View style={lib.wrap}>
    {options.map(option => <Pressable key={option} accessibilityRole="button" accessibilityState={{ selected:value === option }}
      style={[lib.chip,value === option && { backgroundColor:colors.primaryEnd }]} onPress={() => onChange(option)}>
      <Text style={[c.label,value === option && c.onPrimary]}>{getLabel(option)}</Text>
    </Pressable>)}
  </View></View>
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
  screen: { flex: 1, backgroundColor: colors.background }, body: { flex: 1 }, content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 96 }, libraryHeader: { paddingBottom: 12, gap: 12 }, title: pageTitle, commands: { gap: 8.8 }, search: { gap: 10, backgroundColor: 'rgba(255,255,255,0.035)', borderRadius: 12, paddingHorizontal: 12, minHeight: 44, justifyContent: 'center' }, searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10.4 }, searchInput: { flex: 1, minWidth: 0, padding: 0, minHeight: 44, color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 }, clear: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }, commandRow: { flexDirection: 'row', gap: 8.8 }, filterToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }, commandText: { fontFamily: 'InstrumentSans_500Medium', color: colors.muted, fontSize: 14 }, chevron: { marginLeft: 'auto' }, filterCount: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 12 }, add: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: 'center' }, filterBoard: { gap: 12 }, filterGroup: { gap: 7.2 }, filterLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 }, filterChips: { flexDirection: 'row', gap: 6.72, paddingBottom: 2.4 }, filterChip: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.035)' }, filterActive: { backgroundColor: colors.choiceSelected }, filterChipTextActive: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold' }, filterChipText: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 13 },
  section: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingBottom: 4 }, shared: { marginTop: 12 }, sectionTitle: { fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14, lineHeight: 20, color: colors.text }, count: { fontFamily: 'InstrumentSans_400Regular', fontSize: 13, color: colors.muted }, row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56 }, rowBest: { color: colors.muted, flexShrink: 0, fontFamily: 'InstrumentSans_400Regular', fontSize: 13.5, fontVariant: ['tabular-nums'], marginLeft: 8 }, rowMain: { flex: 1, gap: 2, minHeight: 56, justifyContent: 'center' }, rowName: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 16, lineHeight: 21 }, rowMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 18 }, rowAction: { width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' }, empty: { padding: 17.6, gap: 8.8 }, copy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13.76, lineHeight: 20.64 }, emptyTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 15.2 }, retry: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, backgroundColor: colors.surface, marginTop: 4 },
  detailContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 40 }, embedded: { paddingHorizontal: 0, paddingTop: 0 }, titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 }, titleText: { flexShrink: 1 },
  addToPlan: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 13, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(244, 238, 232, 0.12)', backgroundColor: 'rgba(255,255,255,0.035)' }, addToPlanText: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14 },
  hero: { paddingBottom: 12, gap: 12 }, classification: { gap: 2 }, taxonomy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20 }, muscles: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20 }, detailTitle: pageTitle, detailTitleAfterBack: { marginTop: -8 }, back: { minHeight: 44, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2, marginLeft: -4, paddingHorizontal: 4 }, backText: { color: colors.muted, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 13 }, subtitle: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 21, marginTop: 4, fontVariant: ['tabular-nums'] }, panel: { paddingVertical: 16, borderTopWidth: 1, borderTopColor: colors.lineStrong }, panelTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16, lineHeight: 21, marginBottom: 12 }, volumeLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12 }, 
  session: { }, sessionSummary: { paddingVertical: 16, gap: 8.8 }, sessionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 }, sessionCopy: { flex: 1, minWidth: 0 }, sessionDate: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14, lineHeight: 20 }, sessionLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, marginTop: 2 }, sessionVolume: { flexDirection: 'row', alignItems: 'center', gap: 8.8 }, details: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 }, metrics: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 18 }, sets: { borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.035)', padding: 12, gap: 8, marginBottom: 16 }, setValues: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 18 }, notFound: { padding: 24, gap: 12, alignItems: 'center' }, notFoundTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 20 },
})
