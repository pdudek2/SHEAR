import { planAvailability, similarExercises, libraryRows, libraryTabs, type LibraryTab } from '../../src/shared/library'
import { usePlanTarget } from './usePlanTarget'
import { Action, c } from './CoachUi'
import { BottomSheet } from './BottomSheet'
import plates from '../../src/assets/plans/plates.webp'
import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { BackHandler, FlatList, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import { useFocusEffect, useRouter, type Href } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeaderScreen } from './HeaderScreen'
import Svg, { Path } from 'react-native-svg'
import { exercises, type Exercise } from '../../data/exercises'
import { EXERCISE_CATEGORY_LABELS, getEquipmentLabel, getMuscleLabel } from '../../src/lib/exerciseLabels'
import { categories, equipmentOptions } from './exerciseCatalogue'
import { readExerciseMetadata, readTemplates } from './firebase'
import { readExerciseDetail } from './nativeExercises'
import { useAuthRuntime } from './runtime'
import { readStateForKey, startRead, type ReadResult, type ReadState } from './scopedRead'
import type { ExerciseSource } from './session'
import BottomNavigation from './BottomNavigation'
import { AddToPlanSheet } from './AddToPlanSheet'
import { exerciseBack, type NavigationTab } from './navigation'
import { LiftDetail } from './LiftResults'
import { ResultPicker } from './ResultPicker'
import { periods } from '../../src/shared/workoutHistory'
import { catalogueHistory, catalogueLift, initialView } from '../../src/shared/results'
import HistoryHeader from './HistoryHeader'
import ExerciseForm from './ExerciseForm'
import { colors, fieldColors } from './theme'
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
type LibraryRow = ReturnType<typeof libraryRows>['list'][number]
const NO_CUSTOM: Exercise[] = []
const NO_HISTORY: NonNullable<ReturnType<typeof usePlanTarget>['history']> = []

// The list renders again with every batch and every read; `own` is the exercise to edit, for the user's own only.
const Row = memo(function Row({ id, source, name, category, equipment, own, onEdit }: Pick<LibraryRow, 'id' | 'source' | 'name' | 'category' | 'equipment'> & { own?: Exercise; onEdit: (form: { exercise: Exercise }) => void }) {
  const router = useRouter()
  return <View style={[c.row,c.line]}>
    <Pressable accessibilityRole="button" accessibilityLabel={'Open exercise ' + name}
      onPress={() => router.push(`/exercises/${source}/${id}`)} style={[c.row,c.grow,lib.row]}>
      <View style={c.grow}><Text style={lib.name}>{name}</Text>
        <Text style={c.note}>{EXERCISE_CATEGORY_LABELS[category]} · {getEquipmentLabel(equipment)}</Text></View>
      <Icon kind="right"/>
    </Pressable>
    {own && <Action label={'Edit exercise ' + name} onPress={() => onEdit({ exercise: own })}><Icon kind="edit"/></Action>}
  </View>
})

