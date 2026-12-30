import minimumLight from '../../src/assets/today/minimum.webp'
import briefLight from '../../src/assets/today/brief.webp'
import shortLight from '../../src/assets/today/short.webp'
import fullLight from '../../src/assets/today/full.webp'
import { FirstPlan, StarterPreview } from '../src/FirstToday'
import { MAX_BUDGET, prepareTodayStart, proposalMode, todayPick } from '../../src/shared/todayScale'
import BottomNavigation from '../src/BottomNavigation'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native'
import { HeaderScreen } from '../src/HeaderScreen'
import { StatusBar } from 'expo-status-bar'
import { useFocusEffect, useGlobalSearchParams, useIsFocused, useRouter } from 'expo-router'
import { ProfileMissingError } from '../src/profile'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'

import { TrainTimeControl, SessionTimeLine } from '../src/TimeControl'
import { TrainTimeSheet } from '../src/SessionCut'
import { StartButton } from '../src/StartButton'
import { TodayLight } from '../src/TodayLight'
import { TodayList, TrainLive, TrainWeek } from '../src/TrainList'
import { BottomSheet } from '../src/BottomSheet'
import { requestCut } from '../src/cutRequest'
import { dashboardLiveView, isCompactTodayViewport, pendingFinish, savedCutShown, savedStart, spendChoice, trainChoiceLocked, trainDock, trainHandoverView, trainTarget, weightsKey } from '../src/trainFit'
import { useReadinessRuntime } from '../src/readinessRuntime'
import { buildNextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import type { CompressionProposal } from '../../src/shared/compressionRecord'
import { planDayId, planDayName } from '../../src/shared/planDay'
import { recommendationHistory } from '../src/readiness'
import { showDialog } from '../src/dialog'
import type { ExerciseMetadata } from '../src/scopedRead'

import type { SavedWorkout } from '../src/history'
import { workoutMove } from '../../src/shared/workoutPress'
import { latestRecord, recordLine } from '../../src/shared/workoutMoments'
import { getGreeting, weekMeasure, weekdayLabel, workoutToday } from '../../src/shared/week'
import { pickBudget, type CutPick } from '../../src/shared/sessionCut'
import { formatSavedWorkoutDate, savedBest } from '../../src/shared/workoutHistory'
import { workoutVolume } from '../../src/shared/progress'
import { pluralize } from '../../src/lib/pluralize'
import { setCount } from '../../src/shared/finishReview'
import { workoutReceipt, workoutTitle } from '../../src/lib/workoutCopy'
import { formatCompactVolume, kgStringToDisplayWeight } from '../../src/shared/weightUnits'
import { readExerciseMetadata, readHome, readTemplateBestSet, readTemplates, recordPlanSkip, saveActivePlan } from '../src/firebase'
import { activePlanDay, choiceStamp, newerActivePlan, rejectedByRules, type ActivePlan } from '../../src/shared/activePlan'
import { activePlanEpoch, publishActivePlan, useLocalActivePlan, withdrawActivePlan } from '../src/activePlanStore'
import { mergesSupersets } from '../../src/shared/nextSessionRecommendation'
import { exerciseSummary, templateStartWeight } from '../../src/shared/workoutDisplay'
import { canShowHomeSummary } from '../src/home'
import { publishStreak } from '../src/streak'
import { calcStreak } from '../../src/shared/streak'
import { confirmedEntryData, entryRefreshing, readGeneration, readStateForKey, retainMountedRead, startRead, subscribeReadGeneration, type ScopedReadEntry } from '../src/scopedRead'
import { useActiveRuntime, useAuthRuntime, useOptionalClosureRuntime } from '../src/runtime'
import { useElapsed } from '../src/ActiveWorkoutReturnBar'
import HistoryHeader from '../src/HistoryHeader'
import { useOptionalLaunchRuntime } from '../src/launchRuntime'
import { selectedWorkout, validateTemplateLaunch, type BestSet, type TemplateExercise, type WorkoutSelection, type WorkoutTemplate } from '../src/workoutLaunch'
import { colors } from '../src/theme'
import { Icon } from '../src/icons'
import { PastePlanSheet } from '../src/PastePlanSheet'
import { useStarterPlan } from '../src/useStarterPlan'
import { revealApp } from '../src/splash'

type HomeData = Awaited<ReturnType<typeof readHome>>['data']
type TemplateData = WorkoutTemplate[]
// The time chosen today belongs to the day on screen; another day starts from Usual.
type TodayChoice = { key: string; pick: CutPick; straight: boolean; fullSets: boolean; proposals: CompressionProposal[]; spent?: boolean }
const volumeOf = (workout: SavedWorkout) => workoutVolume(workout.exercises)
const CONTENT_BOTTOM = 8
const TODAY_LIGHTS = [minimumLight, briefLight, shortLight, fullLight] as const

function InProgress({ startedAt }: { startedAt: number }) {
  return <Text style={[styles.meta, styles.state]}>In progress · {useElapsed(startedAt)}</Text>
}

function TodayRowsSkeleton() {
  return <>
    {([126, 154, 114, 138] as const).map((nameWidth, index) => (
      <View key={index} style={styles.skeletonRow}>
        <View style={[styles.skeletonBar, { width: nameWidth, height: 15 }]} />
        <View style={[styles.skeletonBar, styles.skeletonMuted, { width: index % 2 ? 78 : 66, height: 13 }]} />
      </View>
    ))}
  </>
}

function TodaySkeleton() {
  return <View accessible accessibilityLabel="Loading dashboard…" accessibilityLiveRegion="polite" accessibilityState={{ busy: true }}>
    <View style={[styles.head, styles.skeletonHead]}>
      <View style={[styles.skeletonBar, { width: 146, height: 32, marginBottom: 10 }]} />
      <View style={[styles.skeletonBar, styles.skeletonMuted, { width: 176, height: 13, marginBottom: 18 }]} />
      <View style={[styles.skeletonBar, styles.skeletonMuted, { width: 124, height: 13 }]} />
    </View>
    <View style={styles.plan}><TodayRowsSkeleton /></View>
  </View>
}

export default function DashboardScreen() {
  const { user } = useAuthRuntime()
  const active = useActiveRuntime()
  const closure = useOptionalClosureRuntime()
  const completed = closure?.completed
  const launch = useOptionalLaunchRuntime()
  const readiness = useReadinessRuntime()
  const router = useRouter()
  const uid = user?.uid ?? null
  const [result, setResult] = useState<ScopedReadEntry<HomeData> | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [now, setNow] = useState(() => new Date())
  const [templatesResult, setTemplatesResult] = useState<(ScopedReadEntry<TemplateData> & { epoch: number; running?: boolean }) | null>(null)
  const [templatesAttempt, setTemplatesAttempt] = useState(0)
  const [startBest, setStartBest] = useState<{ key: string; best: Map<string, BestSet | null>; complete: boolean; visit: number } | null>(null)
  // A start that found the day changed waits for another choice.
  const [unavailableUid, setUnavailableUid] = useState<string | null>(null)
  // A choice or a new plan shows at once; the profile read catches up once the queued write lands.
  const local = useLocalActivePlan()
  const localPlan = uid && local.uid === uid ? local.plan : null
  const attemptedPlansRef = useRef(new Set<string>())
  const [pickerOpen, setPickerOpen] = useState(false)
  const insets = useSafeAreaInsets()
  const { height: windowHeight } = useWindowDimensions()
  const [picked, setPicked] = useState(false)
  const [todayChoice, setTodayChoice] = useState<TodayChoice | null>(null)
  const [clock, setClock] = useState(() => Date.now())
  const [timeOpen, setTimeOpen] = useState(false)
  // What the screen leaves for the day's rows: the scroll viewport below the list's top edge.
  const [fit, setFit] = useState<{ viewport: number | null; plan: number | null; list: number | null }>({ viewport: null, plan: null, list: null })
  const measure = (part: keyof typeof fit) => ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const value = part === 'viewport' ? layout.height : layout.y
    setFit((current) => (current[part] === value ? current : { ...current, [part]: value }))
  }
  const space = fit.viewport === null || fit.plan === null || fit.list === null ? null : fit.viewport - fit.plan - fit.list - CONTENT_BOTTOM
  const [skipping, setSkipping] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [preview, setPreview] = useState(false)
  const starter = useStarterPlan(uid ?? '', () => { setPreview(false); setTemplatesAttempt(value => value + 1) })
  const [userExercises, setUserExercises] = useState<{ uid: string; meta: Map<string, ExerciseMetadata> } | null>(null)
  const key = `home:${uid ?? ''}`
  const completion = completed ? `${completed.action}:${completed.action === 'finish' ? completed.workoutId : completed.sessionId}` : ''
  const generation = useSyncExternalStore(subscribeReadGeneration, readGeneration)
  const templatesRunning = active.state.status === 'ready'
  const homeScope = `${generation}:${local.epoch}:${completion}`
  const templatesScope = `${generation}:${local.epoch}:${templatesRunning ? 1 : 0}`

  const isFocused = useIsFocused()
  const route = useGlobalSearchParams<{ workoutId?: string; saved?: string }>()
  const returning = route.saved === '1' && completed?.action === 'finish' && route.workoutId === completed.workoutId
  const reading = isFocused || returning
  const [missingProfile, setMissingProfile] = useState(false)
  useFocusEffect(useCallback(() => {
    setNow(new Date())
    readiness?.controller.refreshDay()
    if (missingProfile) router.replace('/onboarding')
  }, [readiness?.controller, missingProfile, router]))

  useEffect(() => {
    if (!uid || !reading) return
    let missing = false
    const scope = `${generation}:${local.epoch}:${completion}`
    return startRead(() => readHome(uid).catch((cause: unknown) => {
      missing = cause instanceof ProfileMissingError
      throw cause
    }), (state) => {
      setMissingProfile(missing)
      if (missing) return
      if (state.status !== 'loading') revealApp()
      setResult((held) => retainMountedRead(held, key, state, scope))
    })
  }, [uid, key, attempt, completion, reading, local.epoch, generation])

  useEffect(() => {
    // A session not yet confirmed (a damaged draft, or none on the device offline) offers neither a start nor a plan day.
    if (!reading || !uid || (active.state.status !== 'empty' && active.state.status !== 'ready')) return
    const epoch = activePlanEpoch()
    const running = active.state.status === 'ready'
    const scope = `${generation}:${epoch}:${running ? 1 : 0}`
    return startRead(() => readTemplates(uid), (state) => {
      // Beside a running workout the plans only name the plan line: a fresh read renames it, a pending or failed one never blanks it, and they save nothing.
      setTemplatesResult((held) => {
        if (running && state.status !== 'ready') return held
        const next = retainMountedRead(held, uid, state, scope)
        return next === held ? held : { ...next, epoch, running }
      })
    })
  }, [uid, active.state.status, templatesAttempt, local.epoch, generation, reading])

  const state = readStateForKey(key, result, undefined, homeScope)
  const data = state.status === 'ready' ? state.data : null
  const showSummary = canShowHomeSummary(state)
  const week = useMemo(() => data && showSummary ? weekMeasure(data.workouts, now, volumeOf) : null, [data, now, showSummary])
  useEffect(() => { if (uid && data && showSummary) publishStreak(uid, calcStreak(data.workouts)) }, [uid, data, showSummary])
  const cacheEmpty = state.status === 'ready' && state.fromCache && data?.workouts.length === 0
  const history = data && showSummary ? data.workouts : []
  const goal = data?.profile.weeklyGoal ?? 3
  const units = data?.profile.units ?? active.state.units
  const templatesState = readStateForKey(uid ?? '', templatesResult, undefined, templatesRunning ? undefined : templatesScope)
  const templates = templatesState.status === 'ready' ? templatesState.data : []
  // A new account has nothing to start from a plan, so an empty workout is the main action.
  const noPlans = templatesState.status === 'ready' && !templatesState.fromCache && templates.length === 0
  const activePlan = newerActivePlan(data?.profile.activePlan, localPlan)
  const unavailable = unavailableUid !== null && unavailableUid === uid
  // Start reloads the session before Train leaves; from the Start press until the next visit Train keeps the layout it had.
  const live = { active: active.state, launch: launch?.state.status ?? 'loading', saved: launch?.state.saved === true, blurred: false }
  const [shown, setShown] = useState(live)
  const handover = trainHandoverView(shown, live, isFocused)
  if (handover.shown !== shown) setShown(handover.shown)
  const { view, handingOver } = handover
  const keptChoice = spendChoice(todayChoice, active.state.status === 'ready', isFocused && !handingOver)
  if (keptChoice !== todayChoice) setTodayChoice(keptChoice)
  // The press, not the launch state, starts the hold: the session reloads in the same tick.
  const startWith = (request: Parameters<NonNullable<typeof launch>['start']>[0]) => { setShown({ ...live, launch: 'starting' }); void launch?.start(request) }
  const saved = view.saved
  const target: WorkoutSelection | null = templatesState.status === 'ready' && !unavailable
    ? trainTarget(saved ? launch?.state : undefined, (selection) => selectedWorkout(templates, selection) !== null, () => activePlanDay(templates, data?.workouts ?? [], activePlan, data?.profile.createdAt ?? 0).target)
    : null
  const chosen = selectedWorkout(templates, target)
  const savedMissing = saved && !chosen && (!!launch?.state.selection || launch?.state.status !== 'starting')
  const chosenName = chosen && target ? planDayName(chosen.template, target.dayIndex) : null
  const save = useCallback((signedIn: string, plan: ActivePlan | null) => {
    void saveActivePlan(signedIn, plan).catch((error: unknown) => {
      // The rules keep a newer choice: drop ours if it is still the one shown; the moved epoch reads profile and plans again.
      if (rejectedByRules(error)) withdrawActivePlan(signedIn, plan)
    })
  }, [])
  const confirmedPlans = templatesResult?.epoch === local.epoch && !templatesResult.running ? confirmedEntryData(templatesResult, uid ?? '', templatesScope) : null
  const confirmedHome = confirmedEntryData(result, key, homeScope)
  const todayRefreshing = entryRefreshing(result, key, homeScope) || entryRefreshing(templatesResult, uid ?? '', templatesScope)
  const todayConfirmed = confirmedHome !== null && confirmedPlans !== null
  const chooseActivePlan = (plan: ActivePlan) => {
    if (!uid || todayRefreshing || newerActivePlan(activePlan, plan) !== plan) return
    publishActivePlan(uid, plan)
    save(uid, plan)
  }
  useEffect(() => {
    if (!isFocused || !uid || !confirmedPlans || !confirmedHome) return
    const { next, changed } = activePlanDay(confirmedPlans, confirmedHome.workouts, newerActivePlan(confirmedHome.profile.activePlan, localPlan), confirmedHome.profile.createdAt)
    const key = JSON.stringify([uid, next])
    if (!changed || attemptedPlansRef.current.has(key)) return
    attemptedPlansRef.current.add(key)
    publishActivePlan(uid, next)
    save(uid, next)
  }, [isFocused, uid, confirmedPlans, confirmedHome, localPlan, save])
  const chosenDay = chosen?.day
  const bestKey = uid && chosen && target ? weightsKey(uid, chosen.template.id, target.dayIndex, chosen.day.exercises, readGeneration()) : null
  const chosenBest = bestKey !== null && startBest?.key === bestKey ? startBest.best : null
  // Weights with a failed read show what loaded until the next visit (a new `now`), which reads them again.
  const bestHeld = chosenBest !== null && (startBest?.complete === true || startBest?.visit === now.getTime())
  // A day's weights are read once: plans read again (and loading meanwhile) while the read is in flight start no other.
  const bestReading = useRef<string | null>(null)
  const bestWanted = useRef<string | null>(null)
  // A key implies a uid and a plan day.
  const readBest = useEffectEvent(async (key: string) => {
    const visit = now.getTime()
    let complete = true
    const entries = await Promise.all(chosenDay!.exercises.map(async ({ exerciseId, exerciseSource }) => (
      [`${exerciseSource}:${exerciseId}`, await readTemplateBestSet(uid!, exerciseId, exerciseSource).catch(() => { complete = false; return null })] as const
    )))
    if (bestReading.current === key) bestReading.current = null
    // A read for a day no longer shown must not replace the shown day's weights.
    if (bestWanted.current !== key) return
    setStartBest({ key, best: new Map(entries), complete, visit })
  })
  useEffect(() => {
    bestWanted.current = bestKey
    if (!bestKey || bestHeld || bestReading.current === bestKey) return
    bestReading.current = bestKey
    void readBest(bestKey)
  }, [bestKey, bestHeld])
  const startWeightOf = (exercise: TemplateExercise) => chosenBest
    ? templateStartWeight(exercise, chosenBest.get(`${exercise.exerciseSource}:${exercise.exerciseId}`))
    : 0
  const dock = trainDock(view.active.status, closure?.closure.status, view.launch)
  const canOfferStart = dock === 'start'
  const failedStart = dock === 'failed-start'
  const checkSession = dock === 'retry-session'
  const retry = () => {
    if (checkSession && (active.state.status === 'cache-miss' || active.state.status === 'error')) active.retry()
    if (state.status !== 'ready' || state.fromCache) setAttempt((value) => value + 1)
  }
  // Start waits for recent workouts too, so the queued day does not replace the first one on screen.
  const plansPending = view.active.status === 'loading' || (canOfferStart && (templatesState.status === 'loading' || state.status === 'loading'))
  const doneToday = !plansPending && canOfferStart ? workoutToday(history, now) : null
  const weekClosed = week !== null && !plansPending && canOfferStart && !doneToday && !picked && week.done >= goal
  const session = view.active.status === 'ready' ? view.active.session : null
  const [refreshSlow, setRefreshSlow] = useState(false)
  const refreshBusy = todayRefreshing && !plansPending && canOfferStart && !session
  if (!refreshBusy && refreshSlow) setRefreshSlow(false)
  useEffect(() => {
    if (!refreshBusy || refreshSlow) return
    const timer = setTimeout(() => setRefreshSlow(true), 450)
    return () => clearTimeout(timer)
  }, [refreshBusy, refreshSlow])
  const refreshBlocked = refreshBusy && refreshSlow
  const guardRefresh = () => {
    if (!todayRefreshing) return true
    setRefreshSlow(true)
    showDialog('Updating Today', 'Checking your latest plan and workouts. Try again in a moment.')
    return false
  }
  // A workout started on another device closes the Shorten sheet; it must not come back when that workout ends.
  if (timeOpen && session) setTimeOpen(false)
  // A new account has no plans and no workouts: the way in matters more than Plans or an empty week.
  // Plans still loading count as none, so the two do not flash before the empty list arrives.
  const emptyAccount = !session && (noPlans || templatesState.status === 'loading') && history.length === 0
  const openResult = () => {
    if (doneToday) router.push({ pathname: '/workout/[workoutId]', params: { workoutId: doneToday.id, from: 'train' } })
  }
  const record = data ? latestRecord(data.workouts, now.getTime()) : null
  const launchState = view.launch
  const starting = launchState === 'starting'
  const locked = trainChoiceLocked(launch?.state, starting)
  const readinessEntry = readiness?.state.status === 'ready' ? readiness.state.entry : null
  useEffect(() => {
    if (!uid) return
    let current = true
    void readExerciseMetadata(uid).then(({ data: list }) => { if (current) setUserExercises({ uid, meta: new Map(list.map((exercise) => [`user:${exercise.id}`, exercise])) }) }, () => {})
    return () => { current = false }
  }, [uid])
  const choiceKey = chosen && target ? `${chosen.template.id}:${target.dayIndex}` : ''
  const dayChoice: TodayChoice = todayChoice?.key === choiceKey ? todayChoice : { key: choiceKey, pick: null, straight: true, fullSets: false, proposals: [] }
  const chosenTemplate = chosen?.template ?? null
  const targetDayIndex = target?.dayIndex ?? -1
  const canPlan = view.active.status === 'empty' && !!chosenTemplate && !!chosenDay && targetDayIndex >= 0 && !!data && state.status === 'ready' && !state.fromCache
    && templatesState.status === 'ready' && !templatesState.fromCache
  const recHistory = useMemo(() => data ? recommendationHistory(data.workouts) : [], [data])
  const userMeta = userExercises?.uid === uid ? userExercises.meta : undefined
  const recommendAt = useCallback((budgetMin: number | null, straight: boolean, fullSets: boolean, at: number) => {
    if (!canPlan || !chosenTemplate || !chosenDay || targetDayIndex < 0) return null
    try {
      const next = buildNextSessionRecommendation(chosenTemplate, targetDayIndex, readinessEntry, recHistory, at, units, {
        budgetMin, straight, fullSets, templateId: chosenTemplate.id, planDayId: planDayId(chosenDay, targetDayIndex),
        userExercises: userMeta,
      })
      validateTemplateLaunch(chosenTemplate, targetDayIndex, { items: next.launch })
      return next
    } catch { return null }
  }, [canPlan, chosenTemplate, chosenDay, targetDayIndex, readinessEntry, recHistory, units, userMeta])
  // A finish time leaves fewer minutes as the clock runs; Train follows it each minute and on return to the app.
  const clockPicked = dayChoice.pick?.kind === 'clock' && !session && isFocused && !locked
  // A locked day keeps the finish time measured at its Start.
  const pickAt = locked ? clock : Math.max(clock, now.getTime())
  const planNow = now.getTime()
  useEffect(() => {
    if (!clockPicked) return
    const tick = () => setClock(Date.now())
    const timer = setInterval(tick, 60_000)
    const lifecycle = AppState.addEventListener('change', (appState) => { if (appState === 'active') tick() })
    return () => { clearInterval(timer); lifecycle.remove() }
  }, [clockPicked])
  const usualPlan = useMemo(() => canPlan ? recommendAt(null, true, false, planNow) : null, [canPlan, recommendAt, planNow])
  const fullPlan = useMemo(() => canPlan ? recommendAt(null, true, true, planNow) : null, [canPlan, recommendAt, planNow])
  const dayBudget = pickBudget(dayChoice.pick, pickAt)
  const mergePlan = useMemo(() => canPlan && dayBudget !== null ? recommendAt(dayBudget, false, dayChoice.fullSets, planNow) : null, [canPlan, dayBudget, dayChoice.fullSets, recommendAt, planNow])
  const canMerge = mergesSupersets(mergePlan)
  const choice = { ...dayChoice, straight: !canMerge || dayChoice.straight }
  const budgetMin = dayBudget
  const passed = choice.pick?.kind === 'clock' && choice.pick.at <= pickAt
  const todayPlan = useMemo(() => {
    if (!canPlan) return null
    if (!choice.straight && budgetMin !== null) return mergePlan
    if (budgetMin === null) return choice.fullSets ? fullPlan : usualPlan
    return recommendAt(budgetMin, true, choice.fullSets, planNow)
  }, [canPlan, choice.straight, choice.fullSets, budgetMin, mergePlan, fullPlan, usualPlan, recommendAt, planNow])
  const cutShown = savedCutShown(saved ? launch?.state : undefined, budgetMin)
  const savedVersion = saved && launch?.state.savedExercises && chosen ? savedStart(chosen.day.exercises, launch.state.savedExercises) : undefined
  const minimumPlan = useMemo(() => canPlan ? recommendAt(1, choice.straight, false, planNow) : null, [canPlan, choice.straight, recommendAt, planNow])
  const minimum = Math.ceil(((minimumPlan ?? todayPlan)?.compression.estimateSec ?? 0) / 60)
  const usual = Math.ceil(((usualPlan ?? todayPlan)?.compression.estimateSec ?? 0) / 60)
  const full = Math.ceil(((fullPlan ?? todayPlan)?.compression.estimateSec ?? 0) / 60)
  const selectedMin = budgetMin ?? (choice.fullSets ? full : usual)
  // Taps handled before the next render share these handlers; the next tap or Start must see the choice already made.
  let pendingTime: { choice: TodayChoice; plan: typeof todayPlan } | null = null
  const chooseTime = (asked: CutPick, grouping?: boolean, from = pendingTime?.choice ?? choice) => {
    const at = Date.now()
    const { pick, fullSets } = asked === null ? from : todayPick(asked, at, usual, full)
    const budget = pickBudget(pick, at)
    const grouped = budget !== null ? recommendAt(budget, false, fullSets, at) : null
    const straight = !mergesSupersets(grouped) || (grouping ?? from.straight)
    const nextPlan = !straight ? grouped : budget === null ? (fullSets ? fullPlan : usualPlan) : recommendAt(budget, true, fullSets, at)
    setClock(at)
    const next = { key: choice.key, pick, straight, fullSets, proposals: [...from.proposals, { budgetMin: budget, mode: proposalMode(nextPlan, budget) }].slice(-12) }
    pendingTime = { choice: next, plan: nextPlan }
    setTodayChoice(next)
  }
  // A drag back to where it began, or one the system took away, leaves the choice as it was.
  const returnTo = (from: TodayChoice) => {
    const at = Date.now()
    pendingTime = { choice: from, plan: recommendAt(pickBudget(from.pick, at), from.straight, from.fullSets, at) }
    setClock(at)
    setTodayChoice(from)
  }
  const skipToday = async () => {
    if (!uid || !chosen || !target || skipping || !guardRefresh()) return
    if (!todayConfirmed) { showDialog('Could not skip today', 'Reconnect and try again.'); return }
    const { key } = choice
    setSkipping(true)
    try {
      await recordPlanSkip(uid, chosen.template.id, planDayId(chosen.day, target.dayIndex))
      setTodayChoice({ key, pick: null, straight: true, fullSets: false, proposals: [] })
      showDialog('Skipped today', `${chosenName} stays next.`)
    } catch {
      showDialog('Could not skip today', 'Try again.')
    } finally { setSkipping(false) }
  }
  const launchNow = () => {
    const at = Date.now()
    const { pick, straight, fullSets, proposals } = pendingTime?.choice ?? dayChoice
    setClock(at)
    const current = prepareTodayStart({
      pick, at, shown: (pendingTime ? pendingTime.plan : todayPlan)?.launch, checkedIn: readinessEntry !== null, proposals,
      recommend: budget => {
        if (!todayConfirmed) return null
        const mergeCheck = straight ? null : pickBudget(pick, at)
        const canGroup = mergeCheck !== null && mergesSupersets(recommendAt(mergeCheck, false, fullSets, at))
        return recommendAt(budget, straight || !canGroup, fullSets, at)
      },
    })
    if (current.status === 'ready') return current
    showDialog(current.status === 'review' ? 'Time changed' : 'Could not confirm the workout', current.message)
    return null
  }
  const startToday = () => {
    if (skipping || !guardRefresh()) return
    readiness?.controller.refreshDay()
    // A check-in from before midnight does not describe today.
    if (!chosen || !target || (readinessEntry && readinessEntry.date !== readiness?.controller.state.date)) return
    const current = launchNow()
    if (!current) return
    const launchToday = current.launch
    startWith({ kind: 'template', selection: target, snapshot: chosen.template, ...(launchToday ? { launch: launchToday } : {}) })
  }
  // Try again rebuilds the failed day's launch from the time picked now; without today's version (the device's copy) it keeps the failed one.
  const retryStart = () => {
    const failed = launch?.state.selection
    if (!saved && failed && !guardRefresh()) return
    const sameDay = !saved && failed && target && failed.templateId === target.templateId && failed.dayIndex === target.dayIndex
    const rebuilt = sameDay ? launchNow() : null
    if (sameDay && !rebuilt) return
    void launch?.retry(rebuilt?.plan ? rebuilt.launch ?? null : undefined)
  }

  // Today's choices belong to a plan day on screen, not to a closed week.
  const today = canOfferStart && chosen ? todayPlan : null
  const plannedSets = chosen?.day.exercises.reduce((sum, exercise) => sum + exercise.sets, 0) ?? 0
  const canChange = templatesState.status === 'ready' && templates.some((template) => template.days.some((day) => day.exercises.length > 0))
  const canStartEmpty = !starting && (launchState === 'ready' || launchState === 'unavailable')
  // The plan's name stands once: on this line, or in the title of a one-day plan, which a closed week's title replaces.
  const linePlan = session ? templates.find((template) => template.id === session.templateId) : chosen?.template
  const planLineName = !linePlan || (linePlan.days.length === 1 && !weekClosed)
    ? 'Plans'
    : session || weekClosed ? linePlan.name : `${linePlan.name} · Day ${(target?.dayIndex ?? 0) + 1} of ${linePlan.days.length}`
  const first = canOfferStart && !savedMissing && !plansPending && noPlans && !session && !weekClosed
  const fraction = selectedMin >= full ? 1 : (selectedMin - minimum) / Math.max(1, full - minimum)
  const light = fraction >= 0.75 ? fullLight : fraction >= 0.28 ? shortLight
    : fraction > 0.05 ? briefLight : minimumLight
  const tooShort = !saved && !!today && budgetMin !== null && (passed || !today.compression.fits)
  const adjust = () => chooseTime({ kind: 'left', min: minimum > MAX_BUDGET ? full : minimum })
  const startWaiting = !tooShort && refreshBlocked
  const startDisabled = skipping || starting || launchState !== 'ready' || startWaiting
  const skipDisabled = skipping || locked || refreshBlocked
  const changeDisabled = locked || refreshBlocked
  const retryDisabled = !saved && !!launch?.state.selection && refreshBlocked
  const startLabel = starting ? 'Starting…' : startWaiting ? 'Updating…' : tooShort ? minimum > MAX_BUDGET ? 'Use full time' : `Use ${minimum} min`
    : doneToday && chosenName ? `Start ${chosenName}` : 'Start workout'
  const keptSets = (savedVersion?.blocks ?? today?.compression.blocks)?.reduce((sum, block) => sum + block.items.reduce((count, item) => count + item.sets, 0), 0) ?? plannedSets
  const showScale = today && cutShown && !plansPending
  const compactDay = !!showScale && !doneToday && (chosen?.day.exercises.length ?? 0) >= 8 && isCompactTodayViewport(fit.viewport, windowHeight, insets.top, insets.bottom)
  const liveView = dashboardLiveView(state.status, !!session, plansPending, session?.templateId ?? null, templatesState.status)
  const lightOpacity = today?.breakDays != null ? 0.38 : (chosenName?.length ?? 0) > 16 ? 0.5 : 1
  const openWorkout = () => router.dismissTo('/')
  const startEmpty = () => startWith({ kind: 'empty' })
  const openExercise = (exercise: TemplateExercise) => router.push({ pathname: '/exercises/[source]/[id]', params: { source: exercise.exerciseSource, id: exercise.exerciseId, from: 'train' } })

  useEffect(() => { setNow(new Date()) }, [readiness?.state.date])

  useEffect(() => {
    if (launchState !== 'unavailable' || !uid) return
    setUnavailableUid(uid)
    setTemplatesAttempt((value) => value + 1)
  }, [launchState, uid])

  const weekStrip = week && !first && !emptyAccount && !session ? <TrainWeek week={week} goal={goal} /> : null
  const listed = !!chosen && !plansPending && !session && !weekClosed

  if (!user) return <SafeAreaView edges={['top']} style={styles.screen}><StatusBar style="light" /><Text style={styles.muted}>Restoring sign-in…</Text></SafeAreaView>

  const pending = pendingFinish(closure?.closure)
  if (pending && closure) {
    const saved = closure.preview?.id === pending.sessionId ? closure.preview : null
    const check = () => {
      openWorkout()
      if (pending.retry) void closure.retry()
    }
    return <HeaderScreen>
      <HistoryHeader section="Today" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.head, styles.pendingHead]}>
          <TodayLight source={fullLight} opacity={0.65} />
          <Text accessibilityLiveRegion="polite" style={[styles.meta, closure.closure.status !== 'submitting' && styles.unconfirmed]}>{pending.message}</Text>
          <Text accessibilityRole="header" style={styles.title}>{saved?.label || 'Workout'}</Text>
        </View>
        {saved?.exercises.map((row, i) => <View key={i} style={styles.exercise}>
          <Text style={styles.exerciseName}>{row.name}</Text>
          <Text style={styles.exerciseMeta}>{setCount(row.sets.length)}</Text>
        </View>)}
      </ScrollView>
      <View style={styles.dock}>
        <Pressable accessibilityRole="button" onPress={workoutMove(check)} style={({ pressed }) => [styles.start, pressed && styles.pressed]}>
          <Text style={styles.startText}>{pending.action}</Text>
        </Pressable>
      </View>
      <BottomNavigation />
    </HeaderScreen>
  }
  return <HeaderScreen>
    <HistoryHeader section="Today" />
    <ScrollView onLayout={measure('viewport')} contentContainerStyle={styles.content}>
      {liveView.showSkeleton && <TodaySkeleton />}
      {(state.status === 'error' || (checkSession && liveView.showContent)) && <View accessibilityRole="alert" style={styles.notice}>
        <Text style={styles.noticeTitle}>{checkSession ? 'Could not confirm your workout' : 'Could not load Today'}</Text>
        <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>
      </View>}
      {liveView.showContent && !checkSession && <>
        {doneToday && !first && <Pressable accessibilityRole="button"
          accessibilityLabel={`View result · ${workoutTitle(doneToday)} · ${workoutReceipt(doneToday)}`}
          onPress={openResult} style={({ pressed }) => [styles.receipt, pressed && styles.disabled]}>
          <Icon name="history" size={16} color={colors.muted} />
          <Text numberOfLines={1} style={styles.receiptName}>{workoutTitle(doneToday)}</Text>
          <Text style={styles.receiptMeta}>· {workoutReceipt(doneToday)}</Text>
          <Icon name="chevron-right" size={16} color={colors.muted} />
        </Pressable>}
        {first && data ? <FirstPlan name={data.profile.displayName} result={doneToday && <View style={styles.freeResult}>
          <View style={[styles.head, styles.freeHead]}>
            <TodayLight source={fullLight} opacity={0.65} />
            <Text style={styles.meta}>{formatSavedWorkoutDate(doneToday.startedAt)}</Text>
            <Text accessibilityRole="header" style={styles.title}>{workoutTitle(doneToday)}</Text>
            <Pressable accessibilityRole="button" onPress={openResult} style={styles.exercise}>
              <Text style={styles.receiptMeta}>{workoutReceipt(doneToday)}</Text>
              <Text style={styles.receiptName}>View result</Text><Icon name="chevron-right" size={16} />
            </Pressable>
          </View>
          {doneToday.exercises.map((row, i) => <View key={i} style={styles.exercise}>
            <Text style={styles.exerciseName}>{doneToday.exercises.length === 1 && row.sets.length === 1 ? 'Set 1' : row.name}</Text>
            <Text style={styles.exerciseMeta}>{savedBest(row, units)}</Text>
          </View>)}
        </View>} onPaste={() => setPasting(true)} onStarter={() => setPreview(true)}
          onBuild={() => router.navigate({ pathname: '/templates/new', params: { returnTo: 'dashboard' } })} /> :
        <View style={[styles.head, (compactDay || !!doneToday) && styles.compactHead]}>
          {showScale && TODAY_LIGHTS.map((source, index) => (
            <TodayLight key={index} source={source} opacity={source === light ? lightOpacity : 0} />
          ))}
          {doneToday && chosen && <Text style={styles.upNext}>Up next</Text>}
          <View style={styles.summary}>
          <Text accessibilityRole="header" style={[styles.title, (chosenName?.length ?? 0) > 16 && styles.longTitle]}>{plansPending ? ' ' : session ? session.label?.trim() || 'Workout' : weekClosed ? 'Week done' : chosenName ?? `${getGreeting(now)}, ${data?.profile.displayName ?? ''}`}</Text>
          {showScale && !weekClosed && <Text style={styles.count}><Text style={styles.kept}>{keptSets}</Text>{keptSets !== plannedSets && ` of ${plannedSets}`} {pluralize(plannedSets, 'set', 'sets')}</Text>}
          </View>
          {plansPending ? <Text style={styles.meta}> </Text>
            : session ? <InProgress startedAt={session.startedAt} />
            : today && today.breakDays !== null ? <Text style={[styles.meta, styles.state]}>{today.breakDays} days since your last workout{today.exercises.some((exercise) => exercise.setsDelta < 0) && ' · fewer sets today'}</Text>
            : !doneToday && !chosen && history[0] && <Text style={styles.meta}>Last: {workoutTitle(history[0])} · {new Date(history[0].startedAt).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })}</Text>}
          {!emptyAccount && !plansPending && (session ? (liveView.holdPlanLine ? <View style={styles.planLine} /> : <Pressable accessibilityRole="button" onPress={() => router.navigate('/templates')} style={({ pressed }) => [styles.planLine, pressed && styles.pressed]}>
            <Text style={styles.planLineText}>{planLineName}</Text><Icon name="chevron-right" size={15} />
          </Pressable>) : ((canChange && canOfferStart) || planLineName !== 'Plans') && <View style={styles.planRow}>
            <View style={styles.planCaption}>
              {showScale && planLineName !== 'Plans' && <View pointerEvents="none" style={styles.captionShade} />}
              <Text style={styles.planLineText}>{planLineName === 'Plans' ? '' : planLineName}</Text>
            </View>
            {canChange && canOfferStart && <Pressable accessibilityRole="button" accessibilityLabel="Change workout" accessibilityState={{ disabled: changeDisabled, busy: refreshBlocked }} disabled={changeDisabled} onPress={() => { if (guardRefresh()) setPickerOpen(true) }} style={({ pressed }) => [styles.change, (pressed || changeDisabled) && styles.pressed]}><Text style={styles.changeText}>Change</Text></Pressable>}
          </View>)}
          {today && showScale && <TrainTimeControl key={choiceKey} compact={compactDay} today={today} now={pickAt} minimum={minimum} usual={usual} full={full} selected={selectedMin} choice={choice} passed={passed}
            disabled={locked || skipping} onOpen={() => setTimeOpen(true)} onPick={(pick, from) => chooseTime(pick, undefined, from)} onBack={returnTo} />}
        </View>}
        {showScale && !locked && !choice.straight && <Pressable accessibilityRole="button" style={styles.retry} onPress={() => chooseTime(null, true)}><Text style={styles.changeText}>Undo supersets</Text></Pressable>}
        {state.status === 'ready' && state.fromCache && <View accessibilityRole="alert" style={styles.cacheRow}>
          <Text style={styles.muted}>{cacheEmpty ? 'Could not confirm your saved workouts. This device has no copy to check offline.' : 'Showing data saved on this device.'}</Text>
          <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>
        </View>}
        <View onLayout={measure('plan')} style={[styles.plan, compactDay && styles.compactPlan]}>

          {record && !session && !doneToday && <Text style={styles.record}>{recordLine(record, now, (kg) => `${kgStringToDisplayWeight(String(kg), units)} ${units}`)}</Text>}
          {plansPending ? <View style={styles.planPending}><TodayRowsSkeleton /></View>
            : session ? <View onLayout={measure('list')}><TrainLive key={session.sessionId} session={session} units={units} space={space} onOpen={openWorkout} /></View>
            : weekClosed ? [...(week?.workouts ?? [])].reverse().map((workout) => <Pressable key={workout.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/workout/[workoutId]', params: { workoutId: workout.id, from: 'train' } })} style={styles.exercise}>
              <Text numberOfLines={1} style={styles.exerciseName}>{weekdayLabel(workout.startedAt)} · {workoutTitle(workout)}</Text>
              <Text style={styles.exerciseMeta}>{formatCompactVolume(volumeOf(workout), units)}</Text>
              <View style={styles.exerciseChevron}><Icon name="chevron-right" size={16} /></View>
            </Pressable>)
            // Without today's version (plans or workouts from the device's copy) the day stands as written.
            : chosen ? <View onLayout={measure('list')} style={styles.day}><TodayList key={choiceKey} exercises={chosen.day.exercises} today={today} saved={savedVersion?.blocks} weightOf={savedVersion && chosen ? (exercise) => savedVersion.weights[chosen.day.exercises.indexOf(exercise)] ?? startWeightOf(exercise) : startWeightOf} units={units} space={space} onOpen={openExercise} below={weekStrip} /></View>
            : !first && canOfferStart && !savedMissing && <View style={styles.planEmpty}><Text style={styles.planEmptyTitle}>{templatesState.status === 'loading' ? 'Loading plans…' : templatesState.status === 'error' ? 'Plans unavailable' : unavailable ? 'Workout no longer available' : templatesState.fromCache && templates.length === 0 ? 'Could not confirm saved plans' : templates.length === 0 ? 'No plans yet' : 'No workouts in your plans'}</Text><Text style={styles.planEmptyCopy}>{unavailable ? 'Choose another workout before starting.' : noPlans ? 'Paste the plan from your notes, start from ours, or build your own.' : 'You can still start an empty workout.'}</Text></View>}
          {!listed && weekStrip}
          {canOfferStart && templatesState.status === 'error' && <Pressable accessibilityRole="button" onPress={() => setTemplatesAttempt((value) => value + 1)} style={styles.retry}><Text style={styles.actionText}>Retry plans</Text></Pressable>}
          {canOfferStart && templatesState.status === 'ready' && templatesState.fromCache && <Text style={styles.planEmptyCopy}>Showing plans saved on this device. Starting requires a connection.</Text>}
          {canOfferStart && launchState === 'loading' && <Text style={styles.planEmptyCopy}>Checking workout start…</Text>}
        </View>
      </>}
    </ScrollView>
    {/* The docks keep their place above the tab bar whether it shows or not. */}
    <View>
    {session && <View accessibilityLabel="Active workout" style={styles.dock}>
      <View style={styles.dockActions}>
        <SessionTimeLine chip session={session} userExercises={userExercises?.uid === uid ? userExercises.meta : undefined} onOpen={() => { requestCut(session.sessionId); openWorkout() }} />
        <Pressable accessibilityRole="button" onPress={workoutMove(openWorkout)} style={({ pressed }) => [styles.start, styles.dockStart, pressed && styles.pressed]}><Text numberOfLines={1} style={styles.startText}>Resume</Text></Pressable>
      </View>
    </View>}
    {liveView.showSkeleton && <View style={styles.dock}><View style={styles.startPending} /></View>}
    {data && !liveView.showSkeleton && (canOfferStart || plansPending || failedStart) && <View accessibilityLabel="Start" style={styles.dock}>
      {(canOfferStart || failedStart) && (launchState === 'retry' || launchState === 'corrupt') && <View accessibilityRole="alert" style={styles.launchFeedback}><Text style={styles.planEmptyCopy}>{launch?.state.message ?? 'Could not start workout.'}</Text>{launchState === 'retry' && <Pressable accessibilityRole="button" accessibilityState={{ disabled: retryDisabled, busy: retryDisabled }} disabled={retryDisabled} onPress={retryStart} style={[styles.retry, retryDisabled && styles.disabled]}><Text style={styles.actionText}>{retryDisabled ? 'Updating…' : 'Try again'}</Text></Pressable>}</View>}
      <View style={styles.dockActions}>
        {plansPending ? <View style={styles.startPending} /> : failedStart ? starting && <View style={[styles.start, styles.dockStart, styles.disabled]}><Text numberOfLines={1} style={styles.startText}>Starting…</Text></View> : chosen ? <>
          {tooShort && <Pressable accessibilityRole="button" accessibilityState={{ disabled: skipDisabled, busy: skipping || refreshBlocked }} disabled={skipDisabled} onPress={workoutMove(skipToday, 'train')} style={[styles.skip, styles.skipBeside, skipDisabled && styles.disabled]}><Text numberOfLines={1} style={styles.skipText}>{skipping ? 'Skipping…' : 'Skip today'}</Text></Pressable>}
          <StartButton disabled={startDisabled} busy={starting || startWaiting} onPress={workoutMove(tooShort ? adjust : startToday, 'train')} style={styles.start}><Text accessibilityLiveRegion={startWaiting ? 'polite' : 'none'} numberOfLines={1} style={styles.startText}>{startLabel}</Text></StartButton>
        </>
          : first && !doneToday ? <Pressable accessibilityRole="button" disabled={!canStartEmpty} onPress={workoutMove(startEmpty, 'train')} style={[styles.choice, !canStartEmpty && styles.disabled]}><Text style={styles.choiceText}>Start empty workout</Text><Icon name="arrow-right" size={19} color={colors.text} /></Pressable>
          : <Pressable accessibilityRole="button" disabled={!canStartEmpty} onPress={workoutMove(startEmpty, 'train')} style={[styles.start, styles.dockStart, !canStartEmpty && styles.disabled]}><Text style={styles.startText}>{starting ? 'Starting…' : 'Start empty workout'}</Text></Pressable>}
      </View>
    </View>}
    </View>
    {timeOpen && !locked && today && chosen && <BottomSheet title={choice.pick?.kind === 'clock' ? 'Finish by' : 'Available minutes'} onClose={() => setTimeOpen(false)}>
      {close => <TrainTimeSheet pick={choice.pick} minimum={minimum} selected={selectedMin} grouped={!choice.straight} canMerge={canMerge}
        onApply={(pick, grouped) => chooseTime(pick, !grouped)} close={close} />}
    </BottomSheet>}
    {preview && first && <StarterPreview action={starter} onClose={() => setPreview(false)} />}
    {pasting && uid && <PastePlanSheet uid={uid} returnTo="dashboard" onClose={() => setPasting(false)} />}
    <Modal animationType="fade" statusBarTranslucent navigationBarTranslucent transparent visible={pickerOpen && canOfferStart && templatesState.status === 'ready'} onRequestClose={() => setPickerOpen(false)}>
      <View style={styles.pickerOverlay}><View accessibilityLabel="Choose a workout" style={styles.pickerDialog}>
        <View style={styles.pickerHead}><Text accessibilityRole="header" style={styles.pickerTitle}>Choose a workout</Text><Pressable accessibilityRole="button" accessibilityLabel="Close workout picker" onPress={() => setPickerOpen(false)} style={styles.pickerClose}><Icon name="close" size={18} color={colors.muted} /></Pressable></View>
        <ScrollView style={styles.pickerPlans} contentContainerStyle={{ paddingBottom: Math.max(20, insets.bottom) }}><View style={styles.pickerPlan}><Pressable accessibilityRole="button" disabled={!canStartEmpty} onPress={() => { setPickerOpen(false); startEmpty() }} style={[styles.pickerDay, !canStartEmpty && styles.pickerDayDisabled]}><View style={styles.pickerDayCopy}><Text style={styles.pickerDayName}>Empty workout</Text></View></Pressable></View>{templates.map((template) => <View key={template.id} style={styles.pickerPlan}>{template.days.length > 1 && <Text accessibilityRole="header" style={styles.pickerPlanTitle}>{template.name}</Text>}{template.days.map((day, index) => { const enabled = day.exercises.length > 0; const dayDisabled = !enabled || refreshBlocked; const selected = target?.templateId === template.id && target.dayIndex === index; const name = planDayName(template, index); const label = template.days.length === 1 ? name : `${name} from plan ${template.name}`; return <Pressable key={`${template.id}:${index}`} accessibilityRole="button" accessibilityLabel={enabled ? `Select ${label}` : `${label}, no exercises`} accessibilityState={{ selected, disabled: dayDisabled, busy: enabled && refreshBlocked }} disabled={dayDisabled} onPress={() => { if (!guardRefresh()) return; launch?.dismissUnavailable(); chooseActivePlan({ templateId: template.id, dayId: planDayId(day, index), setAt: choiceStamp(Date.now(), activePlan) }); setUnavailableUid(null); setPicked(true); setPickerOpen(false) }} style={[styles.pickerDay, dayDisabled && styles.pickerDayDisabled]}><View style={styles.pickerDayCopy}><Text style={styles.pickerDayName}>{name}</Text><Text numberOfLines={1} style={styles.pickerDayMeta}>{enabled ? exerciseSummary(day.exercises.map((exercise) => exercise.name)) : 'No exercises'}</Text></View>{selected && <Icon name="check" size={16} color={colors.textStrong} />}</Pressable> })}</View>)}</ScrollView>
      </View></View>
    </Modal>
  <BottomNavigation />
  </HeaderScreen>
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, content: { flexGrow: 1, paddingHorizontal: 20, paddingBottom: CONTENT_BOTTOM },
  notice: { alignItems: 'flex-start', gap: 12, paddingVertical: 32 }, noticeTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 17 },
  muted: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 19 },
  retry: { minHeight: 44, justifyContent: 'center' }, actionText: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 13 },
  cacheRow: { alignItems: 'flex-start', gap: 4, paddingTop: 14 },
  head: { paddingTop: 44, paddingHorizontal: 20, marginHorizontal: -20, backgroundColor: colors.surface, borderBottomWidth: 1, borderColor: colors.line },
  compactHead: { paddingTop: 10 },
  summary: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  count: { color: colors.secondary, fontSize: 15, fontFamily: 'InstrumentSans_400Regular' },
  kept: { fontSize: 19, color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold' },
  longTitle: { fontSize: 26, lineHeight: 30, letterSpacing: -0.7 },
  title: { color: colors.textStrong, flexShrink: 1, fontFamily: 'InstrumentSans_700Bold', fontSize: 36, lineHeight: 44, letterSpacing: -1.6 },
  meta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'] }, state: { color: colors.text, marginTop: 2 },
  receipt: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 46, paddingHorizontal: 20, marginHorizontal: -20, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  receiptName: { flexShrink: 1, color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15 },
  receiptMeta: { flexGrow: 1, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15 },
  pendingHead: { gap: 4, paddingBottom: 30, borderBottomWidth: 0 },
  unconfirmed: { color: colors.warning },
  freeResult: { marginBottom: 32 },
  freeHead: { borderBottomWidth: 0, paddingBottom: 14, gap: 4 },
  upNext: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15, lineHeight: 22, marginBottom: 4 },
  planLine: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', gap: 4, maxWidth: '100%', minHeight: 44 }, planLineText: { color: colors.text, flexShrink: 1, fontFamily: 'InstrumentSans_500Medium', fontSize: 15 },
  planCaption: { flexShrink: 1, maxWidth: '70%' },
  captionShade: { position: 'absolute', top: -18, bottom: -18, left: -36, right: -36, opacity: 0.76, experimental_backgroundImage: `radial-gradient(ellipse closest-side, ${colors.surface} 68%, ${colors.surface}00 100%)` },
  planRow: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between', minHeight: 44 },
  // The text ends where the list's chevrons do, 6 px inside their 16 px box.
  change: { flexShrink: 0, minHeight: 44, justifyContent: 'center', paddingLeft: 12, paddingRight: 0 }, changeText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  plan: { gap: 4, marginTop: 18 }, day: { gap: 4 },
  compactPlan: { marginTop: 4 },
  record: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14, lineHeight: 21, marginBottom: 8 },
  exercise: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 48 },
  exerciseName: { flex: 1, color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 16 }, exerciseChevron: { marginRight: -4, opacity: 0.7 }, exerciseMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] },
  planPending: { height: 216 }, startPending: { height: 52 },
  planEmpty: { gap: 3, borderRadius: 14, backgroundColor: colors.surfaceRaised, paddingVertical: 14.4, paddingHorizontal: 16 }, planEmptyTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 16, lineHeight: 24 },
  planEmptyCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12.5, lineHeight: 19 },
  launchFeedback: { gap: 4 }, disabled: { opacity: 0.65 }, pressed: { opacity: 0.7 },
  dock: { gap: 6, paddingTop: 10, paddingHorizontal: 20, paddingBottom: 10 },
  dockActions: { flexDirection: 'row', gap: 8 }, skipBeside: { flexBasis: '35%', backgroundColor: 'transparent' }, dockStart: { flex: 1 },
  skip: { flexGrow: 0, flexShrink: 1, flexBasis: 136, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: 'rgba(255, 255, 255, 0.09)' }, skipText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  start: { minHeight: 54, alignItems: 'center', justifyContent: 'center', borderRadius: 11, paddingHorizontal: 16, backgroundColor: colors.primaryEnd },
  startText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 17 },
  choice: { flex: 1, minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  choiceText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 18 },
  pickerOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(13, 11, 10, 0.6)' },
  pickerDialog: { maxHeight: '88%', borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.surfaceRaised, boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.08)' },
  pickerHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, paddingHorizontal: 20, paddingTop: 20, paddingBottom: 8 },
  pickerTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 19, lineHeight: 25, letterSpacing: -0.2 },
  pickerClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginTop: -10, marginRight: -10 },
  pickerPlans: { paddingHorizontal: 20 }, pickerPlan: { paddingVertical: 8, gap: 2 },
  pickerPlanTitle: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 13, marginBottom: 4 },
  pickerDay: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, marginHorizontal: -10, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 10 },
  pickerDayDisabled: { opacity: 0.55 },
  pickerDayCopy: { flex: 1, minWidth: 0 },
  pickerDayName: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16, lineHeight: 21 },
  pickerDayMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 18 },
  skeletonHead: { paddingBottom: 18 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 54 },
  skeletonBar: { backgroundColor: colors.surfaceHigh, borderRadius: 6 },
  skeletonMuted: { backgroundColor: colors.surfaceRaised },
})
