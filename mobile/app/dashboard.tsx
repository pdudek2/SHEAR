import BottomNavigation, { plateRow } from '../src/BottomNavigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { StatusBar } from 'expo-status-bar'
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router'
import { ProfileMissingError } from '../src/profile'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'

import { RoughDay, TrainTime } from '../src/TrainToday'
import { useReadinessRuntime } from '../src/readinessRuntime'
import { buildNextSessionRecommendation, type NextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import type { CompressionProposal } from '../../src/shared/compressionRecord'
import { planDayId, planDayName } from '../../src/shared/planDay'
import { recommendationHistory, todayLaunch } from '../src/readiness'
import { showDialog } from '../src/dialog'
import type { ExerciseMetadata } from '../src/scopedRead'

import { TrainCoverMedia } from '../src/TrainCoverMedia'
import { deriveWorkout } from '../src/history'
import { latestRecord, recordLine } from '../../src/shared/workoutMoments'
import { weekdayLabel, workoutToday } from '../../src/shared/week'
import { pluralize } from '../../src/lib/pluralize'
import { weekCountLabel, workoutTitle } from '../../src/lib/workoutCopy'
import { formatCompactVolume, kgStringToDisplayWeight } from '../../src/shared/weightUnits'
import { workoutCover } from '../../src/shared/workoutCover'
import { readExerciseMetadata, readHome, readTemplateBestSet, readTemplates, recordPlanSkip, saveActivePlan } from '../src/firebase'
import { activePlanDay, choiceStamp, newerActivePlan, rejectedByRules, type ActivePlan } from '../../src/shared/activePlan'
import { activePlanEpoch, publishActivePlan, useLocalActivePlan, withdrawActivePlan } from '../src/activePlanStore'
import { mergesSupersets } from '../../src/shared/nextSessionRecommendation'
import { exerciseSummary, templateStartWeight } from '../../src/shared/workoutDisplay'
import { canShowHomeSummary, deriveHome, getGreeting } from '../src/home'
import { publishStreak } from '../src/streak'
import { calcStreak } from '../../src/shared/streak'
import { readStateForKey, startRead, type ReadState } from '../src/scopedRead'
import { useActiveRuntime, useAuthRuntime, useOptionalClosureRuntime } from '../src/runtime'
import { ResumeButton } from '../src/ActiveWorkoutReturnBar'
import HistoryHeader from '../src/HistoryHeader'
import { useOptionalLaunchRuntime } from '../src/launchRuntime'
import { selectedWorkout, validateTemplateLaunch, type BestSet, type TemplateExercise, type WorkoutSelection, type WorkoutTemplate } from '../src/workoutLaunch'
import { colors, primaryGradient } from '../src/theme'
import { Icon } from '../src/icons'
import { PastePlanSheet } from '../src/PastePlanSheet'
import { useStarterPlan } from '../src/useStarterPlan'
import { revealApp } from '../src/splash'

type HomeData = Awaited<ReturnType<typeof readHome>>['data']
type TemplateData = WorkoutTemplate[]
// The time chosen today belongs to the day on screen; another day starts from Usual.
type TodayChoice = { key: string; budgetMin: number | null; straight: boolean; fullSets: boolean; proposals: CompressionProposal[] }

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
  const [templatesResult, setTemplatesResult] = useState<{ key: string; state: ReadState<TemplateData>; epoch: number } | null>(null)
  const [templatesAttempt, setTemplatesAttempt] = useState(0)
  const [startBest, setStartBest] = useState<{ day: WorkoutTemplate['days'][number]; best: Map<string, BestSet | null> } | null>(null)
  // A start that found the day changed waits for another choice.
  const [unavailableUid, setUnavailableUid] = useState<string | null>(null)
  // A choice or a new plan shows at once; the profile read catches up once the queued write lands.
  const local = useLocalActivePlan()
  const localPlan = uid && local.uid === uid ? local.plan : null
  const attemptedPlansRef = useRef(new Set<string>())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerDraft, setPickerDraft] = useState<WorkoutSelection | null>(null)
  const insets = useSafeAreaInsets()
  const [picked, setPicked] = useState(false)
  const [weekOpen, setWeekOpen] = useState(false)
  const [todayChoice, setTodayChoice] = useState<TodayChoice | null>(null)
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
  }, [uid, key, attempt, completion, readiness?.controller, router]))

  useFocusEffect(useCallback(() => {
    if (!uid || active.state.status !== 'empty') return
    const epoch = activePlanEpoch()
    return startRead(() => readTemplates(uid), (state) => {
      setTemplatesResult({ key: uid, state, epoch })
    })
  }, [uid, active.state.status, templatesAttempt]))

  const state = readStateForKey(key, result)
  const data = state.status === 'ready' ? state.data : null
  const showSummary = canShowHomeSummary(state)
  const summary = useMemo(() => data && showSummary ? deriveHome(data.workouts, now) : null, [data, now, showSummary])
  useEffect(() => { if (uid && data && showSummary) publishStreak(uid, calcStreak(data.workouts)) }, [uid, data, showSummary])
  const retry = () => setAttempt((value) => value + 1)
  const cacheEmpty = state.status === 'ready' && state.fromCache && data?.workouts.length === 0
  const recent = summary?.recent ?? []
  const goal = data?.profile.weeklyGoal ?? 3
  const units = data?.profile.units ?? 'kg'
  const templatesState = readStateForKey(uid ?? '', templatesResult)
  const templates = templatesState.status === 'ready' ? templatesState.data : []
  const pickerDraftPlan = pickerDraft ? templates.find((template) => template.id === pickerDraft.templateId) : undefined
  const pickerDraftName = pickerDraft && pickerDraftPlan?.days[pickerDraft.dayIndex] ? planDayName(pickerDraftPlan, pickerDraft.dayIndex) : null
  // A new account has nothing to start from a plan, so an empty workout is the main action.
  const noPlans = templatesState.status === 'ready' && !templatesState.fromCache && templates.length === 0
  const activePlan = newerActivePlan(data?.profile.activePlan, localPlan)
  const unavailable = unavailableUid !== null && unavailableUid === uid
  const target: WorkoutSelection | null = templatesState.status === 'ready' && !unavailable
    ? activePlanDay(templates, data?.workouts ?? [], activePlan, data?.profile.createdAt ?? 0).target
    : null
  const chosen = selectedWorkout(templates, target)
  const chosenName = chosen && target ? planDayName(chosen.template, target.dayIndex) : null
  const save = useCallback((signedIn: string, plan: ActivePlan | null) => {
    void saveActivePlan(signedIn, plan).catch((error: unknown) => {
      // The rules keep a newer choice: drop ours if it is still the one shown, and read the profile and plans again.
      if (!rejectedByRules(error)) return
      withdrawActivePlan(signedIn, plan)
      setAttempt((value) => value + 1)
      setTemplatesAttempt((value) => value + 1)
    })
  }, [])
  const chooseActivePlan = (plan: ActivePlan) => {
    if (!uid || newerActivePlan(activePlan, plan) !== plan) return
    publishActivePlan(uid, plan)
    save(uid, plan)
  }
  // Saves the plan Train settles on (repaired from a start, no plan yet, a deleted plan or day) only from plans and workouts
  // the server confirmed, plans read after the active plan became known, and once per value.
  const confirmedPlans = templatesState.status === 'ready' && !templatesState.fromCache && templatesResult?.epoch === local.epoch ? templatesState.data : null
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
  const chosenTemplate = chosen?.template
  const chosenDay = chosen?.day
  useEffect(() => {
    if (!uid || !chosenTemplate || !chosenDay) return
    let current = true
    void Promise.all(chosenDay.exercises.map(async ({ exerciseId, exerciseSource }) => (
      [`${exerciseSource}:${exerciseId}`, await readTemplateBestSet(uid, exerciseId, exerciseSource).catch(() => null)] as const
    ))).then((entries) => { if (current) setStartBest({ day: chosenDay, best: new Map(entries) }) })
    return () => { current = false }
  }, [uid, chosenTemplate, chosenDay])
  const chosenBest = startBest?.day === chosenDay ? startBest?.best : null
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
  const view = !isFocused || handingOver ? shown : live
  // The press, not the launch state, starts the hold: the session reloads in the same tick.
  const startWith = (request: Parameters<NonNullable<typeof launch>['start']>[0]) => { setShown({ ...live, launch: 'starting' }); void launch?.start(request) }
  const canOfferStart = view.active.status === 'empty' && closure?.closure.status === 'ready'
  // Start waits for recent workouts too, so the queued day does not replace the first one on screen.
  const plansPending = view.active.status === 'loading' || (canOfferStart && (templatesState.status === 'loading' || state.status === 'loading'))
  // Picking a workout means the next session matters more than the finished week.
  const weekClosed = Boolean(summary) && !plansPending && canOfferStart && !picked && (summary?.weeklyDone ?? 0) >= goal
  // After today's workout the plan's next day is what comes next, not a second session today.
  // A new account has no plans and no workouts: the way in matters more than Plans or an empty week.
  // Plans still loading (or never read beside a running workout) count as none, so the two do not flash.
  const emptyAccount = (noPlans || templatesState.status === 'loading') && recent.length === 0
  const doneToday = !plansPending && canOfferStart && !weekClosed && chosen ? workoutToday(recent, now) : null
  const doneTodaySets = doneToday?.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0) ?? 0
  const coverName = view.active.status === 'ready' ? workoutCover(view.active.session.label) : weekClosed ? 'week' : workoutCover(chosen?.day.name ?? chosen?.template.name)
  const record = data ? latestRecord(data.workouts, now.getTime()) : null
  const launchState = view.launch
  const starting = launchState === 'starting'
  const readinessEntry = readiness?.state.status === 'ready' ? readiness.state.entry : null
  useEffect(() => {
    if (!uid) return
    let current = true
    void readExerciseMetadata(uid).then(({ data: list }) => { if (current) setUserExercises({ uid, meta: new Map(list.map((exercise) => [`user:${exercise.id}`, exercise])) }) }, () => {})
    return () => { current = false }
  }, [uid])
  const choiceKey = chosen && target ? `${chosen.template.id}:${target.dayIndex}` : ''
  const choice: TodayChoice = todayChoice?.key === choiceKey ? todayChoice : { key: choiceKey, budgetMin: null, straight: true, fullSets: false, proposals: [] }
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
  const todayPlan = planToday(choice.budgetMin, choice.straight, choice.fullSets)
  const canMerge = choice.budgetMin !== null && mergesSupersets(planToday(choice.budgetMin, false, choice.fullSets))
  const launchToday = todayLaunch(todayPlan, readinessEntry !== null, choice)
  const chooseTime = (budgetMin: number | null, straight: boolean, fullSets = choice.fullSets) => {
    const mode: CompressionProposal['mode'] = budgetMin === null ? 'usual' : planToday(budgetMin, straight, fullSets)?.record?.mode ?? 'usual'
    setTodayChoice({ key: choice.key, budgetMin, straight, fullSets, proposals: [...choice.proposals, { budgetMin, mode }].slice(-12) })
  }
  const skipToday = async () => {
    if (!uid || !chosen || !target || skipping) return
    const { key } = choice
    setSkipping(true)
    try {
      await recordPlanSkip(uid, chosen.template.id, planDayId(chosen.day, target.dayIndex))
      setTodayChoice({ key, budgetMin: null, straight: true, fullSets: false, proposals: [] })
      showDialog('Skipped today', `${chosenName} stays next.`)
    } catch {
      showDialog('Could not skip today', 'Try again.')
    } finally { setSkipping(false) }
  }
  const startToday = () => {
    readiness?.controller.refreshDay()
    // A check-in from before midnight does not describe today.
    if (!chosen || !target || (readinessEntry && readinessEntry.date !== readiness?.controller.state.date)) return
    startWith({ kind: 'template', selection: target, snapshot: chosen.template, ...(launchToday ? { launch: launchToday } : {}) })
  }

  // Today's choices belong to a plan day on screen, not to a closed week.
  const today = canOfferStart && chosen ? todayPlan : null
  const openExercise = (exercise: TemplateExercise) => router.push({ pathname: '/exercises/[source]/[id]', params: { source: exercise.exerciseSource, id: exercise.exerciseId } })

  useEffect(() => { setNow(new Date()) }, [readiness?.state.date])

  useEffect(() => {
    if (launchState !== 'unavailable' || !uid) return
    setUnavailableUid(uid)
    setTemplatesAttempt((value) => value + 1)
  }, [launchState, uid])

  const trainLinks = <View style={styles.links}>
      {!emptyAccount && <Pressable accessibilityRole="button" onPress={() => router.navigate('/templates')} style={styles.link}><Text style={styles.linkText}>Plans</Text></Pressable>}
      {canOfferStart && templatesState.status === 'ready' && templates.some((template) => template.days.some((day) => day.exercises.length > 0)) && <Pressable accessibilityRole="button" disabled={starting} onPress={() => { setPickerDraft(target); setPickerOpen(true) }} style={styles.link}><Text style={styles.linkText}>Change workout</Text></Pressable>}
      {canOfferStart && <Pressable accessibilityRole="button" disabled={starting || (launchState !== 'ready' && launchState !== 'unavailable')} onPress={() => startWith({ kind: 'empty' })} style={styles.link}><Text style={styles.linkText}>{noPlans ? 'Start empty workout' : 'Empty workout'}</Text></Pressable>}
    </View>

  if (!user) return <SafeAreaView edges={['top']} style={styles.screen}><StatusBar style="light" /><Text style={styles.muted}>Restoring sign-in…</Text></SafeAreaView>

  return <SafeAreaView edges={['top']} style={styles.screen}>
    <StatusBar style="light" />
    <HistoryHeader />
    <ScrollView contentContainerStyle={styles.content}>
      {state.status === 'loading' && <View style={styles.notice}><ActivityIndicator color={colors.accent} /><Text style={styles.muted}>Loading dashboard…</Text></View>}
      {state.status === 'error' && <View accessibilityRole="alert" style={styles.notice}>
        <Text style={styles.noticeTitle}>Could not load the dashboard</Text>
        <Text style={styles.muted}>Could not load data. Try again.</Text>
        <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>
      </View>}
      {data && <>
        <View style={styles.cover}>
          {!plansPending && <TrainCoverMedia key={coverName} cover={coverName} />}
          <View pointerEvents="none" style={styles.coverFade} />
          <View style={styles.coverCopy}>
            <Text style={styles.coverMeta}>{now.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })}{doneToday ? ' · Up next' : ''}</Text>
            <Text accessibilityRole="header" style={styles.coverTitle}>{plansPending ? ' ' : view.active.status === 'ready' ? view.active.session.label?.trim() || 'Workout' : weekClosed ? 'Week done' : chosenName ?? `${getGreeting(now)}, ${data.profile.displayName}`}</Text>
            {plansPending ? <Text style={styles.coverMeta}> </Text> : weekClosed ? <Text style={styles.coverMeta}>{weekCountLabel(summary?.weeklyDone ?? 0, goal)} {pluralize(summary?.weeklyDone ?? 0, 'workout', 'workouts')} · {formatCompactVolume(summary?.weeklyVolume ?? 0, units)}</Text> : chosen ? chosen.template.days.length > 1 && <Text style={styles.coverMeta}>{chosen.template.name} · Day {(target?.dayIndex ?? 0) + 1} of {chosen.template.days.length}</Text>
              : view.active.status === 'empty' && recent[0] && <Text style={styles.coverMeta}>Last: {workoutTitle(recent[0])} · {new Date(recent[0].startedAt).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })}</Text>}
            {doneToday && <View style={styles.doneToday}><Icon name="check" size={14} color={colors.muted} /><Text style={styles.doneTodayText}>Done today: {workoutTitle(doneToday)} · {doneTodaySets} {pluralize(doneTodaySets, 'set', 'sets')}</Text></View>}
          </View>
          {record && <View pointerEvents="none" style={styles.coverSeam} />}
        </View>
        {state.status === 'ready' && state.fromCache && <View accessibilityRole="alert" style={styles.cacheRow}>
          <Text style={styles.muted}>{cacheEmpty ? 'Could not confirm your saved workouts. This device has no copy to check offline.' : 'Showing data saved on this device.'}</Text>
          <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>
        </View>}
        {today && chosen && <View accessibilityLabel="Today" style={styles.today}>
          <TrainTime today={today} plannedSets={chosen.day.exercises.reduce((sum, exercise) => sum + exercise.sets, 0)}
            budgetMin={choice.budgetMin} straight={choice.straight} canMerge={canMerge} fullSets={choice.fullSets}
            onBudget={(budgetMin) => chooseTime(budgetMin, budgetMin === null ? true : choice.straight)} onStraight={(straight) => chooseTime(choice.budgetMin, straight)}
            onFullSets={(fullSets) => chooseTime(choice.budgetMin, choice.straight, fullSets)} />
        </View>}
        <View style={styles.plan}>
          {record && <Text style={styles.record}>{recordLine(record, now, (kg) => `${kgStringToDisplayWeight(String(kg), units)} ${units}`)}</Text>}
          {plansPending && <View style={styles.planPending} />}
          {weekClosed && [...(summary?.weekly ?? [])].reverse().map((workout) => <Pressable key={workout.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/workout/[workoutId]', params: { workoutId: workout.id, from: 'train' } })} style={styles.exercise}>
            <Text numberOfLines={1} style={styles.exerciseName}>{weekdayLabel(workout.startedAt)} · {workoutTitle(workout)}</Text>
            <Text style={styles.exerciseMeta}>{formatCompactVolume(deriveWorkout(workout, new Map()).totalVolume, units)}</Text>
            <Icon name="chevron-right" size={16} />
          </Pressable>)}
          {!weekClosed && chosen && todayPlan && (todayPlan.record || readinessEntry) ? <TodayExercises today={todayPlan} exercises={chosen.day.exercises} startWeightOf={startWeightOf} units={units} onOpen={openExercise} />
            : !weekClosed && chosen && chosen.day.exercises.map((exercise, index) => <Pressable key={`${exercise.exerciseSource}:${exercise.exerciseId}:${index}`} accessibilityRole="button" onPress={() => openExercise(exercise)} style={styles.exercise}>
            <Text numberOfLines={1} style={styles.exerciseName}>{exercise.name}</Text>
            <Text style={styles.exerciseMeta}>{exercise.sets} × {exercise.targetReps}{startWeightOf(exercise) > 0 && <> · <Text style={styles.exerciseWeight}>{kgStringToDisplayWeight(String(startWeightOf(exercise)), units)} {units}</Text></>}</Text>
            <Icon name="chevron-right" size={16} />
          </Pressable>)}
          {canOfferStart && !chosen && !plansPending && <View style={styles.planEmpty}><Text style={styles.planEmptyTitle}>{templatesState.status === 'loading' ? 'Loading plans…' : templatesState.status === 'error' ? 'Plans unavailable' : unavailable ? 'Workout no longer available' : templatesState.fromCache && templates.length === 0 ? 'Could not confirm saved plans' : templates.length === 0 ? 'No plans yet' : 'No workouts in your plans'}</Text><Text style={styles.planEmptyCopy}>{unavailable ? 'Choose another workout before starting.' : noPlans ? 'Paste the plan from your notes, start from ours, or build your own.' : 'You can still start an empty workout.'}</Text></View>}
          {canOfferStart && templatesState.status === 'error' && <Pressable accessibilityRole="button" onPress={() => setTemplatesAttempt((value) => value + 1)} style={styles.retry}><Text style={styles.actionText}>Retry plans</Text></Pressable>}
          {canOfferStart && templatesState.status === 'ready' && templatesState.fromCache && <Text style={styles.planEmptyCopy}>Showing plans saved on this device. Starting requires a connection.</Text>}
        </View>
        {/* Without a plan day the line has nothing to ease. */}
        {/* Easing the day overrides Full sets, which would otherwise keep every planned set. */}
        {today && chosen && readiness && <RoughDay state={readiness.state} controller={readiness.controller} rough={today.tone === 'low'} onEase={() => { if (choice.fullSets) chooseTime(choice.budgetMin, choice.straight, false) }} />}
        {trainLinks}
        {canOfferStart && <View>
            {launchState === 'loading' && <Text style={styles.planEmptyCopy}>Checking workout start…</Text>}
            {(launchState === 'retry' || launchState === 'unavailable' || launchState === 'corrupt') && <View accessibilityRole="alert" style={styles.launchFeedback}><Text style={styles.planEmptyCopy}>{launch?.state.message ?? 'Could not start workout.'}</Text>{launchState !== 'corrupt' && <Pressable accessibilityRole="button" onPress={() => { if (launchState === 'unavailable') { launch?.dismissUnavailable(); setUnavailableUid(uid); setTemplatesAttempt((value) => value + 1) } else void launch?.retry() }} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>}</View>}
        </View>}
        {showSummary && summary && !emptyAccount && <View style={styles.week}>
          <View style={styles.weekHead}><Text accessibilityRole="header" style={styles.weekTitle}>This week</Text><Text style={styles.weekMeta}>{weekCountLabel(summary.weeklyDone, goal)}{summary.weeklyVolume > 0 ? ` · ${formatCompactVolume(summary.weeklyVolume, units)}` : ''}</Text></View>
          <View accessibilityLabel="Days of the current week" style={styles.days}>{summary.days.map((day) => <View key={day.label} style={[styles.day, day.workouts > 0 && styles.dayDone, day.isToday && styles.dayToday]}><Text style={[styles.dayLabel, (day.workouts > 0 || day.isToday) && styles.dayLabelOn]}>{day.label.charAt(0)}</Text></View>)}</View>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: weekOpen }} onPress={() => setWeekOpen((open) => !open)} style={styles.weekLink}><Text style={styles.weekLinkText}>Week details</Text><Icon name={weekOpen ? 'chevron-up' : 'chevron-down'} size={14} color={colors.text} /></Pressable>
          {weekOpen && <View style={styles.signals}>{[
            ['Schedule', `${summary.activeDays}/7 days`, `${summary.sessionsDelta > 0 ? '+' : ''}${summary.sessionsDelta === 0 ? 'No change' : summary.sessionsDelta} compared with last week`],
            ['Strong day', summary.peakDay?.volume ? summary.peakDay.label : 'None', summary.peakDay?.volume ? `${formatCompactVolume(summary.peakDay.volume, units)} • ${summary.peakDay.sets} ${pluralize(summary.peakDay.sets, 'set', 'sets')}` : 'No workouts this week'],
            ['Average session', summary.averageMinutes ? `${summary.averageMinutes} min` : '—', summary.averageVolume ? `${formatCompactVolume(summary.averageVolume, units)} per workout` : 'No average this week'],
            ['Volume', formatCompactVolume(summary.weeklyVolume, units), summary.volumeDelta === null ? 'No change data yet' : `${summary.volumeDelta >= 0 ? '+' : ''}${summary.volumeDelta}% vs last week`],
          ].map(([label, value, copy]) => <View key={label} style={styles.signal}><Text style={styles.signalLabel}>{label}</Text><Text style={styles.signalValue}>{value}</Text><Text style={styles.signalCopy}>{copy}</Text></View>)}</View>}
        </View>}
      </>}
    </ScrollView>
    {/* The docks keep their place above the tab bar whether it shows or not. */}
    <View>
    {data && view.active.status === 'ready' && <View style={[plateRow, styles.dock]}><ResumeButton /></View>}
    {data && (canOfferStart || plansPending) && <View accessibilityLabel="Start" style={[plateRow, styles.dock]}>
      <View style={styles.dockActions}>
        {plansPending ? <View style={styles.startPending} /> : chosen ? <>
          {today && choice.budgetMin !== null && !today.compression.fits && <Pressable accessibilityRole="button" disabled={skipping} onPress={() => void skipToday()} style={[styles.skip, skipping && styles.disabled]}><Text style={styles.skipText}>{skipping ? 'Skipping…' : 'Skip today'}</Text></Pressable>}
          <Pressable accessibilityRole="button" disabled={starting || launchState !== 'ready'} onPress={startToday} style={[styles.start, styles.dockStart, starting && styles.disabled]}><Text style={styles.startText}>{starting ? 'Starting…' : `Start ${chosenName}`}</Text></Pressable>
        </>
          : noPlans ? <View style={styles.firstPlan}>
            <Pressable accessibilityRole="button" onPress={() => setPasting(true)} style={styles.start}><Text style={styles.startText}>Paste a plan</Text></Pressable>
            <View style={styles.firstPlanRow}>
              <Pressable accessibilityRole="button" disabled={starter.saving} onPress={() => void starter.create()} style={[styles.skip, styles.firstPlanQuiet, starter.saving && styles.disabled]}><Text style={styles.skipText}>{starter.saving ? 'Adding…' : 'Use the starter plan'}</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => router.navigate({ pathname: '/templates/new', params: { returnTo: 'dashboard' } })} style={[styles.skip, styles.firstPlanQuiet]}><Text style={styles.skipText}>Build a plan</Text></Pressable>
            </View>
            {starter.error && <Text accessibilityRole="alert" style={styles.planEmptyCopy}>{starter.error}</Text>}
          </View>
          : <Pressable accessibilityRole="button" disabled={starting || (launchState !== 'ready' && launchState !== 'unavailable')} onPress={() => startWith({ kind: 'empty' })} style={[styles.start, styles.dockStart, starting && styles.disabled]}><Text style={styles.startText}>{starting ? 'Starting…' : 'Start empty workout'}</Text></Pressable>}
      </View>
    </View>}
    </View>
    {pasting && uid && <PastePlanSheet uid={uid} returnTo="dashboard" onClose={() => setPasting(false)} />}
    <Modal animationType="fade" transparent visible={pickerOpen && canOfferStart && templatesState.status === 'ready'} onRequestClose={() => setPickerOpen(false)}>
      <View style={styles.pickerOverlay}><View accessibilityLabel="Choose a workout" style={styles.pickerDialog}>
        <View style={styles.pickerHead}><Text accessibilityRole="header" style={styles.pickerTitle}>Choose a workout</Text><Pressable accessibilityRole="button" accessibilityLabel="Close workout picker" onPress={() => setPickerOpen(false)} style={styles.pickerClose}><Icon name="close" size={18} color={colors.muted} /></Pressable></View>
        <ScrollView style={styles.pickerPlans}>{templates.map((template) => <View key={template.id} style={styles.pickerPlan}>{template.days.length > 1 && <Text accessibilityRole="header" style={styles.pickerPlanTitle}>{template.name}</Text>}{template.days.map((day, index) => { const enabled = day.exercises.length > 0; const selected = pickerDraft?.templateId === template.id && pickerDraft.dayIndex === index; const name = planDayName(template, index); const label = template.days.length === 1 ? name : `${name} from plan ${template.name}`; return <Pressable key={`${template.id}:${index}`} accessibilityRole="button" accessibilityLabel={enabled ? `Select ${label}` : `${label}, no exercises`} accessibilityState={{ selected, disabled: !enabled }} disabled={!enabled} onPress={() => setPickerDraft({ templateId: template.id, dayIndex: index })} style={[styles.pickerDay, selected && styles.pickerDaySelected, !enabled && styles.disabled]}><View style={styles.pickerDayCopy}><Text style={styles.pickerDayName}>{name}</Text><Text numberOfLines={1} style={styles.pickerDayMeta}>{enabled ? exerciseSummary(day.exercises.map((exercise) => exercise.name)) : 'No exercises'}</Text></View>{selected && <Icon name="check" size={16} color={colors.textStrong} />}</Pressable> })}</View>)}</ScrollView>
        <View style={[styles.pickerActions, { paddingBottom: Math.max(20, insets.bottom + 12) }]}><Pressable accessibilityRole="button" disabled={!pickerDraft} onPress={() => { const draft = pickerDraft && selectedWorkout(templates, pickerDraft); if (pickerDraft && draft) { launch?.dismissUnavailable(); chooseActivePlan({ templateId: draft.template.id, dayId: planDayId(draft.day, pickerDraft.dayIndex), setAt: choiceStamp(Date.now(), activePlan) }); setUnavailableUid(null); setPicked(true); setPickerOpen(false) } }} style={[styles.pickerChoose, !pickerDraft && styles.disabled]}><Text style={styles.pickerChooseText}>{pickerDraftName ? `Choose ${pickerDraftName}` : 'Choose workout'}</Text></Pressable></View>
      </View></View>
    </Modal>
  <BottomNavigation />
  </SafeAreaView>
}

