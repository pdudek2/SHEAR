import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import ReadinessWidget from '../components/ReadinessWidget'
import { TodayExercises, TrainTime } from '../components/TrainToday'
import { buildNextSessionRecommendation, mergesSupersets, todayLaunch, type TodayOptions } from '../shared/nextSessionRecommendation'
import type { CompressionProposal } from '../shared/compressionRecord'
import { planDayId as planDayIdOf, planDayName } from '../shared/planDay'
import { computeReadinessScore } from '../shared/readiness'
import { useUserExercises } from '../hooks/useUserExercises'
import { recordPlanSkip } from '../lib/planSkipService'
import TemplateLaunchConfirmDialog from '../components/TemplateLaunchConfirmDialog'
import WorkoutPickerDialog, { type WorkoutSelectionKey } from '../components/WorkoutPickerDialog'
import { ActionFeedback } from '../components/ActionFeedback'
import { Bone, Button, PageSkeleton } from '../components/ui'
import {
  getTemplates,
  templateExerciseKey,
  type TemplateExercise,
  type TemplateExerciseHistoryMap,
  type TemplateLaunch,
  type WorkoutTemplate,
} from '../lib/templateService'
import type { ReadinessEntry } from '../lib/readinessService'
import { useTemplateWorkoutLaunch } from '../hooks/useTemplateWorkoutLaunch'
import { usePassiveActiveSessionSync } from '../hooks/usePassiveActiveSessionSync'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { preloadRouteByPath } from '../router/pageLoaders'
import {
  getRecentWorkouts, retryWorkoutMaterialization, countWeeklyWorkouts,
  calcStreak, calcVolume, type WorkoutSummary,
} from '../lib/workoutService'
import { getCappedWorkoutFinishedAt, hasRecordedDuration } from '../lib/sessionDuration'
import { pluralize } from '../lib/pluralize'
import { weekCountLabel, workoutTitle } from '../lib/workoutCopy'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'
import { useProfileStore } from '../store/profileStore'
import { useWorkoutStore } from '../store/workoutStore'
import type { DataState } from '../types/dataState'
import { formatCompactVolume, kgStringToDisplayWeight } from '../lib/weightUnits'
import type { Units } from '../lib/userProfile'
import { ElapsedSessionTimer } from '../components/ActiveWorkoutReturnBar'
import { TrainCoverMedia } from '../components/TrainCoverMedia'
import { latestRecord, recordLine } from '../shared/workoutMoments'
import { templateStartWeight } from '../shared/workoutDisplay'
import { loadTemplateExerciseHistory } from '../lib/templateLaunchService'
import { WORKOUT_COVERS, workoutCover } from '../shared/workoutCover'
import { WEEK_LABELS, addLocalDays, getGreeting, getWeekDates, weekdayLabel, workoutToday } from '../shared/week'
import { activePlanDay, choiceStamp } from '../shared/activePlan'
import PastePlanSheet from '../components/PastePlanSheet'
import { useStarterPlan } from '../hooks/useStarterPlan'
import { readLandingPlan } from '../lib/landingPlanStorage'
import { importPlanText } from '../shared/planImport'

interface TemplatesResource {
  uid: string | null
  state: DataState<WorkoutTemplate[]>
  // Read from the server in this visit, not the plans kept from the last one.
  fresh?: boolean
  // The profile's active-plan epoch when the read started; an older one may miss a plan that profile names.
  epoch?: number
}

interface ReadinessResource {
  uid: string | null
  state: DataState<ReadinessEntry | null>
}

function resolveWorkoutSelection(
  templates: WorkoutTemplate[],
  selection: WorkoutSelectionKey | null,
): { template: WorkoutTemplate, dayIndex: number } | null {
  if (!selection) return null
  const template = templates.find((candidate) => candidate.id === selection.templateId)
  const day = template?.days[selection.dayIndex]
  return template && day && day.exercises.length > 0
    ? { template, dayIndex: selection.dayIndex }
    : null
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate()
}

function fadeUp(delay: number) {
  return {
    initial: false,
    animate: { opacity: 1, y: 0 },
    transition: { delay: delay > 0 ? 0.04 : 0, duration: 0.22 },
  }
}

// Decoded before Train renders, so a cover never pops in behind its title.
for (const file of ['week', ...WORKOUT_COVERS.flatMap((cover) => [cover, `${cover}-start`])]) new Image().src = `/covers/${file}.jpg`

function DashboardLoadingSkeleton() {
  return (
    <PageSkeleton label="Loading dashboard..." className="dashboard-page">
      <section className="train-hero">
        <div className="train-cover" />
        <div className="train-plan">
          <TrainPlanBones />
        </div>
      </section>
    </PageSkeleton>
  )
}

function TrainPlanBones() {
  return (
    <div className="train-exercises" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((row) => <Bone key={row} height="1rem" style={{ margin: '0.75rem 0' }} />)}
    </div>
  )
}