function Library({ uid }: { uid: string }) {
  const load = useCallback(() => readExerciseMetadata(uid), [uid])
  const catalog = useFocusedRead(uid, load, true, `library:${uid}`)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [equipment, setEquipment] = useState('all')
  const [expanded, setExpanded] = useState(false)
  const [form, setForm] = useState<{ exercise: Exercise | null } | null>(null)
  const custom = catalog.state.status === 'ready' ? catalog.state.data as Exercise[] : NO_CUSTOM
  const { width,height } = useWindowDimensions()
  const [tab, select] = useState<LibraryTab>('All')
  const plans = useFocusedRead(uid, useCallback(() => readTemplates(uid), [uid]), true, 'libplans:' + uid)
  const templates = plans.state.status === 'ready' ? plans.state.data : []
  const active = usePlanTarget(uid, templates)
  const plan = templates.find(p => p.id === active.target?.templateId)
  const history = active.history ?? NO_HISTORY
  const { recent, list, count } = useMemo(() => libraryRows(exercises,custom,plan,history,tab,category,equipment,search),
    [custom,plan,history,tab,category,equipment,search])
  const waiting = tab === 'Active plan' && (plans.state.status === 'loading' || active.loading)
  const availability = planAvailability(!!plan, active.cached || (plans.state.status === 'ready' && plans.state.fromCache), active.failed || plans.state.status === 'error')
  const missing = tab === 'Active plan' && availability === 'error'
  const retryPlan = () => { plans.retry(); active.retry() }
  const hero = Math.min(151,Math.max(112,height*.176))
  const clear = () => { setCategory('all'); setEquipment('all') }
  const renderRow = (item: LibraryRow) => <Row key={item.key} id={item.id} source={item.source} name={item.name} category={item.category} equipment={item.equipment}
    own={item.source === 'user' ? item : undefined} onEdit={setForm}/>
  return <Frame library>
    {/* The first rows fill the tallest phone; the rest come while the screen opens, few enough at a time to fit a 120 Hz frame. */}
    <FlatList keyboardShouldPersistTaps="handled" contentContainerStyle={lib.content} initialNumToRender={7} maxToRenderPerBatch={4}
      data={waiting || missing ? [] : list} keyExtractor={item => item.key} renderItem={({item}) => renderRow(item)}
      ListHeaderComponent={<View>
      <View style={[lib.hero,{ height:hero }]}>
        <Image accessible={false} fadeDuration={0} source={plates} resizeMode="stretch" style={{ position:'absolute', left:0, top:0,width,height:hero }}/>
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
  return <HeaderScreen>
    <ExerciseDetail uid={uid} source={source} id={id} from={from} onBack={back} />
    <BottomNavigation section={from === 'progress' ? 'Progress' : undefined}/>
  </HeaderScreen>
}

// The plan editor's picker shows it inside its sheet (`embedded`): no Back of its own, no edit and no Add to plan.
export function ExerciseDetail({ uid, source, id, onBack, from, embedded = false }: { from?: string; uid: string; source: string; id: string; onBack: () => void; embedded?: boolean }) {
  const router = useRouter()
  const scroll = useRef<ScrollView>(null)
  const contentRef = useRef<View>(null!)
  const [rangeDays, setRange] = useState(90)
  const [view, setView] = useState(initialView)
  const [form, setForm] = useState(false)
  const [adding, setAdding] = useState(false)
  const valid = (source === 'global' || source === 'user') && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(id)
  const global = source === 'global' ? exercises.find(exercise => exercise.id === id) : null
  const loadMetadata = useCallback(() => readExerciseMetadata(uid), [uid])
  const metadata = useFocusedRead(uid, loadMetadata, valid && source === 'user', source === 'user' ? 'library:' + uid : undefined)
  const loadHistory = useCallback(() => readExerciseDetail(uid, id, source as ExerciseSource), [uid, id, source])
  const historyKey = JSON.stringify(['exercise',uid,source,id])
  const history = useFocusedRead(historyKey, loadHistory, valid && (source === 'user' || !!global), historyKey)
  const exercise = source === 'global' ? global : metadata.state.status === 'ready' ? metadata.state.data.find(exercise => exercise.id === id) : null
  const own = source === 'user' && metadata.state.status === 'ready' && !metadata.state.fromCache ? exercise : null
  const data = history.state.status === 'ready' ? history.state.data : null
  const sessions = data?.sessions ?? []
  const record = data?.record
  const missing = source === 'global' ? !global : metadata.state.status === 'ready' && !metadata.state.fromCache && !exercise
  const absent = !valid || (missing && !record && sessions.length === 0 && (source === 'global' || history.state.status === 'ready'))
  const loading = valid && !absent && (history.state.status === 'loading' || (source === 'user' && metadata.state.status === 'loading'))
  const units = data?.units ?? 'kg'
  const taxonomy = [exercise?.category ? EXERCISE_CATEGORY_LABELS[exercise.category] : null, exercise?.equipment ? getEquipmentLabel(exercise.equipment) : null, source === 'user' ? 'Custom' : null].filter(Boolean)
  const muscles = [...new Set((exercise?.muscles ?? []).map(getMuscleLabel).filter(label => label !== EXERCISE_CATEGORY_LABELS[exercise?.category ?? '']))]
  const hasHistory = sessions.length > 0 || !!record
  const historyLine = catalogueHistory(id, source, sessions, record, units)
  const name = exercise?.name || record?.exerciseName || sessions.find(session => session.exerciseName)?.exerciseName || id
  const row = catalogueLift(id, source as ExerciseSource, name, exercise, sessions, rangeDays, record)
  const related = !embedded && !hasHistory && exercise ? similarExercises(exercise,source as ExerciseSource) : []
  const range = <ResultPicker title="Date range" options={periods} value={String(rangeDays)} onChange={value => {
    setRange(Number(value))
    setView(current => ({ ...current,open:null }))
  }}/>
  return <>
    {!embedded && <View style={[c.row,styles.header]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={styles.back}>
        <LineIcon name="arrow-left"/><Text style={c.body}>{from === 'train' ? 'Today' : from === 'progress' ? 'Progress' : 'Library'}</Text>
      </Pressable>
      {own && <Action label="Edit exercise" onPress={() => setForm(true)}>Edit</Action>}
    </View>}
    <ScrollView ref={scroll} innerViewRef={contentRef} contentContainerStyle={[styles.detailContent,embedded && {paddingHorizontal:0}]}>
    {absent ? <View style={styles.notFound}><Text style={styles.copy}>Exercise library</Text><Text accessibilityRole="header" style={styles.notFoundTitle}>Exercise not found</Text><Text style={styles.copy}>This link is outdated or the exercise has been deleted.</Text><Pressable accessibilityRole="button" onPress={() => embedded ? onBack() : router.dismissTo('/exercises')} style={styles.retry}><Text style={styles.commandText}>Back to library</Text></Pressable></View>
      : loading ? <View style={styles.empty}><Text style={styles.copy}>Loading exercise...</Text></View>
        : history.state.status === 'error' ? <Feedback title="Could not load exercise" copy="History data did not load. Check your connection and try again." retry={history.retry} />
          : <>
            {source === 'user' && (metadata.state.status === 'error' || (metadata.state.status === 'ready' && metadata.state.fromCache)) && <Feedback copy="Could not load this exercise name and category. History and records are still available." retry={metadata.retry} />}
            {history.state.status === 'ready' && history.state.fromCache &&
              <Feedback copy="Could not refresh history." retry={history.retry}/>}
            {row ? <LiftDetail row={row} scroll={scroll} contentRef={contentRef} units={units} range={range} view={view} update={patch => setView(current => ({ ...current,...patch }))}
              workout={embedded ? undefined : workoutId => router.push({ pathname:'/workout/[workoutId]', params:{ workoutId, from:'exercise' } })}/>
              : <View style={styles.empty}>
                <Text accessibilityRole="header" style={c.title}>{name}</Text>
                <Text style={c.note}>{[...taxonomy,...muscles].join(' · ')}</Text>
                {sessions.length > 0 && range}
                <Text style={[c.label,styles.subhead]}>{sessions.length ? 'No sessions in this period' : record ? 'No sessions available' : 'No history yet'}</Text>
                {related.length > 0 && <View>
                  <Text style={[c.label,styles.subhead]}>Similar exercises</Text>
                  {related.map(item => <Pressable key={item.id} accessibilityRole="button" style={[lib.row,c.row,c.line]}
                    onPress={() => router.replace({ pathname:'/exercises/[source]/[id]', params:{ source:'global',id:item.id,from } })}>
                    <View style={c.grow}><Text style={lib.name}>{item.name}</Text>
                      <Text style={c.note}>{EXERCISE_CATEGORY_LABELS[item.category]} · {getEquipmentLabel(item.equipment)}</Text></View>
                    <Icon kind="right"/>
                  </Pressable>)}
                </View>}
              </View>}
            {hasHistory && <Text style={[c.note,{marginTop:24}]}>{historyLine}</Text>}
          </>}
    </ScrollView>
    {!embedded && from !== 'progress' && exercise && !loading && history.state.status === 'ready' &&
      <View style={[c.row,styles.footer]}><Action primary onPress={() => setAdding(true)}>
        <View style={c.row}><LineIcon name="plus" color={colors.background}/><Text style={[c.label,c.onPrimary]}>Add to plan</Text></View>
      </Action></View>}
    {adding && exercise && <AddToPlanSheet uid={uid} exercise={{ exerciseId: exercise.id, name: exercise.name, source: source as ExerciseSource }} onClose={() => setAdding(false)} />}
    {form && own && <ExerciseForm uid={uid} exercise={own as Exercise} onClose={() => setForm(false)} onSaved={(_, deleted) => { setForm(false); if (deleted) onBack(); else metadata.retry() }} />}
  </>
}

const styles = StyleSheet.create({
  screen: { flex:1, backgroundColor:colors.background },
  body: { flex:1 },
  header: { backgroundColor:colors.surface, minHeight:64, paddingHorizontal:20 },
  back: { minHeight:44, flexDirection:'row', alignItems:'center', gap:8 },
  footer: { paddingHorizontal:20, paddingTop:16, paddingBottom:6 },
  detailContent: { paddingHorizontal:20, paddingTop:16, paddingBottom:40 },
  empty: { gap:12, paddingVertical:16 },
  subhead: { borderTopWidth:1, borderColor:colors.line, paddingTop:23, marginTop:16, fontSize:19 },
  emptyTitle: c.label,
  copy: c.note,
  retry: c.action,
  commandText: c.label,
  feedbackRetry: { alignSelf:'stretch', borderWidth:1, borderColor:colors.line },
  notFound: { gap:12 },
  notFoundTitle: c.title,
})
