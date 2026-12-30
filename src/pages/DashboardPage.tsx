import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { workoutMove } from '../shared/workoutPress'
import { FADE } from '../shared/motion'
import { ChevronRight, History, LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import ReadinessWidget from '../components/ReadinessWidget'
import { TrainTimeControl } from '../components/TimeControl'
import { TodayList, TrainLive, TrainWeek } from '../components/TrainList'
import { SessionTimeLine } from '../components/workout/SessionList'
import { buildNextSessionRecommendation, mergesSupersets, type TodayOptions } from '../shared/nextSessionRecommendation'
import { planDayId as planDayIdOf, planDayName } from '../shared/planDay'
import { pickBudget, type CutPick } from '../shared/sessionCut'
import { useUserExercises } from '../hooks/useUserExercises'
import { useTodayReflow } from '../hooks/useTodayReflow'
import { useDayHistory } from '../hooks/useDayHistory'
import { recordPlanSkip } from '../lib/planSkipService'
import TemplateLaunchConfirmDialog from '../components/TemplateLaunchConfirmDialog'
import WorkoutPickerDialog, { type WorkoutSelectionKey } from '../components/WorkoutPickerDialog'
import { ActionFeedback } from '../components/ActionFeedback'
import { Bone, Button, PageSkeleton } from '../components/ui'
import {
  getTemplates,
  type TemplateExerciseHistoryMap,
  type TemplateLaunch,
  type WorkoutTemplate,
} from '../lib/templateService'
import type { ReadinessEntry } from '../lib/readinessService'
import { useTemplateWorkoutLaunch } from '../hooks/useTemplateWorkoutLaunch'
import { usePassiveActiveSessionSync } from '../hooks/usePassiveActiveSessionSync'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { preloadRouteByPath } from '../router/pageLoaders'
import { locationVisitKey } from '../router/pendingNavigation'
import {
  getRecentWorkouts, retryWorkoutMaterialization,
  calcStreak, calcVolume, type WorkoutSummary,
} from '../lib/workoutService'
import { formatSavedWorkoutDate, savedBest } from '../shared/workoutHistory'
import { pluralize } from '../lib/pluralize'
import { usePendingFinish } from '../hooks/usePendingFinish'
import { finishReview, setCount } from '../shared/finishReview'
import { workoutReceipt, workoutTitle } from '../lib/workoutCopy'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore, type TodayChoice } from '../store/dashboardStore'
import { useProfileStore } from '../store/profileStore'
import { useWorkoutStore } from '../store/workoutStore'
import type { DataState } from '../types/dataState'
import { formatCompactVolume, kgStringToDisplayWeight } from '../lib/weightUnits'
import { ElapsedSessionTimer } from '../components/ActiveWorkoutReturnBar'
import { latestRecord, recordLine } from '../shared/workoutMoments'
import { getGreeting, weekMeasure, weekdayLabel, workoutToday } from '../shared/week'
import { activePlanDay, choiceStamp } from '../shared/activePlan'
import FirstToday from '../components/FirstToday'
import { MAX_BUDGET, prepareTodayStart, proposalMode, todayPick } from '../shared/todayScale'
import { TrainSubNav } from '../components/TrainSubNav'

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

function DashboardLoadingSkeleton() {
  return (
    <>
      <TrainSubNav current="/dashboard" />
      <PageSkeleton label="Loading dashboard..." className="dashboard-page today-page today-skeleton">
        <section className="train-hero">
          <div className="train-head today-skeleton-head">
            <Bone width="9.5rem" height="2.25rem" />
            <Bone width="11.5rem" height="0.9rem" />
            <Bone width="100%" height="2.75rem" className="today-skeleton-scale" />
          </div>
          <div className="train-plan">
            <TrainPlanBones />
          </div>
        </section>
      </PageSkeleton>
    </>
  )
}

function TrainPlanBones() {
  return (
    <div className="train-exercises" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((row) => <Bone key={row} height="1rem" style={{ margin: '0.75rem 0' }} />)}
    </div>
  )
}

type TodayLightTone = 'full' | 'short' | 'brief' | 'minimum'