function TrainExercises({ uid, template, dayIndex, units, onOpen }: {
  uid: string
  template: WorkoutTemplate
  dayIndex: number
  units: Units
  onOpen: (exercise: TemplateExercise) => void
}) {
  const [best, setBest] = useState<TemplateExerciseHistoryMap | null>(null)

  useEffect(() => {
    let current = true
    void loadTemplateExerciseHistory(uid, template, dayIndex).then((history) => {
      if (current) setBest(history)
    })
    return () => { current = false }
  }, [uid, template, dayIndex])

  return (
    <div className="train-exercises">
      {template.days[dayIndex]?.exercises.map((exercise) => {
        const weight = best ? templateStartWeight(exercise, best.get(templateExerciseKey(exercise.exerciseId, exercise.exerciseSource))) : 0
        return (
          <button
            key={`${exercise.exerciseSource}:${exercise.exerciseId}`}
            type="button"
            className="train-exercise"
            onClick={() => onOpen(exercise)}
          >
            <span>{exercise.name}</span>
            <span>
              {exercise.sets} × {exercise.targetReps}
              {weight > 0 && (
                <>
                  {' · '}
                  <b>{kgStringToDisplayWeight(String(weight), units)} {units}</b>
                </>
              )}
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}

interface TodayChoice { key: string | null; budgetMin: number | null; straight: boolean; fullSets: boolean; proposals: CompressionProposal[] }

export default function DashboardPage() {
  const { user } = useAuthStore()
  usePassiveActiveSessionSync(user?.uid)
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const { profile, setActivePlan, refreshActivePlan, activePlanEpoch } = useProfileStore()
  const units = profile?.units ?? 'kg'
  const storeActive = useWorkoutStore((state) => state.active)
  const navigate = useNavigate()
  const {
    workouts: snapshotWorkouts,
    weeklyDone: snapshotWeeklyDone,
    uid: snapshotUid,
    ready: snapshotReady,
    setSnapshot,
  } = useDashboardStore()
  const ownsSnapshot = snapshotUid === user?.uid
  const workouts = ownsSnapshot ? snapshotWorkouts : []
  const weeklyDone = ownsSnapshot ? snapshotWeeklyDone : 0
  const dashboardReady = ownsSnapshot && snapshotReady
  const [openingWorkout, setOpeningWorkout] = useState(false)
  // The last plans keep Train still on return; loadTemplates refreshes them behind it.
  const [cachedPlans] = useState(() => {
    const plans = useDashboardStore.getState().plans
    return plans?.uid === user?.uid ? plans : null
  })
  const [templatesResource, setTemplatesResource] = useState<TemplatesResource>({
    uid: user?.uid ?? null,
    state: cachedPlans ? { status: 'success', data: cachedPlans.templates } : { status: 'loading' },
  })
  // Set when a start finds the day changed; Train then waits for another choice.
  const [unavailableUid, setUnavailableUid] = useState<string | null>(null)
  const [workoutPickerOpen, setWorkoutPickerOpen] = useState(false)
  const [todayChoice, setTodayChoice] = useState<TodayChoice>({ key: null, budgetMin: null, straight: true, fullSets: false, proposals: [] })
  const [skipping, setSkipping] = useState(false)
  const [pasting, setPasting] = useState(false)
  const starter = useStarterPlan(() => handleRetryTemplates())
  const { exercises: userExerciseList } = useUserExercises(user?.uid ?? null)
  const [workoutPicked, setWorkoutPicked] = useState(false)
  const [profileCheckedUid, setProfileCheckedUid] = useState<string | null>(null)
  const [freshWorkoutsUid, setFreshWorkoutsUid] = useState<string | null>(null)
  const attemptedPlanRef = useRef(new Set<string>())
  const {
    pendingLaunch,
    launchOperation,
    launchingTemplateId,
    requestTemplateLaunch,
    confirmTemplateLaunch,
    cancelTemplateLaunch,
    retryTemplateLaunch,
    dismissTemplateLaunchError,
  } = useTemplateWorkoutLaunch(user?.uid, (_target, currentTemplates) => {
    if (!user) return
    setUnavailableUid(user.uid)
    setTemplatesResource({ uid: user.uid, state: { status: 'success', data: currentTemplates }, fresh: true, epoch: useProfileStore.getState().activePlanEpoch })
  })
  // A started plan stays on screen as it was until the session page takes over.
  const active = launchOperation?.status === 'pending' ? null : storeActive
  const [readinessResource, setReadinessResource] = useState<ReadinessResource>({
    uid: user?.uid ?? null,
    state: { status: 'loading' },
  })
  const [dashboardError, setDashboardError] = useState(false)
  const [dashboardLoadAttempt, setDashboardLoadAttempt] = useState(0)
  const workoutsRef = useRef<WorkoutSummary[]>([])
  const snapshotRequestRef = useRef(0)
  const dashboardScopeRef = useRef<{ uid: string } | null>(null)
  const materializationRetriesRef = useRef(new Map<string, Promise<void>>())
  const templatesMountedRef = useRef(false)
  const templatesRequestRef = useRef(0)
  const requestedTemplatesUserRef = useRef<string | null>(null)
  const inFlightTemplatesUserRef = useRef<string | null>(null)

  useEffect(() => {
    dashboardScopeRef.current = user?.uid ? { uid: user.uid } : null
    const snapshot = useDashboardStore.getState()
    workoutsRef.current = snapshot.uid === user?.uid ? snapshot.workouts : []
    const retries = materializationRetriesRef.current
    return () => {
      dashboardScopeRef.current = null
      retries.clear()
    }
  }, [user?.uid])

  const captureDashboardScope = useCallback((uid: string) => {
    const scope = dashboardScopeRef.current
    return () => scope !== null
      && scope.uid === uid
      && dashboardScopeRef.current === scope
      && useAuthStore.getState().user?.uid === uid
  }, [])

  const loadTemplates = useCallback((uid: string, supersede = false) => {
    if (!supersede && inFlightTemplatesUserRef.current === uid) return
    const requestId = ++templatesRequestRef.current
    inFlightTemplatesUserRef.current = uid
    const epoch = useProfileStore.getState().activePlanEpoch

    getTemplates(uid)
      .then((data) => {
        if (!templatesMountedRef.current || requestId !== templatesRequestRef.current) return
        setTemplatesResource({ uid, state: { status: 'success', data }, fresh: true, epoch })
        useDashboardStore.getState().setPlans(uid, data)
      })
      .catch((error: unknown) => {
        if (!templatesMountedRef.current || requestId !== templatesRequestRef.current) return
        console.error('[DashboardPage] getTemplates failed', error)
        toast.error('Could not load plans.')
        setTemplatesResource({ uid, state: { status: 'error', error } })
      })
      .finally(() => {
        if (requestId === templatesRequestRef.current) inFlightTemplatesUserRef.current = null
      })
  }, [])

  const retryProjectionOnce = useCallback((workoutId: string): Promise<void> => {
    const existingRetry = materializationRetriesRef.current.get(workoutId)
    if (existingRetry) return existingRetry

    const retry = Promise.resolve()
      .then(() => retryWorkoutMaterialization(workoutId))
      .finally(() => {
        if (materializationRetriesRef.current.get(workoutId) === retry) {
          materializationRetriesRef.current.delete(workoutId)
        }
      })
    materializationRetriesRef.current.set(workoutId, retry)
    return retry
  }, [])

  const refreshDashboardSnapshot = useCallback(async (uid: string): Promise<WorkoutSummary[] | null> => {
    const isCurrent = captureDashboardScope(uid)
    if (!isCurrent()) return null
    const requestId = ++snapshotRequestRef.current
    let all: WorkoutSummary[]
    try {
      all = await getRecentWorkouts(uid, 50)
    } catch (error) {
      if (!isCurrent() || requestId !== snapshotRequestRef.current) return null
      throw error
    }
    if (!isCurrent() || requestId !== snapshotRequestRef.current) return null

    if (setSnapshot(uid, {
      workouts: all,
      weeklyDone: countWeeklyWorkouts(all),
      streak: calcStreak(all),
    })) {
      workoutsRef.current = all
    }
    return all
  }, [captureDashboardScope, setSnapshot])

  const retryPendingProjections = useCallback(async (
    uid: string,
    all: WorkoutSummary[],
  ) => {
    const isCurrent = captureDashboardScope(uid)
    if (!isCurrent()) return
    const pending = all.filter((workout) => !workout.materialized)
    if (pending.length === 0) return

    const results = await Promise.allSettled(
      pending.map((workout) => retryProjectionOnce(workout.id)),
    )

    if (!isCurrent() || !results.some((result) => result.status === 'fulfilled')) return
    await refreshDashboardSnapshot(uid).catch(() => undefined)
  }, [captureDashboardScope, refreshDashboardSnapshot, retryProjectionOnce])

  const fetchData = useCallback(async (uid: string) => {
    const isCurrent = captureDashboardScope(uid)
    if (!isCurrent()) return
    setDashboardError(false)
    try {
      const all = await refreshDashboardSnapshot(uid)
      if (all && isCurrent()) {
        setFreshWorkoutsUid(uid)
        void retryPendingProjections(uid, all)
      }
    } catch (error) {
      if (!isCurrent()) return
      console.error('[DashboardPage] getRecentWorkouts failed', error)
      setDashboardError(true)
      toast.error('Could not load workouts. Try again.')
    }
  }, [captureDashboardScope, refreshDashboardSnapshot, retryPendingProjections])

  useEffect(() => {
    if (!user) return
    void Promise.resolve()
      .then(() => fetchData(user.uid))
  }, [dashboardLoadAttempt, user, fetchData])

  useEffect(() => {
    function handleOnline() {
      if (user) void retryPendingProjections(user.uid, workoutsRef.current)
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [retryPendingProjections, user])

  useEffect(() => {
    if (!user) return
    templatesMountedRef.current = true
    if (requestedTemplatesUserRef.current !== user.uid) {
      requestedTemplatesUserRef.current = user.uid
      loadTemplates(user.uid)
    }
    return () => {
      templatesMountedRef.current = false
    }
  }, [loadTemplates, user])

  // Another device may have chosen a day or made a plan since the profile was loaded: read once per visit. Train shows the
  // loaded profile meanwhile; only the background save waits for it.
  useEffect(() => {
    if (!user) return
    const uid = user.uid
    void refreshActivePlan(uid).then(() => setProfileCheckedUid(uid))
  }, [user, refreshActivePlan])
  const profileChecked = !!user && profileCheckedUid === user.uid

  // Saves the plan Train settles on (repaired from a start, first visit, a deleted plan or day) only from this visit's
  // profile, workouts and plans read after the active plan became known, once per value.
  const freshPlans = templatesResource.uid === user?.uid && templatesResource.fresh && templatesResource.state.status === 'success'
    && templatesResource.epoch === activePlanEpoch
    ? templatesResource.state.data
    : null
  const stalePlans = templatesResource.uid === user?.uid && templatesResource.fresh && templatesResource.state.status === 'success'
    && templatesResource.epoch !== activePlanEpoch
  // Last visit's plans can predate a plan made on another device; this visit's read decides the day then.
  const cachedPlansLack = templatesResource.uid === user?.uid && !templatesResource.fresh && templatesResource.state.status === 'success'
    && !!profile?.activePlan && !templatesResource.state.data.some((template) => template.id === profile.activePlan?.templateId)
  const plansPending = stalePlans || cachedPlansLack
  useEffect(() => {
    if (user && stalePlans) loadTemplates(user.uid, true)
  }, [user, stalePlans, activePlanEpoch, loadTemplates])
  useEffect(() => {
    if (!user || !profile || !freshPlans || !dashboardReady || !profileChecked || freshWorkoutsUid !== user.uid) return
    const { next, changed } = activePlanDay(freshPlans, snapshotWorkouts, profile.activePlan ?? null, profile.createdAt)
    const key = JSON.stringify([user.uid, next])
    if (!changed || attemptedPlanRef.current.has(key)) return
    attemptedPlanRef.current.add(key)
    setActivePlan(user.uid, next)
  }, [user, profile, freshPlans, dashboardReady, profileChecked, freshWorkoutsUid, snapshotWorkouts, setActivePlan])

  const hasActiveSession = active !== null
  const handleReadinessStateChange = useCallback((state: DataState<ReadinessEntry | null>) => {
    setReadinessResource({ uid: user?.uid ?? null, state })
    // A rough day eases the session, so it ends Full sets.
    if (state.status === 'success' && state.data && computeReadinessScore(state.data).tone === 'low') {
      setTodayChoice((choice) => (choice.fullSets ? { ...choice, fullSets: false } : choice))
    }
  }, [user?.uid])

  async function handleOpenWorkout() {
    if (openingWorkout) return
    setOpeningWorkout(true)
    try {
      await preloadRouteByPath('/workout/new')
    } finally {
      if (hasActiveSession) navigate('/workout/new')
      else navigate('/workout/new', { state: { startNew: true } })
      setOpeningWorkout(false)
    }
  }

  if (dashboardError && !dashboardReady) {
    return (
      <div className="dashboard-load-state" role="alert">
        <div>
          <p className="text-lg font-semibold text-white">Could not load the dashboard</p>
          <p className="mt-2 text-sm leading-6" style={{ color: 'var(--muted)' }}>
            Workout data did not load. Check your connection and try again.
          </p>
          <Button
            type="button"
            className="mt-5 min-w-[12rem]"
            onClick={() => setDashboardLoadAttempt((value) => value + 1)}
          >
            Try again
          </Button>
        </div>
      </div>
    )
  }

  if (!dashboardReady && !!user) {
    return <DashboardLoadingSkeleton />
  }

  const weeklyGoal = profile?.weeklyGoal ?? 3
  const weekDates = getWeekDates(new Date())
  const today = new Date()
  const templatesState: DataState<WorkoutTemplate[]> =
    templatesResource.uid === user?.uid
      ? templatesResource.state
      : { status: 'loading' }
  const templates = templatesState.status === 'success' ? templatesState.data : []
  // A new account has nothing to start from a plan, so an empty workout is the main action.
  const noPlans = templatesState.status === 'success' && templates.length === 0
  // shortcut: matches the catalogue only, since an account without plans rarely has its own exercises yet
  const landingPlan = noPlans ? importPlanText(readLandingPlan() ?? '', [], units) : null
  const plansLoading = (templatesState.status === 'loading' || plansPending) && !hasActiveSession
  const unavailable = unavailableUid !== null && unavailableUid === user?.uid
  const selectionTarget = templatesState.status === 'success' && !plansPending && !unavailable
    ? activePlanDay(templates, workouts, profile?.activePlan ?? null, profile?.createdAt ?? 0).target
    : null
  const selectedWorkout = resolveWorkoutSelection(templates, selectionTarget)
  const quickTemplate = selectedWorkout?.template ?? null
  const quickTemplateDayIndex = selectedWorkout?.dayIndex ?? -1
  const quickTemplateDay = quickTemplateDayIndex >= 0
    ? quickTemplate?.days[quickTemplateDayIndex] ?? null
    : null
  const quickTemplateDayName = quickTemplate && quickTemplateDay ? planDayName(quickTemplate, quickTemplateDayIndex) : null
  const quickTemplateRequestKey = quickTemplate
    ? `dashboard:${quickTemplate.id}:selection:${quickTemplateDayIndex}`
    : null
  const quickTemplateLaunchOperation = quickTemplateRequestKey
    && launchOperation?.target.requestKey === quickTemplateRequestKey
    ? launchOperation
    : null
  const quickTemplateLaunchErrorId = quickTemplate
    ? `dashboard-quick-template-launch-error-${quickTemplate.id}`
    : undefined
  const readinessState: DataState<ReadinessEntry | null> =
    readinessResource.uid === user?.uid
      ? readinessResource.state
      : { status: 'loading' }
  const quickTemplateHasExercises = Boolean(quickTemplateDay)
  // The time chosen today belongs to the day on screen; another day starts from Usual.
  const choice: TodayChoice = todayChoice.key === quickTemplateRequestKey ? todayChoice : { key: quickTemplateRequestKey, budgetMin: null, straight: true, fullSets: false, proposals: [] }
  const userExerciseMeta = new Map(userExerciseList.map((exercise) => [`user:${exercise.id}`, exercise]))
  const todayOptions = (budgetMin: number | null, straight: boolean, fullSets: boolean): TodayOptions => ({
    budgetMin, straight, fullSets, userExercises: userExerciseMeta,
    templateId: quickTemplate?.id ?? null, planDayId: quickTemplateDay ? planDayIdOf(quickTemplateDay, quickTemplateDayIndex) : null,
  })
  const readinessEntry = readinessState.status === 'success' ? readinessState.data : null
  const planToday = (budgetMin: number | null, straight: boolean, fullSets: boolean) => quickTemplate && quickTemplateDay?.exercises.length
    ? buildNextSessionRecommendation(quickTemplate, quickTemplateDayIndex, readinessEntry, workouts, Date.now(), units, todayOptions(budgetMin, straight, fullSets))
    : null
  const todayPlan = hasActiveSession ? null : planToday(choice.budgetMin, choice.straight, choice.fullSets)
  const canMerge = !hasActiveSession && choice.budgetMin !== null && mergesSupersets(planToday(choice.budgetMin, false, choice.fullSets))
  const launchToday = todayLaunch(todayPlan, readinessEntry !== null, choice)
  function chooseTime(budgetMin: number | null, straight: boolean, fullSets = choice.fullSets) {
    const proposal = planToday(budgetMin, straight, fullSets)
    const mode: CompressionProposal['mode'] = budgetMin === null ? 'usual' : proposal?.record?.mode ?? 'usual'
    setTodayChoice({ key: quickTemplateRequestKey, budgetMin, straight, fullSets, proposals: [...choice.proposals, { budgetMin, mode }].slice(-12) })
  }
  async function skipToday() {
    if (!user || !quickTemplate || !quickTemplateDay || skipping) return
    setSkipping(true)
    try {
      await recordPlanSkip(user.uid, quickTemplate.id, planDayIdOf(quickTemplateDay, quickTemplateDayIndex))
      toast.success(`Skipped today. ${quickTemplateDayName} stays next.`)
      setTodayChoice({ key: quickTemplateRequestKey, budgetMin: null, straight: true, fullSets: false, proposals: [] })
    } catch {
      toast.error('Could not skip today. Try again.')
    } finally {
      setSkipping(false)
    }
  }
  function handleRetryTemplates() {
    if (!user) return
    requestedTemplatesUserRef.current = user.uid
    setTemplatesResource({ uid: user.uid, state: { status: 'loading' } })
    loadTemplates(user.uid)
  }

  function chooseWorkout(selection: WorkoutSelectionKey) {
    const resolved = resolveWorkoutSelection(templates, selection)
    if (!user || !resolved) return
    dismissTemplateLaunchError()
    setActivePlan(user.uid, {
      templateId: resolved.template.id,
      dayId: planDayIdOf(resolved.template.days[resolved.dayIndex]!, resolved.dayIndex),
      setAt: choiceStamp(Date.now(), profile?.activePlan),
    })
    setUnavailableUid(null)
    setWorkoutPicked(true)
    setWorkoutPickerOpen(false)
  }

  function editPickerPlan(templateId: string) {
    setWorkoutPickerOpen(false)
    navigate(`/templates/${templateId}/edit`)
  }

  function launchSelectedWorkout(launch?: TemplateLaunch) {
    if (!user || !selectionTarget) return
    const resolved = resolveWorkoutSelection(templates, selectionTarget)
    if (!resolved) {
      dismissTemplateLaunchError()
      setUnavailableUid(user.uid)
      return
    }
    const requestKey = `dashboard:${resolved.template.id}:selection:${resolved.dayIndex}`
    if (launch) {
      void requestTemplateLaunch(resolved.template, resolved.dayIndex, requestKey, launch)
    } else {
      void requestTemplateLaunch(resolved.template, resolved.dayIndex, requestKey)
    }
  }
  const weekStart = weekDates[0]?.getTime() ?? 0
  const weekEnd = addLocalDays(weekDates[6] ?? new Date(weekStart), 1).getTime()
  const previousWeekStart = addLocalDays(weekDates[0] ?? new Date(weekStart), -7).getTime()
  const weeklyWorkouts = workouts.filter((workout) => workout.startedAt >= weekStart && workout.startedAt < weekEnd)
  const previousWeekWorkouts = workouts.filter((workout) => workout.startedAt >= previousWeekStart && workout.startedAt < weekStart)
  const weeklyVolume = weeklyWorkouts.reduce((sum, workout) => sum + calcVolume(workout), 0)
  const previousWeeklyVolume = previousWeekWorkouts.reduce((sum, workout) => sum + calcVolume(workout), 0)
  // Imported workouts carry no time, so they are left out of the average.
  const timedWorkouts = weeklyWorkouts.filter((workout) => hasRecordedDuration(workout.startedAt, workout.finishedAt))
  const avgMinutes = timedWorkouts.length
    ? Math.round(timedWorkouts.reduce((sum, workout) => (
      sum + (getCappedWorkoutFinishedAt(workout.startedAt, workout.finishedAt) - workout.startedAt)
    ), 0) / timedWorkouts.length / 60_000)
    : 0
  const avgVolumePerSession = weeklyWorkouts.length ? Math.round(weeklyVolume / weeklyWorkouts.length) : 0
  const weeklySessionsDelta = weeklyDone - previousWeekWorkouts.length
  const weeklyVolumeDelta = previousWeeklyVolume > 0 && weeklyWorkouts.length > 0
    ? Math.round(((weeklyVolume - previousWeeklyVolume) / previousWeeklyVolume) * 100)
    : null
  const weekDailyStats = weekDates.map((date, index) => {
    const dayStart = date.getTime()
    const dayEnd = addLocalDays(date, 1).getTime()
    const dayWorkouts = weeklyWorkouts.filter((workout) => workout.startedAt >= dayStart && workout.startedAt < dayEnd)
    const volume = dayWorkouts.reduce((sum, workout) => sum + calcVolume(workout), 0)
    const sets = dayWorkouts.reduce((sum, workout) => (
      sum + workout.exercises.reduce((innerSum, exercise) => innerSum + exercise.sets.length, 0)
    ), 0)
    return {
      label: WEEK_LABELS[index],
      date,
      volume,
      sets,
      workouts: dayWorkouts.length,
      isToday: isSameDay(date, today),
    }
  })
  const activeDays = weekDailyStats.filter((day) => day.workouts > 0).length
  const peakDay = [...weekDailyStats].sort((a, b) => b.volume - a.volume)[0]
  const latestWorkout = workouts[0] ?? null
  const supportLine = !hasActiveSession && latestWorkout
    ? `Last: ${workoutTitle(latestWorkout)} · ${formatDate(latestWorkout.startedAt)}`
    : null
  const weekDetails = [
    {
      label: 'Schedule',
      value: `${activeDays}/7 days`,
      copy: weeklySessionsDelta >= 0
        ? `${weeklySessionsDelta === 0 ? 'No change' : `+${weeklySessionsDelta}`} compared with last week`
        : `${weeklySessionsDelta} compared with last week`,
    },
    {
      label: 'Strong day',
      value: peakDay?.volume ? peakDay.label : 'None',
      copy: peakDay?.volume ? `${formatCompactVolume(peakDay.volume, units)} • ${peakDay.sets} ${pluralize(peakDay.sets, 'set', 'sets')}` : 'No workouts this week',
    },
    {
      label: 'Average session',
      value: avgMinutes ? `${avgMinutes} min` : '—',
      copy: avgVolumePerSession ? `${formatCompactVolume(avgVolumePerSession, units)} per workout` : 'No average this week',
    },
    {
      label: 'Volume',
      value: formatCompactVolume(weeklyVolume, units),
      copy: weeklyVolumeDelta === null ? 'No change data yet' : `${weeklyVolumeDelta >= 0 ? '+' : ''}${weeklyVolumeDelta}% vs last week`,
    },
  ]

  // Picking a workout means the next session matters more than the finished week.
  const weekClosed = !plansLoading && !hasActiveSession && !workoutPicked && weeklyDone >= weeklyGoal
  // After today's workout the plan's next day is what comes next, not a second session today.
  // A new account has no plans and no workouts: the way in matters more than Plans or an empty week.
  // Plans still loading count as none, so the two do not flash before the empty list arrives.
  const emptyAccount = (noPlans || templatesState.status === 'loading') && workouts.length === 0
  const doneToday = !plansLoading && !hasActiveSession && !weekClosed && quickTemplateDay ? workoutToday(workouts, today) : null
  const doneTodaySets = doneToday?.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0) ?? 0
  const sessionLabel = active ? active.label?.trim() || 'Workout' : null
  const coverName = active ? workoutCover(active.label) : weekClosed ? 'week' : workoutCover(quickTemplateDay?.name ?? quickTemplate?.name)
  const record = latestRecord(workouts, today.getTime())

  const todayControls = !hasActiveSession && todayPlan && quickTemplateDay
  const dock = active ? (
    <section className="train-dock" aria-label="Active workout">
      <button
        type="button"
        onClick={() => navigate('/workout/new')}
        className="workout-set-panel-action"
        aria-label={`Resume ${sessionLabel}`}
      >
        Resume <span>{sessionLabel}</span> · <ElapsedSessionTimer startedAt={active.startedAt} className="tabular-nums" />
      </button>
    </section>
  ) : (
    <section className="train-dock" aria-label="Start">
      <div className="train-dock-actions">
        {plansLoading ? <Bone height="3.25rem" style={{ borderRadius: '0.9375rem' }} /> : quickTemplateDay && quickTemplateHasExercises && quickTemplateRequestKey ? (
          <>
            {todayControls && choice.budgetMin !== null && !todayPlan.compression.fits && (
              <button type="button" className="workout-set-panel-action" data-quiet onClick={() => { void skipToday() }} disabled={skipping}>
                {skipping ? 'Skipping…' : 'Skip today'}
              </button>
            )}
            <button
              type="button"
              onClick={() => launchSelectedWorkout(launchToday)}
              disabled={launchingTemplateId !== null}
              aria-busy={quickTemplateLaunchOperation?.status === 'pending' ? 'true' : undefined}
              aria-describedby={quickTemplateLaunchOperation?.status === 'error'
                ? quickTemplateLaunchErrorId
                : undefined}
              className="workout-set-panel-action"
            >
              {quickTemplateLaunchOperation?.status === 'pending' ? 'Starting…' : `Start ${quickTemplateDayName}`}
            </button>
          </>
        ) : noPlans ? (
          <div className="train-dock-start">
            {landingPlan ? (
              <button type="button" className="workout-set-panel-action" onClick={() => navigate('/templates/new', { state: { pasted: landingPlan, returnTo: '/dashboard' } })}>
                Save your pasted plan
              </button>
            ) : (
              <button type="button" className="workout-set-panel-action" onClick={() => setPasting(true)}>
                Paste a plan
              </button>
            )}
            <button type="button" className="workout-set-panel-action" data-quiet onClick={() => { void starter.create() }} disabled={starter.saving}>
              {starter.saving ? 'Adding…' : 'Use the starter plan'}
            </button>
            <button type="button" className="workout-set-panel-action" data-quiet onClick={() => navigate('/templates/new', { state: { returnTo: '/dashboard' } })}>
              Build a plan
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => { void handleOpenWorkout().catch(() => undefined) }}
            disabled={openingWorkout}
            className="workout-set-panel-action"
          >
            {openingWorkout ? 'Opening workout…' : 'Start empty workout'}
          </button>
        )}
      </div>
    </section>
  )

  return (
    <div className="dashboard-page">
        <section className="train-hero">
          <motion.div
            className="train-cover"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.22 }}
          >
            {!plansLoading && <TrainCoverMedia key={coverName} cover={coverName} />}
            <div className="train-cover-copy">
              <p className="train-date">
                {new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })}
                {doneToday && ' · Up next'}
              </p>
              <h1 className="train-title">
                {plansLoading
                  ? <Bone width="9rem" height="2.25rem" />
                  : sessionLabel ?? (weekClosed
                    ? 'Week done'
                    : quickTemplateDayName ?? `${getGreeting(new Date())}, ${profile?.displayName ?? 'athlete'}`)}
              </h1>
              {plansLoading
                ? <Bone width="11rem" height="0.875rem" />
                : active ? null : weekClosed
                ? <p className="train-meta">{weekCountLabel(weeklyDone, weeklyGoal)} {pluralize(weeklyDone, 'workout', 'workouts')} · {formatCompactVolume(weeklyVolume, units)}</p>
                : quickTemplate && quickTemplateDay
                ? quickTemplate.days.length > 1 && <p className="train-meta">{quickTemplate.name} · Day {quickTemplateDayIndex + 1} of {quickTemplate.days.length}</p>
                : supportLine && <p className="train-meta">{supportLine}</p>}
              {doneToday && (
                <p className="train-done">
                  <Check size={14} aria-hidden="true" />
                  Done today: {workoutTitle(doneToday)} · {doneTodaySets} {pluralize(doneTodaySets, 'set', 'sets')}
                </p>
              )}
            </div>
            {record && <i className="train-record-seam" aria-hidden="true" />}
          </motion.div>

          <div className="train-plan">
            {todayControls && (
              <TrainTime
                today={todayPlan}
                plannedSets={quickTemplateDay.exercises.reduce((sum, exercise) => sum + exercise.sets, 0)}
                budgetMin={choice.budgetMin}
                straight={choice.straight}
                canMerge={canMerge}
                fullSets={choice.fullSets}
                onBudget={(budgetMin) => chooseTime(budgetMin, budgetMin === null ? true : choice.straight)}
                onStraight={(straight) => chooseTime(choice.budgetMin, straight)}
                onFullSets={(fullSets) => chooseTime(choice.budgetMin, choice.straight, fullSets)}
              />
            )}
            {record && (
              <p className="train-record">
                {recordLine(record, today, (kg) => `${kgStringToDisplayWeight(String(kg), units)} ${units}`)}
              </p>
            )}
            {plansLoading ? <TrainPlanBones /> : weekClosed ? (
              <div className="train-exercises">
                {[...weeklyWorkouts].reverse().map((workout) => (
                  <button
                    key={workout.id}
                    type="button"
                    className="train-exercise"
                    onClick={() => navigate(`/workout/${workout.id}`, { state: { from: 'train' } })}
                  >
                    <span>{weekdayLabel(workout.startedAt)} · {workoutTitle(workout)}</span>
                    <span>{formatCompactVolume(calcVolume(workout), units)}</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : !hasActiveSession && user && quickTemplate && quickTemplateHasExercises && todayPlan && (todayPlan.record || readinessEntry) ? (
              <TodayExercises
                uid={user.uid}
                template={quickTemplate}
                dayIndex={quickTemplateDayIndex}
                today={todayPlan}
                exercises={quickTemplateDay?.exercises ?? []}
                units={units}
                onOpen={(exercise) => navigate(`/exercises/${exercise.exerciseSource}/${exercise.exerciseId}`)}
              />
            ) : !hasActiveSession && user && quickTemplate && quickTemplateHasExercises ? (
              <TrainExercises
                key={quickTemplateRequestKey}
                uid={user.uid}
                template={quickTemplate}
                dayIndex={quickTemplateDayIndex}
                units={units}
                onOpen={(exercise) => navigate(`/exercises/${exercise.exerciseSource}/${exercise.exerciseId}`)}
              />
            ) : !hasActiveSession && (
              <div className="dashboard-workout-choice-empty">
                <strong>
                  {templatesState.status === 'error'
                      ? 'Plans unavailable'
                      : unavailable
                        ? 'Workout no longer available'
                        : templates.length === 0 ? 'No plans yet' : 'No workouts in your plans'}
                </strong>
                <span>
                  {unavailable
                    ? 'Choose another workout before starting.'
                    : noPlans
                      ? landingPlan ? 'The plan you pasted is ready. Check it, then save it.' : 'Paste the plan from your notes, start from ours, or build your own.'
                      : 'You can still start an empty workout.'}
                </span>
                {templatesState.status === 'error' && (
                  <button type="button" className="dashboard-planned-start-change" onClick={handleRetryTemplates}>
                    Try again
                  </button>
                )}
              </div>
            )}

            {quickTemplateLaunchOperation?.status === 'error'
              && quickTemplateLaunchErrorId && (
              <ActionFeedback
                id={quickTemplateLaunchErrorId}
                status="error"
                message={quickTemplateLaunchOperation.errorMessage ?? 'Could not start the plan.'}
                onRetry={() => { void retryTemplateLaunch() }}
                onDismiss={dismissTemplateLaunchError}
                className="dashboard-quick-plan-feedback"
              />
            )}

            {/* Without a plan day the line has nothing to ease; the entry still loads for Coach and the plan. */}
            {!hasActiveSession && (
              <ReadinessWidget onStateChange={handleReadinessStateChange} rough={todayControls ? todayPlan.tone === 'low' : null} />
            )}

            {!isDesktop && dock}

            <div className="train-links">
              {!emptyAccount && <button type="button" className="train-link" onClick={() => navigate('/templates')}>Plans</button>}
              {!hasActiveSession && templatesState.status === 'success' && templates.some((template) => template.days.some((day) => day.exercises.length > 0)) && (
                <button
                  type="button"
                  className="train-link dashboard-planned-start-change"
                  onClick={() => setWorkoutPickerOpen(true)}
                  disabled={launchingTemplateId !== null}
                >
                  Change workout
                </button>
              )}
              {!hasActiveSession && (
                <button
                  type="button"
                  className="train-link dashboard-ad-hoc-action"
                  onClick={() => { void handleOpenWorkout().catch(() => undefined) }}
                  disabled={openingWorkout}
                >
                  {openingWorkout ? 'Opening workout…' : noPlans ? 'Start empty workout' : 'Empty workout'}
                </button>
              )}
            </div>
          </div>

          <div className="train-side">
            {!emptyAccount && <motion.div className="train-week" {...fadeUp(0.09)}>
              <div className="train-week-head">
                <h2>This week</h2>
                <span>
                  {weekCountLabel(weeklyDone, weeklyGoal)}
                  {weeklyVolume > 0 && ` · ${formatCompactVolume(weeklyVolume, units)}`}
                </span>
              </div>
              <div className="train-days" aria-label="Days of the current week">
                {weekDailyStats.map((day) => (
                  <span key={day.label} data-done={day.workouts > 0} data-today={day.isToday} title={day.label}>
                    {day.label.charAt(0)}
                  </span>
                ))}
              </div>
              <details className="train-week-more">
                <summary>Week details<ChevronDown size={14} aria-hidden="true" /></summary>
                <dl>
                  {weekDetails.map((detail) => (
                    <div key={detail.label}>
                      <dt>{detail.label}</dt>
                      <dd>{detail.value}</dd>
                      <dd>{detail.copy}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            </motion.div>}
            {isDesktop && dock}
          </div>
        </section>

      {workoutPickerOpen && templatesState.status === 'success' && (
        <WorkoutPickerDialog
          templates={templates}
          selected={selectionTarget}
          onChoose={chooseWorkout}
          onCancel={() => setWorkoutPickerOpen(false)}
          onEdit={editPickerPlan}
        />
      )}

      <AnimatePresence>
        {pasting && <PastePlanSheet key="paste-plan" returnTo="/dashboard" onClose={() => setPasting(false)} />}
      </AnimatePresence>

      <TemplateLaunchConfirmDialog
        open={pendingLaunch !== null}
        onConfirm={() => { void confirmTemplateLaunch() }}
        onCancel={cancelTemplateLaunch}
      />
    </div>
  )
}
