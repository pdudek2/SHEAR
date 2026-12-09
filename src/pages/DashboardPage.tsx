import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import { Check, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import ReadinessWidget from '../components/ReadinessWidget'
import { TrainTimeControl, TrainTimeSheet } from '../components/TimeControl'
import { TodayList, TrainLive, TrainWeek } from '../components/TrainList'
import { SessionTimeLine } from '../components/workout/SessionList'
import { buildNextSessionRecommendation, mergesSupersets, todayLaunch, type TodayOptions } from '../shared/nextSessionRecommendation'
import type { CompressionProposal } from '../shared/compressionRecord'
import { planDayId as planDayIdOf, planDayName } from '../shared/planDay'
import { offeredMinutes, pickBudget, type CutPick } from '../shared/sessionCut'
import { useUserExercises } from '../hooks/useUserExercises'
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
import {
  getRecentWorkouts, retryWorkoutMaterialization,
  calcStreak, calcVolume, type WorkoutSummary,
} from '../lib/workoutService'
import { getCappedWorkoutFinishedAt, hasRecordedDuration } from '../lib/sessionDuration'
import { pluralize } from '../lib/pluralize'
import { workoutTitle } from '../lib/workoutCopy'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'
import { useProfileStore } from '../store/profileStore'
import { useWorkoutStore } from '../store/workoutStore'
import type { DataState } from '../types/dataState'
import { formatCompactVolume, kgStringToDisplayWeight } from '../lib/weightUnits'
import { ElapsedSessionTimer } from '../components/ActiveWorkoutReturnBar'
import { latestRecord, recordLine } from '../shared/workoutMoments'
import { getGreeting, weekMeasure, weekdayLabel, workoutToday } from '../shared/week'
import { activePlanDay, choiceStamp } from '../shared/activePlan'
import PastePlanSheet from '../components/PastePlanSheet'
import { useStarterPlan } from '../hooks/useStarterPlan'
import { readLandingPlan } from '../lib/landingPlanStorage'
import { importPlanText } from '../shared/planImport'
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
    <PageSkeleton label="Loading dashboard..." className="dashboard-page">
      <section className="train-hero">
        <div className="train-head">
          <Bone width="9rem" height="2.25rem" />
          <Bone width="11rem" height="0.875rem" />
        </div>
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

// One read of the day's last best sets, shared by the list and its preview in the Shorten sheet.
function DayHistory({ uid, template, dayIndex, children }: {
  uid: string | undefined
  template: WorkoutTemplate | null
  dayIndex: number
  children: (best: TemplateExerciseHistoryMap | null) => ReactNode
}) {
  return children(useDayHistory(uid, template, dayIndex))
}

interface TodayChoice { key: string | null; pick: CutPick; straight: boolean; fullSets: boolean; proposals: CompressionProposal[] }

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
    uid: snapshotUid,
    ready: snapshotReady,
    setSnapshot,
  } = useDashboardStore()
  const ownsSnapshot = snapshotUid === user?.uid
  const workouts = ownsSnapshot ? snapshotWorkouts : []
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
  const [todayChoice, setTodayChoice] = useState<TodayChoice>({ key: null, pick: null, straight: true, fullSets: false, proposals: [] })
  // A finish time leaves fewer minutes as the clock runs; Train follows it each minute and on return to the tab.
  const [clock, setClock] = useState(() => Date.now())
  // Set in render while the shown day holds a finish time and no session runs; the clock is read again when it starts.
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
  const [timeOpen, setTimeOpen] = useState(false)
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
  // A workout started on another device closes the Shorten sheet; it must not come back when that workout ends.
  if (timeOpen && hasActiveSession) setTimeOpen(false)
  const handleReadinessStateChange = useCallback((state: DataState<ReadinessEntry | null>) => {
    setReadinessResource({ uid: user?.uid ?? null, state })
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
  const today = new Date()
  const week = weekMeasure(workouts, today, calcVolume)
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
  const dayChoice: TodayChoice = todayChoice.key === quickTemplateRequestKey ? todayChoice : { key: quickTemplateRequestKey, pick: null, straight: true, fullSets: false, proposals: [] }
  const userExerciseMeta = new Map(userExerciseList.map((exercise) => [`user:${exercise.id}`, exercise]))
  const todayOptions = (budgetMin: number | null, straight: boolean, fullSets: boolean): TodayOptions => ({
    budgetMin, straight, fullSets, userExercises: userExerciseMeta,
    templateId: quickTemplate?.id ?? null, planDayId: quickTemplateDay ? planDayIdOf(quickTemplateDay, quickTemplateDayIndex) : null,
  })
  const readinessEntry = readinessState.status === 'success' ? readinessState.data : null
  const planToday = (budgetMin: number | null, straight: boolean, fullSets: boolean) => quickTemplate && quickTemplateDay?.exercises.length
    ? buildNextSessionRecommendation(quickTemplate, quickTemplateDayIndex, readinessEntry, workouts, Date.now(), units, todayOptions(budgetMin, straight, fullSets))
    : null
  const minutesFor = (pick: CutPick, straight: boolean, fullSets: boolean) => offeredMinutes((left) => planToday(left, straight, fullSets)?.compression, pick)
  const merges = (pick: CutPick, fullSets: boolean, at: number) => {
    const budget = pickBudget(pick, at)
    return budget !== null && mergesSupersets(planToday(budget, false, fullSets))
  }
  const clockShown = dayChoice.pick?.kind === 'clock' && !hasActiveSession
  if (clockShown !== clockPicked) {
    setClockPicked(clockShown)
    if (clockShown) setClock(Date.now())
  }
  // Minutes the day stops offering (Full sets off after a break, a load landing late) fall back to Usual. The Supersets
  // switch counts only while it shows; with a session running Train builds no day.
  const askedMerge = !hasActiveSession && merges(dayChoice.pick, dayChoice.fullSets, clock)
  const askedStraight = askedMerge ? dayChoice.straight : true
  // Needed to check a minutes pick, or for the open sheet.
  const minutesOffered = hasActiveSession || (dayChoice.pick?.kind !== 'left' && !timeOpen) ? [] : minutesFor(dayChoice.pick, askedStraight, dayChoice.fullSets)
  const kept = dayChoice.pick?.kind !== 'left' || hasActiveSession || minutesOffered.includes(dayChoice.pick.min)
  const choice: TodayChoice = kept ? dayChoice : { ...dayChoice, pick: null, straight: true }
  const budgetMin = pickBudget(choice.pick, clock)
  const passed = choice.pick?.kind === 'clock' && choice.pick.at <= clock
  const todayPlan = hasActiveSession ? null : planToday(budgetMin, choice.straight, choice.fullSets)
  const canMerge = kept && askedMerge
  const proposalMode = (plan: typeof todayPlan, budget: number | null): CompressionProposal['mode'] => (budget === null ? 'usual' : plan?.record?.mode ?? 'usual')
  function chooseTime(asked: CutPick, grouping: boolean, fullSets = choice.fullSets) {
    const now = Date.now()
    const shown = merges(asked, fullSets, now) ? grouping : true
    const pick = asked?.kind === 'left' && !minutesFor(asked, shown, fullSets).includes(asked.min) ? null : asked
    const straight = pick === null ? true : grouping
    const budget = pickBudget(pick, now)
    setClock(now)
    setTodayChoice({ key: quickTemplateRequestKey, pick, straight, fullSets, proposals: [...choice.proposals, { budgetMin: budget, mode: proposalMode(planToday(budget, straight, fullSets), budget) }].slice(-12) })
  }
  // A finish time is measured again at the tap, also on a retry; a version it changed since the choice joins the proposals.
  function launchNow() {
    const budget = pickBudget(choice.pick, Date.now())
    const plan = planToday(budget, choice.straight, choice.fullSets)
    const mode = proposalMode(plan, budget)
    const proposals = choice.proposals.length && choice.proposals.at(-1)!.mode !== mode ? [...choice.proposals, { budgetMin: budget, mode }].slice(-12) : choice.proposals
    return todayLaunch(plan, readinessEntry !== null, { budgetMin: budget, proposals })
  }
  function startToday() {
    launchSelectedWorkout(launchNow())
  }
  async function skipToday() {
    if (!user || !quickTemplate || !quickTemplateDay || skipping) return
    setSkipping(true)
    try {
      await recordPlanSkip(user.uid, quickTemplate.id, planDayIdOf(quickTemplateDay, quickTemplateDayIndex))
      toast.success(`Skipped today. ${quickTemplateDayName} stays next.`)
      setTodayChoice({ key: quickTemplateRequestKey, pick: null, straight: true, fullSets: false, proposals: [] })
      setTimeOpen(false)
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
  const latestWorkout = workouts[0] ?? null
  const supportLine = !hasActiveSession && latestWorkout
    ? `Last: ${workoutTitle(latestWorkout)} · ${formatDate(latestWorkout.startedAt)}`
    : null

  // Picking a workout means the next session matters more than the finished week.
  const weekClosed = !plansLoading && !hasActiveSession && !workoutPicked && week.done >= weeklyGoal
  // After today's workout the plan's next day is what comes next, not a second session today.
  // A new account has no plans and no workouts: the way in matters more than Plans or an empty week.
  // Plans still loading count as none, so the two do not flash before the empty list arrives.
  const emptyAccount = !hasActiveSession && (noPlans || templatesState.status === 'loading') && workouts.length === 0
  const doneToday = !plansLoading && !hasActiveSession && !weekClosed && quickTemplateDay ? workoutToday(workouts, today) : null
  const doneTodaySets = doneToday?.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0) ?? 0
  const doneMinutes = doneToday && hasRecordedDuration(doneToday.startedAt, doneToday.finishedAt)
    ? Math.round((getCappedWorkoutFinishedAt(doneToday.startedAt, doneToday.finishedAt) - doneToday.startedAt) / 60_000)
    : null
  const sessionLabel = active ? active.label?.trim() || 'Workout' : null
  const record = latestRecord(workouts, today.getTime())

  const todayControls = !hasActiveSession && todayPlan && quickTemplateDay
  const plannedSets = quickTemplateDay?.exercises.reduce((sum, exercise) => sum + exercise.sets, 0) ?? 0
  const startLabel = quickTemplateLaunchOperation?.status === 'pending' ? 'Starting…' : `Start ${quickTemplateDayName}`
  const openExercise = (exercise: { exerciseSource: string; exerciseId: string }) => navigate(`/exercises/${exercise.exerciseSource}/${exercise.exerciseId}`)
  const canChange = templatesState.status === 'success' && templates.some((template) => template.days.some((day) => day.exercises.length > 0))
  // The plan's name stands once: on this line, or in the title of a one-day plan, which a closed week's title replaces.
  const linePlan = active ? templates.find((template) => template.id === active.templateId) : quickTemplate
  const planLineName = !linePlan || (linePlan.days.length === 1 && !weekClosed)
    ? 'Plans'
    : active || doneToday || weekClosed ? linePlan.name : `${linePlan.name} · Day ${quickTemplateDayIndex + 1} of ${linePlan.days.length}`
  const timeSheetOpen = timeOpen && !!quickTemplate && !!todayControls
  const openEmpty = () => {
    setWorkoutPickerOpen(false)
    void handleOpenWorkout().catch(() => undefined)
  }
  const dock = active ? (
    <section className="train-dock" aria-label="Active workout">
      <div className="train-dock-actions">
        <SessionTimeLine session={active} userExercises={userExerciseMeta} chip onOpen={() => navigate('/workout/new', { state: { cut: active.sessionId } })} />
        <button type="button" onClick={() => navigate('/workout/new')} className="workout-set-panel-action">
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
          onRetry={() => { void retryTemplateLaunch(launchNow() ?? null) }}
          onDismiss={dismissTemplateLaunchError}
          className="dashboard-quick-plan-feedback"
        />
      )}
      {/* The open sheet has Start and Skip; hidden here, the dock keeps its height under it. */}
      <div className="train-dock-actions" style={timeSheetOpen ? { visibility: 'hidden' } : undefined}>
        {plansLoading ? <Bone height="3.25rem" style={{ borderRadius: '0.9375rem' }} /> : quickTemplateDay && quickTemplateHasExercises && quickTemplateRequestKey ? (
          <>
            {todayControls && <TrainTimeControl today={todayPlan} budgetMin={budgetMin} passed={passed} onOpen={() => setTimeOpen(true)} />}
            {todayControls && budgetMin !== null && !todayPlan.compression.fits && (
              <button type="button" className="workout-set-panel-action" data-quiet onClick={() => { void skipToday() }} disabled={skipping}>
                {skipping ? 'Skipping…' : 'Skip today'}
              </button>
            )}
            <button
              type="button"
              onClick={startToday}
              disabled={launchingTemplateId !== null}
              aria-busy={quickTemplateLaunchOperation?.status === 'pending' ? 'true' : undefined}
              aria-describedby={quickTemplateLaunchOperation?.status === 'error'
                ? quickTemplateLaunchErrorId
                : undefined}
              className="workout-set-panel-action"
            >
              {startLabel}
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
      {!plansLoading && noPlans && (
        <div className="train-choice">
          <button
            type="button"
            className="train-choice-button"
            onClick={() => { void handleOpenWorkout().catch(() => undefined) }}
            disabled={openingWorkout}
          >
            {openingWorkout ? 'Opening workout…' : 'Start empty workout'}
          </button>
        </div>
      )}
    </section>
  )

  return (
    <DayHistory uid={user?.uid} template={active ? null : quickTemplate} dayIndex={quickTemplateDayIndex}>
      {(best) => (
        <div className="dashboard-page">
            {!active && <TrainSubNav current="/dashboard" />}
            <section className="train-hero">
              <header className="train-head">
                <h1 className="train-title">
                  {plansLoading
                    ? <Bone width="9rem" height="2.25rem" />
                    : sessionLabel ?? (doneToday
                      ? workoutTitle(doneToday)
                      : weekClosed
                        ? 'Week done'
                        : quickTemplateDayName ?? `${getGreeting(new Date())}, ${profile?.displayName ?? 'athlete'}`)}
                </h1>
                {plansLoading
                  ? <Bone width="11rem" height="0.875rem" />
                  : active
                    ? <p className="train-meta train-state">In progress · <ElapsedSessionTimer startedAt={active.startedAt} className="tabular-nums" /></p>
                    : doneToday
                      ? (
                        <p className="train-meta train-done">
                          <Check size={15} aria-hidden="true" />
                          Done · {doneTodaySets} {pluralize(doneTodaySets, 'set', 'sets')}{doneMinutes !== null && ` · ${doneMinutes < 1 ? '< 1' : doneMinutes} min`}
                        </p>
                      )
                      : todayControls && todayPlan.breakDays !== null
                        ? <p className="train-meta train-state">{todayPlan.breakDays} days since your last workout{choice.fullSets ? '' : ' · fewer sets today'}</p>
                        : !quickTemplate && supportLine && <p className="train-meta">{supportLine}</p>}
                {!emptyAccount && !plansLoading && (active ? (
                  <button type="button" className="train-plan-line" onClick={() => navigate('/templates')}>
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
                        disabled={launchingTemplateId !== null}
                      >
                        Change
                      </button>
                    )}
                  </div>
                ))}
              </header>

              <div className="train-plan">
                {!emptyAccount && !active && <TrainWeek week={week} goal={weeklyGoal} />}
                {record && !active && (
                  <p className="train-record">
                    {recordLine(record, today, (kg) => `${kgStringToDisplayWeight(String(kg), units)} ${units}`)}
                  </p>
                )}
                {doneToday && <h2 className="train-next-head"><span>Next</span> {quickTemplateDayName}</h2>}
                {plansLoading ? <TrainPlanBones /> : active ? (
                  <TrainLive session={active} units={units} onOpen={() => navigate('/workout/new')} />
                ) : weekClosed ? (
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
                    held={timeSheetOpen}
                    quiet={doneToday !== null}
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

                {!hasActiveSession && <ReadinessWidget onStateChange={handleReadinessStateChange} />}

                {!isDesktop && dock}
              </div>

              {isDesktop && <div className="train-side">{dock}</div>}
            </section>

          <AnimatePresence>
          {timeSheetOpen && (
            <TrainTimeSheet
              key="time-sheet"
              today={todayPlan}
              plannedSets={plannedSets}
              pick={choice.pick}
              minutesOffered={kept || askedStraight ? minutesOffered : minutesFor(null, true, choice.fullSets)}
              budgetMin={budgetMin}
              passed={passed}
              grouped={!choice.straight}
              canMerge={canMerge}
              fullSets={choice.fullSets}
              startLabel={startLabel}
              skipping={skipping}
              preview={<TodayList template={quickTemplate} dayIndex={quickTemplateDayIndex} today={todayPlan} best={best} units={units} />}
              onPick={(pick) => chooseTime(pick, choice.straight)}
              onGrouped={(grouped) => chooseTime(choice.pick, !grouped)}
              onFullSets={(fullSets) => chooseTime(choice.pick, choice.straight, fullSets)}
              onSkip={() => { void skipToday() }}
              onStart={() => { setTimeOpen(false); startToday() }}
              onClose={() => setTimeOpen(false)}
            />
          )}
          </AnimatePresence>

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

          <AnimatePresence>
            {pasting && <PastePlanSheet key="paste-plan" returnTo="/dashboard" onClose={() => setPasting(false)} />}
          </AnimatePresence>

          <TemplateLaunchConfirmDialog
            open={pendingLaunch !== null}
            onConfirm={() => { void confirmTemplateLaunch() }}
            onCancel={cancelTemplateLaunch}
          />
        </div>
      )}
    </DayHistory>
  )
}