// Today's day in session order: pairs and circuits as one block, dropped exercises at the end.
function TodayExercises({ today, exercises, startWeightOf, units, onOpen }: {
  today: NextSessionRecommendation; exercises: TemplateExercise[]
  startWeightOf: (exercise: TemplateExercise) => number; units: 'kg' | 'lbs'; onOpen: (exercise: TemplateExercise) => void
}) {
  const row = (index: number, sets: number) => {
    const exercise = exercises[index]!
    const skipped = sets === 0
    const planned = { reps: exercise.targetReps, weight: startWeightOf(exercise) }
    return <Pressable key={`${skipped ? 'skipped:' : ''}${exercise.exerciseSource}:${exercise.exerciseId}:${index}`} accessibilityRole="button" accessibilityLabel={skipped ? `${exercise.name}, skipped today` : undefined} onPress={() => onOpen(exercise)} style={styles.exercise}>
      <Text numberOfLines={1} style={[styles.exerciseName, skipped && styles.skippedName]}>{exercise.name}</Text>
      {skipped ? <Text style={[styles.exerciseMeta, styles.skipped]}>Skipped today</Text>
        : <Text style={styles.exerciseMeta}>{sets < exercise.sets && <Text style={styles.exerciseCut}>−{exercise.sets - sets} {exercise.sets - sets === 1 ? 'set' : 'sets'}   </Text>}{sets} × {planned.reps}{planned.weight > 0 && <> · <Text style={styles.exerciseWeight}>{kgStringToDisplayWeight(String(planned.weight), units)} {units}</Text></>}</Text>}
      <Icon name="chevron-right" size={16} />
    </Pressable>
  }
  return <>
    {today.compression.blocks.map((block) => {
      const live = block.items.filter((item) => item.sets > 0)
      if (!live.length) return null
      if (live.length === 1) return row(live[0]!.index, live[0]!.sets)
      const rounds = Math.max(...live.map((item) => item.sets))
      return <View key={`group:${block.group ?? live[0]!.index}`} style={styles.group}>
        <Text style={styles.groupLabel}>{live.length === 2 ? 'Superset' : 'Circuit'} · {rounds} {rounds === 1 ? 'round' : 'rounds'}</Text>
        {live.map((item) => row(item.index, item.sets))}
      </View>
    })}
    {exercises.map((_, index) => today.compression.sets[index] === 0 ? row(index, 0) : null)}
  </>
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, content: { flexGrow: 1, paddingTop: 26.4, paddingHorizontal: 16, paddingBottom: 28 },
  notice: { alignItems: 'flex-start', gap: 12, paddingVertical: 32 }, noticeTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 17 },
  muted: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 19 },
  retry: { minHeight: 44, justifyContent: 'center' }, actionText: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 13 },
  cacheRow: { alignItems: 'flex-start', gap: 4, paddingTop: 14 },
  cover: { height: 188, marginTop: -26.4, marginHorizontal: -16, overflow: 'hidden' },
  coverSeam: { position: 'absolute', left: 16, right: 16, bottom: 0, height: 2.5, backgroundColor: colors.seam },
  record: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14, marginBottom: 4 },
  coverFade: { ...StyleSheet.absoluteFill, experimental_backgroundImage: `linear-gradient(180deg, transparent 40%, ${colors.background}b8 72%, ${colors.background} 100%)` },
  coverCopy: { position: 'absolute', left: 16, right: 16, bottom: 4 }, doneToday: { alignItems: 'center', flexDirection: 'row', gap: 6, marginTop: 6 }, doneTodayText: { color: colors.text, flexShrink: 1, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20 }, coverMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20 },
  coverTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 36, lineHeight: 40, letterSpacing: -1 },
  plan: { gap: 4, marginTop: 18 }, exercise: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 48 },
  exerciseName: { flex: 1, color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 15 }, exerciseMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] }, exerciseWeight: { color: colors.text, fontFamily: 'InstrumentSans_500Medium' },
  planPending: { height: 216 }, startPending: { height: 52 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 24 }, link: { minHeight: 44, justifyContent: 'center' }, weekLink: { alignItems: 'center', columnGap: 4, flexDirection: 'row', minHeight: 44 }, linkText: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 13 }, weekLinkText: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 14 },
  planEmpty: { gap: 4, paddingVertical: 8 }, planEmptyTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 14 },
  planEmptyCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12.5, lineHeight: 18 },
  launchFeedback: { gap: 4 }, disabled: { opacity: 0.65 },
  dock: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 12 }, today: { marginTop: 18 }, exerciseCut: { color: colors.mutedSoft },
  dockActions: { flexDirection: 'row', gap: 8 }, dockStart: { flex: 1 }, firstPlan: { flex: 1, gap: 8 }, firstPlanRow: { flexDirection: 'row', gap: 8 }, firstPlanQuiet: { flexGrow: 1, flexBasis: 0 },
  skip: { flexGrow: 0, flexShrink: 1, flexBasis: 136, height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.surfaceRaised }, skipText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  group: { marginLeft: 2, paddingLeft: 12, borderLeftWidth: 1, borderLeftColor: colors.lineStrong }, groupLabel: { marginTop: 6, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 20 },
  skipped: { color: colors.mutedSoft }, skippedName: { color: colors.mutedSoft, textDecorationLine: 'line-through', textDecorationColor: colors.mutedSoft },
  start: { height: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.primaryEnd }, startText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  week: { paddingTop: 18, paddingBottom: 26 }, weekHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }, weekTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 }, weekMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] },
  days: { flexDirection: 'row', gap: 6, marginTop: 10 }, day: { flex: 1, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 10 }, dayDone: { backgroundColor: colors.choiceSelected }, dayToday: { borderColor: colors.text, borderWidth: 1.5 },
  dayLabel: { color: colors.mutedSoft, fontFamily: 'InstrumentSans_500Medium', fontSize: 13 }, dayLabelOn: { color: colors.text },
  signals: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 16 }, signal: { width: '50%', paddingRight: 12 }, signalLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 }, signalValue: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 18, fontVariant: ['tabular-nums'] }, signalCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 16 },
  planMeta: { color: colors.muted, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 11.5 }, changeText: { color: colors.textStrong, fontFamily: 'InstrumentSans_500Medium', fontSize: 12.5 }, planPrimaryText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_700Bold', fontSize: 12.5 },
  pickerOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(13, 11, 10, 0.6)' },
  pickerDialog: { maxHeight: '88%', borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.surfaceRaised, experimental_backgroundImage: `linear-gradient(180deg, ${colors.surfaceHigh}, ${colors.surfaceRaised})`, boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.08)' },
  pickerHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, paddingHorizontal: 20, paddingTop: 20, paddingBottom: 8 },
  pickerTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 19, lineHeight: 25, letterSpacing: -0.2 },
  pickerClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginTop: -10, marginRight: -10 },
  pickerPlans: { paddingHorizontal: 20 }, pickerPlan: { paddingVertical: 8, gap: 2 },
  pickerPlanTitle: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 13, marginBottom: 4 },
  pickerDay: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, marginHorizontal: -10, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 10 },
  pickerDaySelected: { backgroundColor: 'rgba(255, 255, 255, 0.08)' },
  pickerDayCopy: { flex: 1, minWidth: 0 },
  pickerDayName: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16, lineHeight: 21 },
  pickerDayMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 18 },
  pickerActions: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20 },
  pickerChooseText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  pickerChoose: { alignItems: 'center', justifyContent: 'center', minHeight: 52, borderRadius: 15, backgroundColor: colors.primaryEnd, boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 2px 8px rgba(0, 0, 0, 0.35)', experimental_backgroundImage: primaryGradient },
})