function TodayLight({ tone, reduced }: { tone: TodayLightTone | null; reduced: boolean }) {
  const [history, setHistory] = useState<{
    base: TodayLightTone | null
    current: TodayLightTone | null
    prev: TodayLightTone | null
  }>({ base: null, current: null, prev: null })

  if (tone && tone !== history.current) {
    setHistory({
      base: history.base ?? tone,
      current: tone,
      prev: history.current,
    })
  }

  const prev = history.prev && history.prev !== tone ? history.prev : undefined
  const base = history.base && history.base !== tone && history.base !== prev ? history.base : undefined

  return (
    <AnimatePresence initial={false}>
      {tone && (
        <motion.span
          key={tone}
          className="today-light"
          data-light={tone}
          data-prev-light={prev}
          data-base-light={base}
          aria-hidden="true"
          initial={{ opacity: 0, zIndex: -1 }}
          animate={{ opacity: 1, zIndex: -1 }}
          exit={{ opacity: 0.99, zIndex: -2 }}
          transition={{ duration: reduced ? 0 : FADE.in }}
        />
      )}
    </AnimatePresence>
  )
}

// One read of the day's last best sets, shared by the list and its preview in the Shorten sheet.
function DayHistory({ uid, template, dayIndex, children }: {
  uid: string | undefined
  template: WorkoutTemplate | null
  dayIndex: number
  children: (best: TemplateExerciseHistoryMap | null) => ReactNode
}) {
  return children(useDayHistory(uid, template, dayIndex))
}


const emptyChoice: TodayChoice = { key: null, pick: null, straight: true, fullSets: false, proposals: [] }
const EMPTY_WORKOUTS: WorkoutSummary[] = []

