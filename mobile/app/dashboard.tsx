import BottomNavigation, { plateRow } from '../src/BottomNavigation'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router'
import { ProfileMissingError } from '../src/profile'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'

import { TrainTimeControl, SessionTimeLine } from '../src/TimeControl'
import { TrainTimeSheet } from '../src/SessionCut'
import { TodayList, TrainLive, TrainWeek } from '../src/TrainList'
import { BottomSheet } from '../src/BottomSheet'
import { requestCut } from '../src/cutRequest'
import { savedCutShown, savedStart, spendChoice, trainChoiceLocked, trainDock, trainTarget, weightsKey } from '../src/trainFit'
import { useReadinessRuntime } from '../src/readinessRuntime'
import { buildNextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import type { CompressionProposal } from '../../src/shared/compressionRecord'
import { planDayId, planDayName } from '../../src/shared/planDay'
import { recommendationHistory, todayLaunch } from '../src/readiness'
import { showDialog } from '../src/dialog'
import type { ExerciseMetadata } from '../src/scopedRead'

import type { SavedWorkout } from '../src/history'
import { latestRecord, recordLine } from '../../src/shared/workoutMoments'
import { getGreeting, weekMeasure, weekdayLabel, workoutToday } from '../../src/shared/week'
import { offeredMinutes, pickBudget, type CutPick } from '../../src/shared/sessionCut'
import { getCappedWorkoutFinishedAt, hasRecordedDuration } from '../../src/shared/sessionDuration'
import { workoutVolume } from '../../src/shared/progress'
import { pluralize } from '../../src/lib/pluralize'
import { workoutTitle } from '../../src/lib/workoutCopy'
import { formatCompactVolume, kgStringToDisplayWeight } from '../../src/shared/weightUnits'
import { readExerciseMetadata, readHome, readTemplateBestSet, readTemplates, recordPlanSkip, saveActivePlan } from '../src/firebase'
import { activePlanDay, choiceStamp, newerActivePlan, rejectedByRules, type ActivePlan } from '../../src/shared/activePlan'
import { activePlanEpoch, publishActivePlan, useLocalActivePlan, withdrawActivePlan } from '../src/activePlanStore'
import { mergesSupersets } from '../../src/shared/nextSessionRecommendation'
import { exerciseSummary, templateStartWeight } from '../../src/shared/workoutDisplay'
import { canShowHomeSummary } from '../src/home'
import { publishStreak } from '../src/streak'
import { calcStreak } from '../../src/shared/streak'
import { readGeneration, readStateForKey, startRead, type ReadState } from '../src/scopedRead'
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

function InProgress({ startedAt }: { startedAt: number }) {
  return <Text style={[styles.meta, styles.state]}>In progress · {useElapsed(startedAt)}</Text>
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
  const [result, setResult] = useState<{ key: string; state: ReadState<HomeData> } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [now, setNow] = useState(() => new Date())
  const [templatesResult, setTemplatesResult] = useState<{ key: string; state: ReadState<TemplateData>; epoch: number; running?: boolean } | null>(null)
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
  const starter = useStarterPlan(uid ?? '', () => setTemplatesAttempt((value) => value + 1))
  const [userExercises, setUserExercises] = useState<{ uid: string; meta: Map<string, ExerciseMetadata> } | null>(null)
  const key = `home:${uid ?? ''}`
  const completion = completed ? `${completed.action}:${completed.action === 'finish' ? completed.workoutId : completed.sessionId}` : ''

  useFocusEffect(useCallback(() => {
    if (!uid) return
    setNow(new Date())
    readiness?.controller.refreshDay()
    // An account the server confirms has no profile (new, from web, or left mid-onboarding) sets one up first.
    // The redirect runs from the publish callback, which a disposed read (another tab opened meanwhile) never reaches.
    let missing = false
    return startRead(() => readHome(uid).catch((cause: unknown) => {
      missing = cause instanceof ProfileMissingError
      throw cause
    }), (state) => {
      if (missing) { router.replace('/onboarding'); return }
      if (state.status !== 'loading') revealApp()
      setResult({ key, state })
    })
  }, [uid, key, attempt, completion, readiness?.controller, router, local.epoch]))

  useFocusEffect(useCallback(() => {
    // A session not yet confirmed (a damaged draft, or none on the device offline) offers neither a start nor a plan day.
    if (!uid || (active.state.status !== 'empty' && active.state.status !== 'ready')) return
    const epoch = activePlanEpoch()
    const running = active.state.status === 'ready'
    return startRead(() => readTemplates(uid), (state) => {
      // Beside a running workout the plans only name the plan line: a fresh read renames it, a pending or failed one never blanks it, and they save nothing.
      setTemplatesResult((held) => (running && state.status !== 'ready' ? held : { key: uid, state, epoch, running }))
    })
  }, [uid, active.state.status, templatesAttempt, local.epoch]))

  const state = readStateForKey(key, result)
  const data = state.status === 'ready' ? state.data : null
  const showSummary = canShowHomeSummary(state)
  const week = useMemo(() => data && showSummary ? weekMeasure(data.workouts, now, volumeOf) : null, [data, now, showSummary])
  useEffect(() => { if (uid && data && showSummary) publishStreak(uid, calcStreak(data.workouts)) }, [uid, data, showSummary])
  const retry = () => setAttempt((value) => value + 1)
  const cacheEmpty = state.status === 'ready' && state.fromCache && data?.workouts.length === 0
  const history = data && showSummary ? data.workouts : []
  const goal = data?.profile.weeklyGoal ?? 3
  const units = data?.profile.units ?? 'kg'
  const templatesState = readStateForKey(uid ?? '', templatesResult)
  const templates = templatesState.status === 'ready' ? templatesState.data : []
  // A new account has nothing to start from a plan, so an empty workout is the main action.
  const noPlans = templatesState.status === 'ready' && !templatesState.fromCache && templates.length === 0
  const activePlan = newerActivePlan(data?.profile.activePlan, localPlan)
  const unavailable = unavailableUid !== null && unavailableUid === uid
  const saved = launch?.state.saved === true
  const target: WorkoutSelection | null = templatesState.status === 'ready' && !unavailable
    ? trainTarget(launch?.state, (selection) => selectedWorkout(templates, selection) !== null, () => activePlanDay(templates, data?.workouts ?? [], activePlan, data?.profile.createdAt ?? 0).target)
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
  const chooseActivePlan = (plan: ActivePlan) => {
    if (!uid || newerActivePlan(activePlan, plan) !== plan) return
    publishActivePlan(uid, plan)
    save(uid, plan)
  }
  // Saves the plan Train settles on (repaired from a start, no plan yet, a deleted plan or day) only from plans and workouts
  // the server confirmed, plans read after the active plan became known, and once per value.
  const confirmedPlans = templatesState.status === 'ready' && !templatesState.fromCache && templatesResult?.epoch === local.epoch && !templatesResult.running ? templatesState.data : null
  const confirmedHome = state.status === 'ready' && !state.fromCache ? state.data : null
  useEffect(() => {
    if (!uid || !confirmedPlans || !confirmedHome) return
    const { next, changed } = activePlanDay(confirmedPlans, confirmedHome.workouts, newerActivePlan(confirmedHome.profile.activePlan, localPlan), confirmedHome.profile.createdAt)
    const key = JSON.stringify([uid, next])
    if (!changed || attemptedPlansRef.current.has(key)) return
    attemptedPlansRef.current.add(key)
    publishActivePlan(uid, next)
    save(uid, next)
  }, [uid, confirmedPlans, confirmedHome, localPlan, save])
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
  // Start reloads the session before Train leaves; from the Start press until the next visit Train keeps the layout it had.
  const isFocused = useIsFocused()
  const live = { active: active.state, launch: launch?.state.status ?? 'loading', blurred: false }
  const [shown, setShown] = useState(live)
  const launchFailed = live.launch === 'retry' || live.launch === 'unavailable' || live.launch === 'corrupt'
  const handingOver = shown.launch === 'starting' && !launchFailed && (live.launch === 'starting' || live.active.status !== 'empty')
  if (!isFocused) { if (!shown.blurred) setShown({ ...shown, blurred: true }) }
  else if (shown.blurred || (!handingOver && (shown.active !== live.active || shown.launch !== live.launch))) setShown(live)
  const keptChoice = spendChoice(todayChoice, active.state.status === 'ready', isFocused && !handingOver)
  if (keptChoice !== todayChoice) setTodayChoice(keptChoice)
  const view = !isFocused || handingOver ? shown : live
  // The press, not the launch state, starts the hold: the session reloads in the same tick.
  const startWith = (request: Parameters<NonNullable<typeof launch>['start']>[0]) => { setShown({ ...live, launch: 'starting' }); void launch?.start(request) }
  const dock = trainDock(view.active.status, closure?.closure.status, view.launch)
  const canOfferStart = dock === 'start'
  const failedStart = dock === 'failed-start'
  // Start waits for recent workouts too, so the queued day does not replace the first one on screen.
  const plansPending = view.active.status === 'loading' || (canOfferStart && (templatesState.status === 'loading' || state.status === 'loading'))
  // Picking a workout means the next session matters more than the finished week.
  const weekClosed = week !== null && !plansPending && canOfferStart && !picked && week.done >= goal
  const session = view.active.status === 'ready' ? view.active.session : null
  // A workout started on another device closes the Shorten sheet; it must not come back when that workout ends.
  if (timeOpen && session) setTimeOpen(false)
  // A new account has no plans and no workouts: the way in matters more than Plans or an empty week.
  // Plans still loading count as none, so the two do not flash before the empty list arrives.
  const emptyAccount = !session && (noPlans || templatesState.status === 'loading') && history.length === 0
  // After today's workout the plan's next day is what comes next, not a second session today.
  const doneToday = !plansPending && canOfferStart && !weekClosed && chosen ? workoutToday(history, now) : null
  const doneTodaySets = doneToday?.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0) ?? 0
  const doneMinutes = doneToday && hasRecordedDuration(doneToday.startedAt, doneToday.finishedAt)
    ? Math.round((getCappedWorkoutFinishedAt(doneToday.startedAt, doneToday.finishedAt) - doneToday.startedAt) / 60_000)
    : null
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
  const planToday = (budgetMin: number | null, straight: boolean, fullSets: boolean) => {
    if (view.active.status !== 'empty' || !chosen || !target || !data || state.status !== 'ready' || state.fromCache
      || templatesState.status !== 'ready' || templatesState.fromCache) return null
    try {
      const next = buildNextSessionRecommendation(chosen.template, target.dayIndex, readinessEntry, recommendationHistory(data.workouts), Date.now(), units, {
        budgetMin, straight, fullSets, templateId: chosen.template.id, planDayId: planDayId(chosen.day, target.dayIndex),
        userExercises: userExercises?.uid === uid ? userExercises.meta : undefined,
      })
      validateTemplateLaunch(chosen.template, target.dayIndex, { items: next.launch })
      return next
    } catch { return null }
  }
  const minutesFor = (pick: CutPick, straight: boolean, fullSets: boolean) => offeredMinutes((left) => planToday(left, straight, fullSets)?.compression, pick)
  // A finish time leaves fewer minutes as the clock runs; Train follows it each minute and on return to the app.
  const clockPicked = dayChoice.pick?.kind === 'clock' && !session && isFocused && !locked
  // A locked day keeps the finish time measured at its Start.
  const pickAt = locked ? clock : Math.max(clock, now.getTime())
  useEffect(() => {
    if (!clockPicked) return
    const tick = () => setClock(Date.now())
    const timer = setInterval(tick, 60_000)
    const lifecycle = AppState.addEventListener('change', (appState) => { if (appState === 'active') tick() })
    return () => { clearInterval(timer); lifecycle.remove() }
  }, [clockPicked])
  const merges = (pick: CutPick, fullSets: boolean, at: number) => {
    const budget = pickBudget(pick, at)
    return budget !== null && mergesSupersets(planToday(budget, false, fullSets))
  }
  // Minutes the day stops offering (Full sets off after a break, a load landing late) fall back to Usual. The Supersets
  // switch counts only while it shows; with a session running Train builds no day.
  const running = view.active.status !== 'empty'
  const askedMerge = !running && merges(dayChoice.pick, dayChoice.fullSets, pickAt)
  const askedStraight = askedMerge ? dayChoice.straight : true
  // Needed to check a minutes pick, or for the open sheet.
  const minutesOffered = running || (dayChoice.pick?.kind !== 'left' && !timeOpen) ? [] : minutesFor(dayChoice.pick, askedStraight, dayChoice.fullSets)
  const kept = dayChoice.pick?.kind !== 'left' || running || minutesOffered.includes(dayChoice.pick.min)
  const choice: TodayChoice = kept ? dayChoice : { ...dayChoice, pick: null, straight: true }
  const budgetMin = pickBudget(choice.pick, pickAt)
  const passed = choice.pick?.kind === 'clock' && choice.pick.at <= pickAt
  const todayPlan = planToday(budgetMin, choice.straight, choice.fullSets)
  const cutShown = savedCutShown(launch?.state, budgetMin)
  const savedVersion = saved && launch?.state.savedExercises && chosen ? savedStart(chosen.day.exercises, launch.state.savedExercises) : undefined
  const canMerge = kept && askedMerge
  const proposalMode = (plan: typeof todayPlan, budget: number | null): CompressionProposal['mode'] => (budget === null ? 'usual' : plan?.record?.mode ?? 'usual')
  const chooseTime = (asked: CutPick, grouping: boolean, fullSets = choice.fullSets) => {
    const at = Date.now()
    const shown = merges(asked, fullSets, at) ? grouping : true
    const pick = asked?.kind === 'left' && !minutesFor(asked, shown, fullSets).includes(asked.min) ? null : asked
    const straight = pick === null ? true : grouping
    const budget = pickBudget(pick, at)
    setClock(at)
    setTodayChoice({ key: choice.key, pick, straight, fullSets, proposals: [...choice.proposals, { budgetMin: budget, mode: proposalMode(planToday(budget, straight, fullSets), budget) }].slice(-12) })
  }
  const skipToday = async () => {
    if (!uid || !chosen || !target || skipping) return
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
  // A finish time is measured again at the tap, also on a retry; a version it changed since the choice joins the proposals.
  const launchNow = () => {
    const at = Date.now()
    setClock(at)
    const budget = pickBudget(choice.pick, at)
    const plan = budget === budgetMin ? todayPlan : planToday(budget, choice.straight, choice.fullSets)
    const mode = proposalMode(plan, budget)
    const last = choice.proposals[choice.proposals.length - 1]
    const proposals = last && last.mode !== mode ? [...choice.proposals, { budgetMin: budget, mode }].slice(-12) : choice.proposals
    return { plan, launch: todayLaunch(plan, readinessEntry !== null, { budgetMin: budget, proposals }) }
  }
  const startToday = () => {
    if (skipping) return
    readiness?.controller.refreshDay()
    // A check-in from before midnight does not describe today.
    if (!chosen || !target || (readinessEntry && readinessEntry.date !== readiness?.controller.state.date)) return
    const { launch: launchToday } = launchNow()
    startWith({ kind: 'template', selection: target, snapshot: chosen.template, ...(launchToday ? { launch: launchToday } : {}) })
  }
  // Try again rebuilds the failed day's launch from the time picked now; without today's version (the device's copy) it keeps the failed one.
  const retryStart = () => {
    const failed = launch?.state.selection
    const rebuilt = !saved && failed && target && failed.templateId === target.templateId && failed.dayIndex === target.dayIndex ? launchNow() : null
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
    : session || doneToday || weekClosed ? linePlan.name : `${linePlan.name} · Day ${(target?.dayIndex ?? 0) + 1} of ${linePlan.days.length}`
  const openWorkout = () => router.dismissTo('/')
  const startEmpty = () => startWith({ kind: 'empty' })
  const openExercise = (exercise: TemplateExercise) => router.push({ pathname: '/exercises/[source]/[id]', params: { source: exercise.exerciseSource, id: exercise.exerciseId } })

  useEffect(() => { setNow(new Date()) }, [readiness?.state.date])

  useEffect(() => {
    if (launchState !== 'unavailable' || !uid) return
    setUnavailableUid(uid)
    setTemplatesAttempt((value) => value + 1)
  }, [launchState, uid])

  if (!user) return <SafeAreaView edges={['top']} style={styles.screen}><StatusBar style="light" /><Text style={styles.muted}>Restoring sign-in…</Text></SafeAreaView>

  return <SafeAreaView edges={['top']} style={styles.screen}>
    <StatusBar style="light" />
    <HistoryHeader section={active.state.status !== 'ready' ? 'Today' : undefined} />
    <ScrollView onLayout={measure('viewport')} contentContainerStyle={styles.content}>
      {state.status === 'loading' && <View style={styles.notice}><ActivityIndicator color={colors.accent} /><Text style={styles.muted}>Loading dashboard…</Text></View>}
      {state.status === 'error' && <View accessibilityRole="alert" style={styles.notice}>
        <Text style={styles.noticeTitle}>Could not load the dashboard</Text>
        <Text style={styles.muted}>Could not load data. Try again.</Text>
        <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>
      </View>}
      {data && <>
        <View style={styles.head}>
          <Text accessibilityRole="header" style={styles.title}>{plansPending ? ' ' : session ? session.label?.trim() || 'Workout' : doneToday ? workoutTitle(doneToday) : weekClosed ? 'Week done' : chosenName ?? `${getGreeting(now)}, ${data.profile.displayName}`}</Text>
          {plansPending ? <Text style={styles.meta}> </Text>
            : session ? <InProgress startedAt={session.startedAt} />
            : doneToday ? <View style={styles.done}><Icon name="check" size={15} color={colors.text} /><Text style={styles.doneText}>Done · {doneTodaySets} {pluralize(doneTodaySets, 'set', 'sets')}{doneMinutes !== null && ` · ${doneMinutes < 1 ? '< 1' : doneMinutes} min`}</Text></View>
            : today && today.breakDays !== null ? <Text style={[styles.meta, styles.state]}>{today.breakDays} days since your last workout{choice.fullSets ? '' : ' · fewer sets today'}</Text>
            : !chosen && history[0] && <Text style={styles.meta}>Last: {workoutTitle(history[0])} · {new Date(history[0].startedAt).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })}</Text>}
          {!emptyAccount && !plansPending && (session ? <Pressable accessibilityRole="button" onPress={() => router.navigate('/templates')} style={({ pressed }) => [styles.planLine, pressed && styles.pressed]}>
            <Text numberOfLines={1} style={styles.planLineText}>{planLineName}</Text><Icon name="chevron-right" size={15} />
          </Pressable> : ((canChange && canOfferStart) || planLineName !== 'Plans') && <View style={styles.planRow}>
            <Text numberOfLines={1} style={styles.planLineText}>{planLineName === 'Plans' ? '' : planLineName}</Text>
            {canChange && canOfferStart && <Pressable accessibilityRole="button" accessibilityLabel="Change workout" accessibilityState={{ disabled: locked }} disabled={locked} onPress={() => setPickerOpen(true)} style={({ pressed }) => [styles.change, (pressed || locked) && styles.pressed]}><Text style={styles.changeText}>Change</Text></Pressable>}
          </View>)}
        </View>
        {state.status === 'ready' && state.fromCache && <View accessibilityRole="alert" style={styles.cacheRow}>
          <Text style={styles.muted}>{cacheEmpty ? 'Could not confirm your saved workouts. This device has no copy to check offline.' : 'Showing data saved on this device.'}</Text>
          <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>
        </View>}
        <View onLayout={measure('plan')} style={styles.plan}>
          {week && !emptyAccount && !session && <TrainWeek week={week} goal={goal} />}
          {record && !session && <Text style={styles.record}>{recordLine(record, now, (kg) => `${kgStringToDisplayWeight(String(kg), units)} ${units}`)}</Text>}
          {doneToday && <View accessible accessibilityRole="header" style={styles.nextHead}><Text style={styles.nextLabel}>Next</Text><Text numberOfLines={1} style={styles.nextName}>{chosenName}</Text></View>}
          {plansPending ? <View style={styles.planPending} />
            : session ? <View onLayout={measure('list')}><TrainLive key={session.sessionId} session={session} units={units} space={space} onOpen={openWorkout} /></View>
            : weekClosed ? [...(week?.workouts ?? [])].reverse().map((workout) => <Pressable key={workout.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/workout/[workoutId]', params: { workoutId: workout.id, from: 'train' } })} style={styles.exercise}>
              <Text numberOfLines={1} style={styles.exerciseName}>{weekdayLabel(workout.startedAt)} · {workoutTitle(workout)}</Text>
              <Text style={styles.exerciseMeta}>{formatCompactVolume(volumeOf(workout), units)}</Text>
              <View style={styles.exerciseChevron}><Icon name="chevron-right" size={16} /></View>
            </Pressable>)
            // Without today's version (plans or workouts from the device's copy) the day stands as written.
            : chosen ? <View onLayout={measure('list')}><TodayList key={choiceKey} exercises={chosen.day.exercises} today={today} saved={savedVersion?.blocks} weightOf={savedVersion && chosen ? (exercise) => savedVersion.weights[chosen.day.exercises.indexOf(exercise)] ?? startWeightOf(exercise) : startWeightOf} units={units} quiet={doneToday !== null} space={space} onOpen={openExercise} /></View>
            : canOfferStart && !savedMissing && <View style={styles.planEmpty}><Text style={styles.planEmptyTitle}>{templatesState.status === 'loading' ? 'Loading plans…' : templatesState.status === 'error' ? 'Plans unavailable' : unavailable ? 'Workout no longer available' : templatesState.fromCache && templates.length === 0 ? 'Could not confirm saved plans' : templates.length === 0 ? 'No plans yet' : 'No workouts in your plans'}</Text><Text style={styles.planEmptyCopy}>{unavailable ? 'Choose another workout before starting.' : noPlans ? 'Paste the plan from your notes, start from ours, or build your own.' : 'You can still start an empty workout.'}</Text></View>}
          {canOfferStart && templatesState.status === 'error' && <Pressable accessibilityRole="button" onPress={() => setTemplatesAttempt((value) => value + 1)} style={styles.retry}><Text style={styles.actionText}>Retry plans</Text></Pressable>}
          {canOfferStart && templatesState.status === 'ready' && templatesState.fromCache && <Text style={styles.planEmptyCopy}>Showing plans saved on this device. Starting requires a connection.</Text>}
          {canOfferStart && launchState === 'loading' && <Text style={styles.planEmptyCopy}>Checking workout start…</Text>}
        </View>
      </>}
    </ScrollView>
    {/* The docks keep their place above the tab bar whether it shows or not. */}
    <View>
    {data && session && <View accessibilityLabel="Active workout" style={[plateRow, styles.dock]}>
      <View style={styles.dockActions}>
        <SessionTimeLine chip session={session} userExercises={userExercises?.uid === uid ? userExercises.meta : undefined} onOpen={() => { requestCut(session.sessionId); openWorkout() }} />
        <Pressable accessibilityRole="button" onPress={openWorkout} style={({ pressed }) => [styles.start, styles.dockStart, pressed && styles.pressed]}><Text numberOfLines={1} style={styles.startText}>Return to workout</Text></Pressable>
      </View>
    </View>}
    {data && (canOfferStart || plansPending || failedStart) && <View accessibilityLabel="Start" style={[plateRow, styles.dock]}>
      {(canOfferStart || failedStart) && (launchState === 'retry' || launchState === 'corrupt') && <View accessibilityRole="alert" style={styles.launchFeedback}><Text style={styles.planEmptyCopy}>{launch?.state.message ?? 'Could not start workout.'}</Text>{launchState === 'retry' && <Pressable accessibilityRole="button" onPress={retryStart} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>}</View>}
      <View style={styles.dockActions}>
        {plansPending ? <View style={styles.startPending} /> : failedStart ? starting && <View style={[styles.start, styles.dockStart, styles.disabled]}><Text numberOfLines={1} style={styles.startText}>Starting…</Text></View> : chosen ? <>
          {today && cutShown && <TrainTimeControl today={today} budgetMin={budgetMin} passed={passed} disabled={locked} onOpen={() => setTimeOpen(true)} />}
          {today && budgetMin !== null && !today.compression.fits && <Pressable accessibilityRole="button" disabled={skipping || locked} onPress={() => void skipToday()} style={[styles.skip, styles.skipBeside, (skipping || locked) && styles.disabled]}><Text numberOfLines={1} style={styles.skipText}>{skipping ? 'Skipping…' : 'Skip today'}</Text></Pressable>}
          <Pressable accessibilityRole="button" disabled={starting || launchState !== 'ready'} onPress={startToday} style={[styles.start, styles.dockStart, (starting || launchState !== 'ready') && styles.disabled]}><Text numberOfLines={1} style={styles.startText}>{starting ? 'Starting…' : `Start ${chosenName}`}</Text></Pressable>
        </>
          : noPlans ? <View style={styles.firstPlan}>
            <Pressable accessibilityRole="button" onPress={() => setPasting(true)} style={styles.start}><Text style={styles.startText}>Paste a plan</Text></Pressable>
            <View style={styles.firstPlanRow}>
              <Pressable accessibilityRole="button" disabled={starter.saving} onPress={() => void starter.create()} style={[styles.skip, styles.firstPlanQuiet, starter.saving && styles.disabled]}><Text style={[styles.skipText, styles.firstPlanText]}>{starter.saving ? 'Adding…' : 'Use the starter plan'}</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => router.navigate({ pathname: '/templates/new', params: { returnTo: 'dashboard' } })} style={[styles.skip, styles.firstPlanQuiet]}><Text style={[styles.skipText, styles.firstPlanText]}>Build a plan</Text></Pressable>
            </View>
            {starter.error && <Text accessibilityRole="alert" style={styles.planEmptyCopy}>{starter.error}</Text>}
          </View>
          : <Pressable accessibilityRole="button" disabled={!canStartEmpty} onPress={startEmpty} style={[styles.start, styles.dockStart, !canStartEmpty && styles.disabled]}><Text style={styles.startText}>{starting ? 'Starting…' : 'Start empty workout'}</Text></Pressable>}
      </View>
      {!plansPending && !failedStart && noPlans && <View style={styles.choices}>
        <Pressable accessibilityRole="button" disabled={!canStartEmpty} onPress={startEmpty} style={[styles.choice, !canStartEmpty && styles.disabled]}><Text style={styles.choiceText}>Start empty workout</Text></Pressable>
      </View>}
    </View>}
    </View>
    {timeOpen && !locked && today && chosen && <BottomSheet title="Shorten" onClose={() => setTimeOpen(false)}>{(close) => <TrainTimeSheet today={today} plannedSets={plannedSets} pick={choice.pick} minutesOffered={kept || askedStraight ? minutesOffered : minutesFor(null, true, choice.fullSets)} budgetMin={budgetMin} passed={passed}
      grouped={!choice.straight} canMerge={canMerge} fullSets={choice.fullSets} startLabel={starting ? 'Starting…' : `Start ${chosenName}`} startDisabled={starting || launchState !== 'ready'}
      preview={<TodayList exercises={chosen.day.exercises} today={today} weightOf={startWeightOf} units={units} />}
      onPick={(pick) => chooseTime(pick, choice.straight)} onGrouped={(grouped) => chooseTime(choice.pick, !grouped)} onFullSets={(fullSets) => chooseTime(choice.pick, choice.straight, fullSets)}
      onSkip={() => void skipToday()} onStart={startToday} close={close} />}</BottomSheet>}
    {pasting && uid && <PastePlanSheet uid={uid} returnTo="dashboard" onClose={() => setPasting(false)} />}
    <Modal animationType="fade" transparent visible={pickerOpen && canOfferStart && templatesState.status === 'ready'} onRequestClose={() => setPickerOpen(false)}>
      <View style={styles.pickerOverlay}><View accessibilityLabel="Choose a workout" style={styles.pickerDialog}>
        <View style={styles.pickerHead}><Text accessibilityRole="header" style={styles.pickerTitle}>Choose a workout</Text><Pressable accessibilityRole="button" accessibilityLabel="Close workout picker" onPress={() => setPickerOpen(false)} style={styles.pickerClose}><Icon name="close" size={18} color={colors.muted} /></Pressable></View>
        <ScrollView style={styles.pickerPlans} contentContainerStyle={{ paddingBottom: Math.max(20, insets.bottom) }}><View style={styles.pickerPlan}><Pressable accessibilityRole="button" disabled={!canStartEmpty} onPress={() => { setPickerOpen(false); startEmpty() }} style={[styles.pickerDay, !canStartEmpty && styles.pickerDayDisabled]}><View style={styles.pickerDayCopy}><Text style={styles.pickerDayName}>Empty workout</Text></View></Pressable></View>{templates.map((template) => <View key={template.id} style={styles.pickerPlan}>{template.days.length > 1 && <Text accessibilityRole="header" style={styles.pickerPlanTitle}>{template.name}</Text>}{template.days.map((day, index) => { const enabled = day.exercises.length > 0; const selected = target?.templateId === template.id && target.dayIndex === index; const name = planDayName(template, index); const label = template.days.length === 1 ? name : `${name} from plan ${template.name}`; return <Pressable key={`${template.id}:${index}`} accessibilityRole="button" accessibilityLabel={enabled ? `Select ${label}` : `${label}, no exercises`} accessibilityState={{ selected, disabled: !enabled }} disabled={!enabled} onPress={() => { launch?.dismissUnavailable(); chooseActivePlan({ templateId: template.id, dayId: planDayId(day, index), setAt: choiceStamp(Date.now(), activePlan) }); setUnavailableUid(null); setPicked(true); setPickerOpen(false) }} style={[styles.pickerDay, !enabled && styles.pickerDayDisabled]}><View style={styles.pickerDayCopy}><Text style={styles.pickerDayName}>{name}</Text><Text numberOfLines={1} style={styles.pickerDayMeta}>{enabled ? exerciseSummary(day.exercises.map((exercise) => exercise.name)) : 'No exercises'}</Text></View>{selected && <Icon name="check" size={16} color={colors.textStrong} />}</Pressable> })}</View>)}</ScrollView>
      </View></View>
    </Modal>
  <BottomNavigation />
  </SafeAreaView>
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, content: { flexGrow: 1, paddingTop: 26.4, paddingHorizontal: 16, paddingBottom: CONTENT_BOTTOM },
  notice: { alignItems: 'flex-start', gap: 12, paddingVertical: 32 }, noticeTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 17 },
  muted: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 19 },
  retry: { minHeight: 44, justifyContent: 'center' }, actionText: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 13 },
  cacheRow: { alignItems: 'flex-start', gap: 4, paddingTop: 14 },
  head: { paddingTop: 8 },
  title: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 36, lineHeight: 40, letterSpacing: -1 },
  meta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 21, fontVariant: ['tabular-nums'] }, state: { color: colors.text, marginTop: 2 },
  done: { alignItems: 'center', flexDirection: 'row', gap: 6, marginTop: 4 }, doneText: { color: colors.textStrong, flexShrink: 1, fontFamily: 'InstrumentSans_400Regular', fontSize: 15, lineHeight: 22.5 },
  planLine: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', gap: 4, maxWidth: '100%', minHeight: 44, marginTop: -4, marginBottom: -8 }, planLineText: { color: colors.text, flexShrink: 1, fontFamily: 'InstrumentSans_500Medium', fontSize: 15 },
  planRow: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between', minHeight: 44, marginTop: -4, marginBottom: -8 },
  // The text ends where the list's chevrons do, 6 px inside their 16 px box.
  change: { flexShrink: 0, minHeight: 44, justifyContent: 'center', paddingLeft: 12, paddingRight: 6 }, changeText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  plan: { gap: 4, marginTop: 18 },
  record: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14, lineHeight: 21, marginBottom: 8 },
  nextHead: { alignItems: 'baseline', flexDirection: 'row', gap: 10, marginTop: 12 }, nextLabel: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 16, lineHeight: 24 }, nextName: { color: colors.text, flexShrink: 1, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16, lineHeight: 24 },
  exercise: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 48 },
  exerciseName: { flex: 1, color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 16 }, exerciseChevron: { marginRight: -4, opacity: 0.7 }, exerciseMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] },
  planPending: { height: 216 }, startPending: { height: 52 },
  planEmpty: { gap: 3, borderRadius: 14, backgroundColor: colors.surfaceRaised, paddingVertical: 14.4, paddingHorizontal: 16 }, planEmptyTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 16, lineHeight: 24 },
  planEmptyCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12.5, lineHeight: 19 },
  launchFeedback: { gap: 4 }, disabled: { opacity: 0.65 }, pressed: { opacity: 0.7 },
  dock: { gap: 6, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 12 },
  dockActions: { flexDirection: 'row', gap: 8 }, skipBeside: { flexBasis: 'auto', paddingHorizontal: 14 }, dockStart: { flex: 1 }, firstPlan: { flex: 1, gap: 8 }, firstPlanRow: { flexDirection: 'row', gap: 8 }, firstPlanQuiet: { flexGrow: 1, flexBasis: 0 }, firstPlanText: { fontSize: 15 },
  skip: { flexGrow: 0, flexShrink: 1, flexBasis: 136, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: 'rgba(255, 255, 255, 0.09)' }, skipText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  start: { height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 10, paddingHorizontal: 16, backgroundColor: colors.primaryEnd }, startText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  choices: { flexDirection: 'row', gap: 8 }, choice: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center' }, choiceText: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 14 },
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
})