export default function DashboardPage() {
  const { user } = useAuthStore()
  usePassiveActiveSessionSync(user?.uid)
  const closing = usePendingFinish(user?.uid)
  const waitingForFinish = closing !== null
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const { profile, setActivePlan, refreshActivePlan, activePlanEpoch } = useProfileStore()
  const units = profile?.units ?? 'kg'
  const storeActive = useWorkoutStore((state) => state.active)
  const displaced = useWorkoutStore((state) => state.displaced)
  const navigate = useNavigate()
  const {
    workouts: snapshotWorkouts,
    uid: snapshotUid,
    ready: snapshotReady,
    setSnapshot,
  } = useDashboardStore()
  const ownsSnapshot = snapshotUid === user?.uid
  const workouts = ownsSnapshot ? snapshotWorkouts : EMPTY_WORKOUTS
  const dashboardReady = ownsSnapshot && snapshotReady
  const [openingWorkout, setOpeningWorkout] = useState(false)
  // The last plans keep Train still on return; loadTemplates refreshes them behind it.
  const [cachedPlans] = useState(() => {
    const plans = useDashboardStore.getState().plans
    return user && plans && plans.uid === user.uid ? plans : null
  })
  const [templatesResource, setTemplatesResource] = useState<TemplatesResource>({
    uid: user?.uid ?? null,
    state: cachedPlans ? { status: 'success', data: cachedPlans.templates } : { status: 'loading' },
  })
  // Set when a start finds the day changed; Train then waits for another choice.
  const [unavailableUid, setUnavailableUid] = useState<string | null>(null)
  const [workoutPickerOpen, setWorkoutPickerOpen] = useState(false)
  const visit = locationVisitKey(useLocation())
  const [todayChoice, setChoice] = useState<TodayChoice>(() => {
    const saved = useDashboardStore.getState().timeChoice
    return saved?.uid === user?.uid && saved?.visit === visit ? saved.choice : emptyChoice
  })
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const { planRef, captureRows } = useTodayReflow(todayChoice, reduced)
  function setTodayChoice(choice: TodayChoice) {
    setChoice(choice)
    if (user) useDashboardStore.setState({ timeChoice: { uid: user.uid, visit, choice } })
  }
  const [clock, setClock] = useState(() => Date.now())
  const [clockPicked, setClockPicked] = useState(false)
  useEffect(() => {
    if (!clockPicked) return
    const tick = () => setClock(Date.now())
    const shown = () => { if (document.visibilityState === 'visible') tick() }
    const timer = window.setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', shown)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', shown)
    }
  }, [clockPicked])
  const [skipping, setSkipping] = useState(false)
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
    const plansEpoch = useDashboardStore.getState().plansEpoch

    getTemplates(uid)
      .then((data) => {
        if (!templatesMountedRef.current || requestId !== templatesRequestRef.current) return
        setTemplatesResource({ uid, state: { status: 'success', data }, fresh: true, epoch })
        useDashboardStore.getState().setPlans(uid, data, plansEpoch)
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
    if (waitingForFinish) {
      // A read before Finish commits would offer Start for the day just completed.
      snapshotRequestRef.current++
      useDashboardStore.getState().invalidateDashboard(user.uid)
      return
    }
    void Promise.resolve()
      .then(() => fetchData(user.uid))
  }, [dashboardLoadAttempt, user, fetchData, waitingForFinish])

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
  }, [user?.uid])

  const templatesState: DataState<WorkoutTemplate[]> =
    templatesResource.uid === user?.uid
      ? templatesResource.state
      : { status: 'loading' }
  const templates = templatesState.status === 'success' ? templatesState.data : []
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
  const quickPlanDayId = quickTemplateDay ? planDayIdOf(quickTemplateDay, quickTemplateDayIndex) : null
  const readinessState: DataState<ReadinessEntry | null> =
    readinessResource.uid === user?.uid
      ? readinessResource.state
      : { status: 'loading' }
  const readinessEntry = readinessState.status === 'success' ? readinessState.data : null
  const dayKey = quickTemplateDay ? JSON.stringify([user?.uid, quickTemplate?.id, quickPlanDayId]) : null
  const dayChoice = todayChoice.key === dayKey ? todayChoice : emptyChoice
  const userExerciseMeta = useMemo(
    () => new Map(userExerciseList.map((exercise) => [`user:${exercise.id}`, exercise])),
    [userExerciseList],
  )
  const canPlanToday = !hasActiveSession && Boolean(quickTemplate && quickTemplateDay?.exercises.length)
  const renderNowMs = Math.floor(Date.now() / 60_000) * 60_000
  const baseRecommendations = useMemo(() => {
    if (!canPlanToday || !quickTemplate) return null
    const baseOpts = {
      userExercises: userExerciseMeta,
      templateId: quickTemplate.id,
      planDayId: quickPlanDayId,
    }
    const usualPlan = buildNextSessionRecommendation(quickTemplate, quickTemplateDayIndex, readinessEntry, workouts, renderNowMs, units, {
      ...baseOpts, budgetMin: null, straight: true, fullSets: false,
    })
    const fullPlan = buildNextSessionRecommendation(quickTemplate, quickTemplateDayIndex, readinessEntry, workouts, renderNowMs, units, {
      ...baseOpts, budgetMin: null, straight: true, fullSets: true,
    })
    return {
      usualPlan,
      fullPlan,
      usual: Math.ceil(usualPlan.compression.estimateSec / 60),
      full: Math.ceil(fullPlan.compression.estimateSec / 60),
    }
  }, [canPlanToday, quickTemplate, quickTemplateDayIndex, quickPlanDayId, readinessEntry, workouts, units, userExerciseMeta, renderNowMs])

  const dayPickBudget = pickBudget(dayChoice.pick, clock)
  const canMerge = useMemo(() => {
    if (!canPlanToday || !quickTemplate || dayPickBudget === null) return false
    const rec = buildNextSessionRecommendation(quickTemplate, quickTemplateDayIndex, readinessEntry, workouts, renderNowMs, units, {
      budgetMin: dayPickBudget, straight: false, fullSets: dayChoice.fullSets,
      userExercises: userExerciseMeta, templateId: quickTemplate.id, planDayId: quickPlanDayId,
    })
    return mergesSupersets(rec)
  }, [canPlanToday, quickTemplate, quickTemplateDayIndex, quickPlanDayId, readinessEntry, workouts, units, userExerciseMeta, dayPickBudget, dayChoice.fullSets, renderNowMs])

  const effectiveStraight = !canMerge || dayChoice.straight
  const todayPlan = useMemo(() => {
    if (!canPlanToday || !quickTemplate) return null
    if (dayPickBudget === null && effectiveStraight && baseRecommendations) {
      return dayChoice.fullSets ? baseRecommendations.fullPlan : baseRecommendations.usualPlan
    }
    return buildNextSessionRecommendation(quickTemplate, quickTemplateDayIndex, readinessEntry, workouts, renderNowMs, units, {
      budgetMin: dayPickBudget, straight: effectiveStraight, fullSets: dayChoice.fullSets,
      userExercises: userExerciseMeta, templateId: quickTemplate.id, planDayId: quickPlanDayId,
    })
  }, [canPlanToday, quickTemplate, quickTemplateDayIndex, quickPlanDayId, readinessEntry, workouts, units, userExerciseMeta, dayPickBudget, effectiveStraight, dayChoice.fullSets, baseRecommendations, renderNowMs])

  const minimum = useMemo(() => {
    if (!canPlanToday || !quickTemplate) return 0
    const rec = buildNextSessionRecommendation(quickTemplate, quickTemplateDayIndex, readinessEntry, workouts, renderNowMs, units, {
      budgetMin: 1, straight: effectiveStraight, fullSets: false,
      userExercises: userExerciseMeta, templateId: quickTemplate.id, planDayId: quickPlanDayId,
    })
    return Math.ceil(rec.compression.estimateSec / 60)
  }, [canPlanToday, quickTemplate, quickTemplateDayIndex, quickPlanDayId, readinessEntry, workouts, units, userExerciseMeta, effectiveStraight, renderNowMs])

  async function handleOpenWorkout() {
    if (!user || openingWorkout) return
    const isCurrent = captureDashboardScope(user.uid)
    const entry = window.history.state?.key
    setOpeningWorkout(true)
    try {
      await preloadRouteByPath('/workout/new')
    } finally {
      // React keeps this page mounted while the next one loads; the history entry changes as soon as the user leaves.
      if (isCurrent() && window.history.state?.key === entry) {
        navigate('/workout/new', hasActiveSession ? undefined : { state: { startNew: user.uid } })
      }
      setOpeningWorkout(false)
    }
  }

  if (closing) {
    const workout = closing === 'unreadable' ? null : closing.session
    const busy = closing === 'unreadable' ? null : closing.busy
    const rows = workout ? finishReview(workout).rows : []
    return <div className="dashboard-page today-page">
      <TrainSubNav current="/dashboard" />
      <section className="train-hero">
        <header className="train-head train-pending">
          <TodayLight tone="full" reduced={reduced} />
          {!busy && <p role={workout ? 'status' : 'alert'} className="train-meta">{workout ? 'Save not confirmed' : 'Could not check workout'}</p>}
          <h1 className="train-title">{workout?.label?.trim() || 'Workout'}</h1>
        </header>
        <div className="train-plan train-free-rows">
          {rows.map(row => <div key={row.index}><span>{row.name}</span><span>{setCount(row.count)}</span></div>)}
        </div>
        <div className="train-side">
          <section className="train-dock">
            <button type="button" className="workout-set-panel-action" disabled={!!busy} onClick={workoutMove(() => navigate('/workout/new'))}>
              {busy ? <><LoaderCircle size={18} aria-hidden="true" /><span role="status">{busy}</span></> : workout ? 'Check save' : 'Check workout'}
            </button>
          </section>
        </div>
      </section>
    </div>
  }
  if (displaced && displaced.uid === user?.uid) {
    return (
      <section className="mx-auto max-w-lg py-8">
        <h1 className="text-2xl font-semibold">Unsynced workout</h1>
        <p className="my-4" role="alert">This workout is no longer active. Review your local changes before starting or resuming a workout.</p>
        <Button type="button" onClick={() => navigate('/workout/new')}>Review local changes</Button>
      </section>
    )
  }

  if (!hasActiveSession && dashboardError && !dashboardReady) {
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

  if (!hasActiveSession && !dashboardReady && !!user) {
    return <DashboardLoadingSkeleton />
  }

  const weeklyGoal = profile?.weeklyGoal ?? 3
  const today = new Date()
  const week = weekMeasure(workouts, today, calcVolume)
  const noPlans = templatesState.status === 'success' && !plansPending && templatesResource.fresh && templates.length === 0
  const plansLoading = !hasActiveSession && (templatesState.status === 'loading' || plansPending ||
    (templatesState.status === 'success' && !templates.length && !templatesResource.fresh))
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
  const quickTemplateHasExercises = Boolean(quickTemplateDay)
  // The time chosen today belongs to the day on screen; another day starts from Usual.
  const todayOptions = (budgetMin: number | null, straight: boolean, fullSets: boolean): TodayOptions => ({
    budgetMin, straight, fullSets, userExercises: userExerciseMeta,
    templateId: quickTemplate?.id ?? null, planDayId: quickPlanDayId,
  })
  const planToday = (budgetMin: number | null, straight: boolean, fullSets: boolean, at = Date.now()) => quickTemplate && quickTemplateDay?.exercises.length
    ? buildNextSessionRecommendation(quickTemplate, quickTemplateDayIndex, readinessEntry, workouts, at, units, todayOptions(budgetMin, straight, fullSets))
    : null
  const merges = (pick: CutPick, fullSets: boolean, at: number) => {
    const budget = pickBudget(pick, at)
    return budget !== null && mergesSupersets(planToday(budget, false, fullSets, at))
  }
  const clockShown = dayChoice.pick?.kind === 'clock' && !hasActiveSession
  if (clockShown !== clockPicked) {
    setClockPicked(clockShown)
    if (clockShown) setClock(Date.now())
  }
  const choice = { ...dayChoice, straight: effectiveStraight }
  const budgetMin = dayPickBudget
  const passed = choice.pick?.kind === 'clock' && choice.pick.at <= clock
  const usual = baseRecommendations?.usual ?? 0
  const full = baseRecommendations?.full ?? 0
  const selectedMin = budgetMin ?? (choice.fullSets ? full : usual)
  const tooShort = passed || todayPlan?.compression.fits === false
  function chooseTime(asked: CutPick, keepSeparate: boolean, from: TodayChoice = choice) {
    const now = Date.now()
    const { pick, fullSets } = asked === null || asked === from.pick ? from : todayPick(asked, now, usual, full)
    const straight = keepSeparate || !merges(pick, fullSets, now)
    const budget = pickBudget(pick, now)
    setClock(now)
    captureRows()
    setTodayChoice({ key: dayKey, pick, straight, fullSets, proposals: [...from.proposals, { budgetMin: budget, mode: proposalMode(planToday(budget, straight, fullSets, now), budget) }].slice(-12) })
  }
  function returnTo(from: TodayChoice) {
    setClock(Date.now())
    captureRows()
    setTodayChoice(from)
  }
  function startToday(action: 'start' | 'retry' | 'confirm' = 'start') {
    const at = Date.now()
    const timed = choice.pick?.kind === 'clock'
    if (timed) setClock(at)
    const changedTarget = action === 'confirm' && (pendingLaunch?.requestKey !== quickTemplateRequestKey
      || (!timed && (pendingLaunch?.launch?.compression?.budgetMin ?? null) !== budgetMin))
    const current = prepareTodayStart({
      pick: choice.pick, at, shown: action === 'confirm' ? pendingLaunch?.launch?.items : todayPlan?.launch,
      checkedIn: readinessEntry !== null, proposals: choice.proposals,
      recommend: budget => planToday(budget, dayChoice.straight || !merges(choice.pick, choice.fullSets, at), choice.fullSets, at),
    })
    if (changedTarget || current.status !== 'ready') {
      if (action === 'confirm') cancelTemplateLaunch()
      if (current.status === 'unavailable') toast.error(current.message)
      else toast.message('Time changed. Review the workout before starting.')
      return
    }
    if (action === 'confirm') void confirmTemplateLaunch(timed ? current.launch : undefined)
    else if (action === 'retry') void retryTemplateLaunch(current.launch ?? null)
    else launchSelectedWorkout(current.launch)
  }
  function skipToday(event: MouseEvent<HTMLButtonElement>) {
    if (!navigator.onLine) {
      toast.error('You’re offline. Reconnect and try again.')
      return
    }
    workoutMove(saveSkip, 'train')(event)
  }
  async function saveSkip() {
    if (!user || !quickTemplate || !quickTemplateDay || skipping) return
    setSkipping(true)
    try {
      await recordPlanSkip(user.uid, quickTemplate.id, planDayIdOf(quickTemplateDay, quickTemplateDayIndex))
      toast.success(`Skipped today. ${quickTemplateDayName} stays next.`)
      setTodayChoice(emptyChoice)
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
    setTodayChoice(emptyChoice)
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
  const latestWorkout = workouts[0] ?? null
  const supportLine = !hasActiveSession && latestWorkout
    ? `Last: ${workoutTitle(latestWorkout)} · ${formatDate(latestWorkout.startedAt)}`
    : null

  const doneToday = !plansLoading && !hasActiveSession ? workoutToday(workouts, today) : null
  const weekClosed = !plansLoading && !hasActiveSession && !doneToday && !workoutPicked && week.done >= weeklyGoal
  const openResult = () => {
    if (doneToday) navigate(`/workout/${doneToday.id}`, {
      state: { from: 'train', workoutPreview: doneToday, previewUid: user?.uid },
    })
  }
  const sessionLabel = active ? active.label?.trim() || 'Workout' : null
  const record = latestRecord(workouts, today.getTime())

  const todayControls = !hasActiveSession && todayPlan && quickTemplateDay
  const plannedSets = quickTemplateDay?.exercises.reduce((sum, exercise) => sum + exercise.sets, 0) ?? 0
  const starting = quickTemplateLaunchOperation?.status === 'pending'
  const openExercise = (exercise: { exerciseSource: string; exerciseId: string }) => navigate(`/exercises/${exercise.exerciseSource}/${exercise.exerciseId}`, { state: { from: 'train' } })
  const canChange = templatesState.status === 'success' && templates.some((template) => template.days.some((day) => day.exercises.length > 0))
  // The plan's name stands once: on this line, or in the title of a one-day plan, which a closed week's title replaces.
  const linePlan = active ? templates.find((template) => template.id === active.templateId) : quickTemplate
  const planLineName = !linePlan || (linePlan.days.length === 1 && !weekClosed)
    ? 'Plans'
    : active || weekClosed ? linePlan.name : `${linePlan.name} · Day ${quickTemplateDayIndex + 1} of ${linePlan.days.length}`
  const count = todayPlan?.compression.sets.reduce((sum, sets) => sum + sets, 0) ?? 0
  const fraction = selectedMin >= full ? 1 : (selectedMin - minimum) / Math.max(1, full - minimum)
  const light: TodayLightTone = fraction >= 0.75 ? 'full' : fraction >= 0.28 ? 'short' : fraction > 0.05 ? 'brief' : 'minimum'
  const first = !active && noPlans && !unavailable
  const nextName = doneToday && quickTemplateDayName ? `Start ${quickTemplateDayName}` : null
  const openEmpty = () => {
    setWorkoutPickerOpen(false)
    void handleOpenWorkout().catch(() => undefined)
  }
  const dock = active ? (
    <section className="train-dock" aria-label="Active workout">
      <div className="train-dock-actions">
        <SessionTimeLine session={active} userExercises={userExerciseMeta} chip onOpen={() => navigate('/workout/new', { state: { cut: active.sessionId } })} />
        <button type="button" onClick={workoutMove(() => navigate('/workout/new'))} className="workout-set-panel-action">
          Return to workout
        </button>
      </div>
    </section>
  ) : (
    <section className="train-dock" aria-label="Start">
      {quickTemplateLaunchOperation?.status === 'error' && quickTemplateLaunchErrorId && (
        <ActionFeedback
          id={quickTemplateLaunchErrorId}
          status="error"
          message={quickTemplateLaunchOperation.errorMessage ?? 'Could not start the plan.'}
          onRetry={() => startToday('retry')}
          onDismiss={dismissTemplateLaunchError}
          className="dashboard-quick-plan-feedback"
        />
      )}
      <div className="train-dock-actions">
        {plansLoading ? <Bone height="3.25rem" /> : quickTemplateDay && quickTemplateHasExercises && quickTemplateRequestKey ? (
          tooShort ? (
            <>
              <button type="button" className="workout-set-panel-action" data-quiet onClick={skipToday} disabled={skipping}>
                {skipping ? 'Skipping…' : 'Skip today'}
              </button>
              <button type="button" className="workout-set-panel-action" disabled={skipping}
                onClick={workoutMove(() => chooseTime({ kind: 'left', min: minimum > MAX_BUDGET ? full : minimum }, choice.straight), 'train')}>
                {minimum > MAX_BUDGET ? 'Use full time' : `Use ${minimum} min`}
              </button>
            </>
          ) : (
            <button type="button" onClick={workoutMove(startToday, 'train')} disabled={launchingTemplateId !== null || skipping}
              aria-label={starting || nextName ? undefined : `Start workout · ${quickTemplateDayName}`}
              aria-busy={starting || undefined}
              aria-describedby={quickTemplateLaunchOperation?.status === 'error' ? quickTemplateLaunchErrorId : undefined}
              className="workout-set-panel-action">
              {starting ? 'Starting…' : nextName ? <span className="start-next">{nextName}</span> : 'Start workout'}
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={workoutMove(() => { void handleOpenWorkout().catch(() => undefined) }, 'train')}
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
    <DayHistory uid={user?.uid} template={active ? null : quickTemplate} dayIndex={quickTemplateDayIndex}>
      {(best) => (
        <div className="dashboard-page today-page">
            <TrainSubNav current="/dashboard" />
            {first ? (
              <>
                <FirstToday onCreated={handleRetryTemplates} onEmpty={openEmpty} opening={openingWorkout} result={doneToday && <>
                  <header className="train-free-result">
                    <time>{formatSavedWorkoutDate(doneToday.startedAt)}</time>
                    <h1 className="train-title">{workoutTitle(doneToday)}</h1>
                    <button type="button" onClick={openResult}>
                      <span>{workoutReceipt(doneToday)}</span><strong>View result <ChevronRight size={16} aria-hidden="true" /></strong>
                    </button>
                  </header>
                  <div className="train-free-rows">
                    {doneToday.exercises.map((row, i) => <div key={i}>
                      <span>{doneToday.exercises.length === 1 && row.sets.length === 1 ? 'Set 1' : row.name}</span>
                      <span>{savedBest(row, units)}</span>
                    </div>)}
                  </div>
                </>} />
                {!doneToday && supportLine && <p className="train-meta">{supportLine}</p>}
                {workouts.length > 0 && <TrainWeek week={week} goal={weeklyGoal} />}
                {doneToday && dock}
              </>
            ) : (
            <section className="train-hero" data-after-workout={!!doneToday || undefined}>
              <header className="train-head" inert={skipping || starting}>
                {doneToday && <button type="button" className="train-receipt" onClick={openResult}
                  aria-label={`View result · ${workoutTitle(doneToday)} · ${workoutReceipt(doneToday)}`}>
                  <History size={16} aria-hidden="true" />
                  <strong>{workoutTitle(doneToday)}</strong>
                  <span>· {workoutReceipt(doneToday)}</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>}
                <TodayLight tone={todayPlan ? light : null} reduced={reduced} />
                {doneToday && quickTemplateDay && <p className="train-up-next">Up next</p>}
                <div className="today-summary">
                <h1 className="train-title" data-long={(quickTemplateDayName?.length ?? 0) > 24 || undefined}>
                  {plansLoading
                    ? <Bone width="9rem" height="2.25rem" />
                    : sessionLabel ?? (weekClosed
                        ? 'Week done'
                        : quickTemplateDayName ?? `${getGreeting(new Date())}, ${profile?.displayName ?? 'athlete'}`)}
                </h1>
                {todayPlan && !weekClosed && <div className="today-count" aria-live="polite" aria-atomic="true">
                  <strong>{count}</strong> {count < plannedSets && `of ${plannedSets} `}{pluralize(plannedSets, 'set', 'sets')}
                </div>}
                </div>
                {plansLoading
                  ? supportLine ? <p className="train-meta">{supportLine}</p> : <Bone width="11rem" height="0.875rem" />
                  : active
                    ? <p className="train-meta train-state">In progress · <ElapsedSessionTimer startedAt={active.startedAt} className="tabular-nums" /></p>
                    : todayControls && todayPlan.breakDays !== null
                        ? <p className="train-meta train-state">{todayPlan.breakDays} days since your last workout{todayPlan.exercises.some((exercise) => exercise.setsDelta < 0) && ' · fewer sets today'}</p>
                        : !doneToday && !quickTemplate && supportLine && <p className="train-meta">{supportLine}</p>}
                {!plansLoading && (active ? (
                  linePlan && linePlan.days.length > 1 && <button type="button" className="train-plan-line" onClick={() => navigate('/templates')}>
                    <span>{planLineName}</span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                ) : (canChange || planLineName !== 'Plans') && (
                  <div className="train-plan-row">
                    <span>{planLineName === 'Plans' ? '' : planLineName}</span>
                    {canChange && (
                      <button
                        type="button"
                        className="time-control-action"
                        aria-label="Change workout"
                        aria-haspopup="dialog"
                        onClick={() => setWorkoutPickerOpen(true)}
                        disabled={launchingTemplateId !== null || skipping}
                      >
                        Change
                      </button>
                    )}
                  </div>
                ))}
                {todayControls && (
                  <>
                    {weekClosed && <h2 className="train-next-head"><span>Next</span> {quickTemplateDayName}</h2>}
                    <TrainTimeControl key={dayKey} today={todayPlan} choice={choice} now={clock} minimum={minimum}
                      usual={usual} full={full} selected={selectedMin}
                      canMerge={canMerge} disabled={skipping || starting} onBack={returnTo}
                      onPick={(pick, grouped, from = choice) => chooseTime(pick, grouped === undefined ? from.straight : !grouped, from)} />
                  </>
                )}
              </header>

              <div ref={planRef} className="train-plan">
                {record && !active && !doneToday && (
                  <p className="train-record">
                    {recordLine(record, today, (kg) => `${kgStringToDisplayWeight(String(kg), units)} ${units}`)}
                  </p>
                )}
                {plansLoading ? <TrainPlanBones /> : active ? (
                  <TrainLive session={active} units={units} onOpen={() => navigate('/workout/new')} />
                ) : weekClosed && choice.pick === null ? (
                  <div className="train-exercises">
                    {[...week.workouts].reverse().map((workout) => (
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
                ) : quickTemplate && todayControls ? (
                  <TodayList
                    key={quickTemplateRequestKey}
                    template={quickTemplate}
                    dayIndex={quickTemplateDayIndex}
                    today={todayPlan}
                    best={best}
                    units={units}
                    onOpen={openExercise}
                  />
                ) : (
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
                        : 'You can still start an empty workout.'}
                    </span>
                    {templatesState.status === 'error' && (
                      <button type="button" className="dashboard-planned-start-change" onClick={handleRetryTemplates}>
                        Try again
                      </button>
                    )}
                  </div>
                )}

                {!active && !plansLoading && <TrainWeek week={week} goal={weeklyGoal} />}

                {!isDesktop && dock}
              </div>

              {isDesktop && <div className="train-side">{dock}</div>}
            </section>
            )}
          {!hasActiveSession && <ReadinessWidget onStateChange={handleReadinessStateChange} />}

          <AnimatePresence>
          {workoutPickerOpen && templatesState.status === 'success' && (
            <WorkoutPickerDialog
              key="workout-picker"
              templates={templates}
              selected={selectionTarget}
              onChoose={chooseWorkout}
              onCancel={() => setWorkoutPickerOpen(false)}
              onEdit={editPickerPlan}
              onEmpty={openEmpty}
            />
          )}
          </AnimatePresence>

          <TemplateLaunchConfirmDialog
            open={pendingLaunch !== null}
            onConfirm={() => startToday('confirm')}
            onCancel={cancelTemplateLaunch}
          />
        </div>
      )}
    </DayHistory>
  )
}
