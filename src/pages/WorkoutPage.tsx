import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { ArrowLeftRight, Check, ChevronLeft, ChevronRight, Ellipsis, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useWorkoutStore, type ActiveWorkout, type WorkoutExercise } from '../store/workoutStore'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'
import { createUserExercise, type UserExerciseInput } from '../lib/userExercisesService'
import { useProfileStore } from '../store/profileStore'
import { pluralize } from '../lib/pluralize'
import { getRecentWorkouts } from '../lib/workoutService'
import { recentExercisePicks, type RecentExercisePick } from '../shared/recentExercises'
import { discardWorkoutLifecycle, finishWorkoutLifecycle } from '../lib/workoutLifecycle'
import { finalizeWorkout, WorkoutClosureError } from '../lib/workoutClosureService'
import { hasStoredClosure, readWorkoutClosureIntent, type WorkoutClosureIntent } from '../lib/workoutClosureIntent'
import { hasActiveSessionBackup } from '../lib/activeSessionBackup'
import { confirmedSessionRevision, volatileSessionEdit } from '../lib/activeSessionSaveQueue'
import { getExerciseSessions } from '../lib/exerciseDetailService'
import { useActiveSession, type ClosureUiState } from '../hooks/useActiveSession'
import { useSessionProgression } from '../hooks/useSessionProgression'
import { useUserExercises } from '../hooks/useUserExercises'
import DisplacedWorkoutReview from '../components/workout/DisplacedWorkoutReview'
import { ActiveSessionSyncStatus } from '../components/workout/ActiveSessionSyncStatus'
import { ActionFeedback } from '../components/ActionFeedback'
import { useMediaQuery } from '../hooks/useMediaQuery'
import WorkoutExerciseLedgerItem from '../components/workout/WorkoutExerciseLedgerItem'
import { CollapsedExercise, CollapsedGroup, GroupBlock, SessionTimeLine } from '../components/workout/SessionList'
import { MEMBER_LETTERS, planPositions } from '../components/workout/sessionHelpers'
import ExercisePicker from '../components/ExercisePicker'
import BottomSheet from '../components/BottomSheet'
import { useDayHistory } from '../hooks/useDayHistory'
import { loadWorkoutDetailPage } from '../router/pageLoaders'
import { planDayIndex, planDayName } from '../shared/planDay'
import type { Units } from '../lib/userProfile'
import SessionCutSheet from '../components/SessionCutSheet'
import RollingNumber from '../components/RollingNumber'
import SetProgress from '../components/workout/SetProgress'
import { workoutScrollTarget } from '../shared/workoutViewport'
import OverloadHint from '../components/OverloadHint'
import ConfirmDialog from '../components/ConfirmDialog'
import { Bone, PageSkeleton } from '../components/ui'
import { getTemplate, templateExerciseKey, type WorkoutTemplate } from '../lib/templateService'
import { getReadiness } from '../lib/readinessService'
import { computeReadinessScore, todayKey } from '../shared/readiness'
import { buildProgression, planTarget, sessionHint } from '../shared/progression'
import { countsTowardVolume, workoutVolume } from '../shared/progress'
import { exercises as exerciseDb } from '../data/exercises'
import { isActiveSessionStale } from '../lib/sessionDuration'
import WorkoutSetPanel from '../components/workout/WorkoutSetPanel'
import WorkoutDetailSkeleton from '../components/workout/WorkoutDetailSkeleton'
import { formatCompactVolume, kgToDisplayWeight } from '../lib/weightUnits'
import { completedSetError, loggableSetCount, MAX_SESSION_EXERCISES } from '../shared/workoutLimits'
import { firstUnweightedOpenSet, lastSessionBest, needsWeightConfirm, weightSlip } from '../shared/setInput'
import {
  EXERCISE_CATEGORY_LABELS,
} from '../lib/exerciseLabels'
import { useMobileInteraction } from '../components/MobileInteractionProvider'
import { ElapsedSessionTimer } from '../components/ActiveWorkoutReturnBar'

import { WORKOUT_LABELS, parseWeight, parseReps, backLabel, backTarget, focusExerciseIndex, nextGroupMember, panelSetIndex, removeSetMessage, restAfterSet, restLeftMs, sessionBlocks, templateStartWeight, setPanelLine, setPanelRestLabel, upNextQueue } from '../shared/workoutDisplay'
import { catalogueMeta, sessionRoles } from '../shared/nextSessionRecommendation'

type PendingSetRemoval = { exerciseClientId: string; setClientId: string; done: boolean }

interface RestTimerBarProps {
  rest: { startedAt: number; totalSec: number }
  onAddTime: (deltaSec: number) => void
  onSkip: () => void
  variant?: 'full' | 'compact'
  label: string
}

function RestTimerBar({ rest, onAddTime, onSkip, variant = 'full', label }: RestTimerBarProps) {
  const [now, setNow] = useState(() => Date.now())
  const firedRef = useRef(false)
  const onSkipRef = useRef(onSkip)

  useEffect(() => {
    onSkipRef.current = onSkip
  }, [onSkip])

  useEffect(() => {
    firedRef.current = false
    const interval = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(interval)
  }, [rest.startedAt, rest.totalSec])

  const effectiveNow = Math.max(now, rest.startedAt)
  const restRemainingMs = restLeftMs(rest, effectiveNow)
  const restRemainingSec = Math.ceil(restRemainingMs / 1000)
  const restProgress = Math.max(0, Math.min(1, restRemainingMs / (rest.totalSec * 1000)))

  useEffect(() => {
    if (restRemainingMs > 0 || firedRef.current) return
    firedRef.current = true
    if ('vibrate' in navigator) navigator.vibrate([120, 60, 120])
    const timeout = window.setTimeout(() => onSkipRef.current(), 3500)
    return () => window.clearTimeout(timeout)
  }, [restRemainingMs])

  return (
    <motion.div
      key="rest-timer-bar"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.14, ease: 'easeOut' }}
      className="rest-timer-bar"
      data-finished={restRemainingMs === 0}
      data-variant={variant}
      role="status"
      aria-live={restRemainingMs === 0 ? 'polite' : 'off'}
    >
      <div className="rest-timer-progress" aria-hidden="true">
        <div className="rest-timer-progress-fill" style={{ transform: `scaleX(${restProgress})` }} />
      </div>
      <div className="rest-timer-content">
        <div className="rest-timer-label">
          {restRemainingMs === 0 ? (
            <span>Ready — time for the next set</span>
          ) : (
            <>
              <span style={{ color: 'var(--muted)' }}>{label}</span>
              <span className="rest-timer-value tabular-nums">
                {Math.floor(restRemainingSec / 60)}:{String(restRemainingSec % 60).padStart(2, '0')}
              </span>
            </>
          )}
        </div>
        {restRemainingMs > 0 ? (
          <>
            {variant === 'full' && (
              <button
                type="button"
                onClick={() => onAddTime(30)}
                className="rest-timer-action"
                aria-label="Add 30 seconds"
              >
                +30 s
              </button>
            )}
            <button
              type="button"
              onClick={onSkip}
              className="rest-timer-action rest-timer-skip"
              aria-label="Skip rest"
            >
              Skip
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onSkip}
            className="rest-timer-action rest-timer-skip"
            aria-label="Close"
          >
            OK
          </button>
        )}
      </div>
    </motion.div>
  )
}

function readRecoveredFinish(uid: string | undefined) {
  try {
    const stored = uid ? readWorkoutClosureIntent(uid) : null
    return stored?.action === 'finish' && stored.sessionRevision ? stored : null
  } catch {
    return null // useActiveSession reports the unreadable storage
  }
}

// Finish works from any scroll position, but the closure banners sit at the top of the page.
function revealClosureAlert(alert: HTMLDivElement | null) {
  alert?.scrollIntoView?.({ block: 'center' })
  alert?.focus({ preventScroll: true })
}

function getExerciseClientId(exercise: WorkoutExercise, exerciseIndex: number): string {
  return exercise.clientId ?? `${exercise.exerciseSource}:${exercise.exerciseId}:${exerciseIndex}`
}

// A server refresh reuses set ids by position, even when a preceding set was removed.
function logContent(exercises: WorkoutExercise[], exerciseKey?: string) {
  const rows = exerciseKey ? exercises.filter((exercise, index) => getExerciseClientId(exercise, index) === exerciseKey) : exercises
  return JSON.stringify(rows.map(exercise => [
    exercise.clientId, exercise.exerciseId, exercise.exerciseSource,
    exercise.sets.map(set => [set.clientId, set.weight, set.reps, set.done]),
  ]))
}

interface LogQuestion {
  exerciseKey?: string
  slip?: ReturnType<typeof weightSlip>
  log: () => void
  enterWeight: () => void
}

function useLogQuestions(uid: string | undefined, active: ActiveWorkout | null, closureState: ClosureUiState) {
  const questions = useRef(new Map<string, { id: string | number; isCurrent: () => boolean }>())
  const dismissLogQuestions = useCallback(() => {
    for (const { id } of questions.current.values()) toast.dismiss(id)
    questions.current.clear()
  }, [])
  useLayoutEffect(() => dismissLogQuestions, [uid, active?.sessionId, closureState, dismissLogQuestions])
  useLayoutEffect(() => {
    for (const [kind, { id, isCurrent }] of questions.current) {
      if (isCurrent()) continue
      questions.current.delete(kind)
      toast.dismiss(id)
    }
  }, [active?.exercises])

  const askToLog = useCallback((session: ActiveWorkout, { exerciseKey, slip, log, enterWeight }: LogQuestion) => {
    const kind = !exerciseKey ? 'all' : slip ? 'slip' : 'unweighted'
    const content = logContent(session.exercises, exerciseKey)
    const isCurrent = () => {
      const workout = useWorkoutStore.getState().active
      return !!uid && useAuthStore.getState().user?.uid === uid && workout?.sessionId === session.sessionId
        && logContent(workout.exercises, exerciseKey) === content
    }
    const release = () => {
      if (questions.current.get(kind)?.isCurrent !== isCurrent) return false
      return questions.current.delete(kind)
    }
    const guard = (answer: () => void) => () => {
      if (release() && isCurrent()) answer()
    }
    const id = toast(slip ? `${slip.title} ${slip.message}` : 'No weight entered. Log this set without weight?', {
      // Sonner keeps exiting buttons live and later removes their id. Only reuse an open question's id.
      id: questions.current.get(kind)?.id,
      duration: Infinity,
      className: 'session-question',
      action: { label: slip ? 'Log anyway' : 'Log without weight', onClick: guard(log) },
      cancel: { label: slip ? 'Fix' : 'Enter weight', onClick: guard(enterWeight) },
      onDismiss: release,
    })
    questions.current.set(kind, { id, isCurrent })
  }, [uid])
  return { dismissLogQuestions, askToLog }
}

// The plan's day as written, whatever Shorten did to the session, with the weights Train starts from.
function PlanDay({ uid, plan, dayIndex, units, exercises, positions, current, rest }: {
  uid?: string
  plan: WorkoutTemplate
  dayIndex: number
  units: Units
  exercises: WorkoutExercise[]
  positions: number[]
  current: number
  rest: RestTimerBarProps['rest'] | null
}) {
  const best = useDayHistory(uid, plan, dayIndex)
  const day = plan.days[dayIndex]!
  return (
    <div className="session-plan">
      {rest && <PlanRest rest={rest} />}
      {day.exercises.map((target, index) => {
        const key = templateExerciseKey(target.exerciseId, target.exerciseSource)
        const weight = best && templateStartWeight(target, best.get(key))
        const at = positions.indexOf(index)
        const sets = exercises[at]?.sets ?? []
        const now = current === at && at >= 0
        const next = sets.findIndex(set => !set.done)
        const complete = sets.length > 0 && next < 0
        return (
          <div className="session-plan-item" key={index} aria-current={now || undefined} data-complete={complete || undefined}>
            <span className="plan-track" aria-hidden="true">
              {Array.from({ length: target.sets }, (_, i) => <i key={i} data-logged={sets[i]?.done || undefined} data-next={now && next === i || undefined} />)}
            </span>
            <div className="train-fill-row">
              <strong>{target.name}</strong>
              <span>{target.sets} × {target.targetReps || '—'}</span>
              {!!weight && <span className="plan-weight">{kgToDisplayWeight(weight, units)} {units}</span>}
            </div>
            {complete ? <Check size={18} aria-label="Done" /> : now && <b>Now</b>}
          </div>
        )
      })}
    </div>
  )
}

function PlanRest({ rest }: { rest: RestTimerBarProps['rest'] }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [])
  const seconds = Math.ceil(restLeftMs(rest, now) / 1000)
  return seconds > 0 && <span className="plan-rest">Rest <strong>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</strong></span>
}

function WorkoutLoadingSkeleton() {
  return (
    <PageSkeleton label="Preparing workout...">
      <div style={{ display: 'grid', gap: '0.85rem', paddingTop: '1rem' }}>
        <Bone width="10rem" height="1.6rem" />
        <Bone width="min(15rem, 70%)" height="2.75rem" />
        <Bone height="10rem" style={{ marginTop: '0.75rem', borderRadius: 'var(--radius-xl)' }} />
        <Bone height="10rem" style={{ borderRadius: 'var(--radius-xl)' }} />
      </div>
    </PageSkeleton>
  )
}

function scrollWorkoutBlock(block: Element, animate: boolean) {
  const smooth = animate && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  block.scrollIntoView?.({ block: 'start', behavior: smooth ? 'smooth' : 'auto' })
}

// Moves the page only by what the set panel covers, so the button stays under the finger and the rows above it in view.
function showAboveSetPanel(button: HTMLButtonElement, panel: Element | null) {
  if (button.matches(':focus-visible')) {
    button.scrollIntoView?.({ block: 'nearest', behavior: 'instant' })
    return
  }
  const covered = panel ? button.getBoundingClientRect().bottom - panel.getBoundingClientRect().top : 0
  if (covered > 0) window.scrollBy({ top: Math.ceil(covered), behavior: 'instant' })
}

function MobileSessionLayout({ rowKey, blockKey, onHidden, revealRef }: {
  rowKey: string | null
  blockKey: string
  onHidden: (rowKey: string | null) => void
  revealRef: RefObject<((button: HTMLButtonElement) => void) | null>
}) {
  const { viewportBottomInset } = useMobileInteraction()
  const previous = useRef<{
    blockKey: string
    top: number
    offset: number
    rowKey: string | null
    rowY: number
    rowHeight: number
    viewport: number
    blockHeight: number
  } | null>(null)
  useLayoutEffect(() => {
    const header = document.querySelector('.workout-session-top')
    const panel = document.querySelector('.workout-set-panel')
    const block = document.querySelector('.workout-block')
    const stack = block?.parentElement
    const shell = header?.closest<HTMLElement>('.workout-focus-shell')
    if (!header || !shell || !block || !stack) return
    const row = block.querySelector('.workout-set-row[data-current]')
    const labels = block.querySelector('.workout-set-header')
    let observer: IntersectionObserver | null = null
    let observerSpec: string | null = null
    let lastSessionTop = ''
    let lastSessionBottom = ''
    let lastBlockOffset = ''
    const labelsHeight = () => labels && getComputedStyle(labels).position === 'sticky' ? labels.getBoundingClientRect().height : 0
    const watch = () => {
      const top = header.getBoundingClientRect().height
      const rowTop = top + labelsHeight()
      const bottom = Math.max(0, window.innerHeight - (panel?.getBoundingClientRect().top ?? window.innerHeight))
      const { top: blockTop, height: blockHeight } = block.getBoundingClientRect()
      const offset = blockTop - stack.getBoundingClientRect().top
      const bounds = row?.getBoundingClientRect()
      const scroll = window.scrollY
      const viewport = window.innerHeight - rowTop - bottom
      const blockY = Math.max(0, scroll + blockTop - top)
      const rowY = bounds ? scroll + bounds.top - rowTop : 0
      const rowHeight = bounds?.height ?? 0
      const topVal = `${top}px`
      const bottomVal = `${bottom}px`
      const offsetVal = `${offset}px`
      if (topVal !== lastSessionTop) {
        shell.style.setProperty('--session-top', topVal)
        lastSessionTop = topVal
      }
      if (bottomVal !== lastSessionBottom) {
        shell.style.setProperty('--session-bottom', bottomVal)
        lastSessionBottom = bottomVal
      }
      if (offsetVal !== lastBlockOffset) {
        stack.style.setProperty('--block-offset', offsetVal)
        lastBlockOffset = offsetVal
      }

      const focused = document.activeElement
      const readingAlert = focused?.closest('.session > [role="alert"]')
      const last = previous.current
      // Showing a closure alert moves the list away from the set without a user scroll.
      previous.current = readingAlert ? null : { blockKey, top, offset, rowKey, rowY, rowHeight, viewport, blockHeight }
      // Scroll anchoring can leave the block at the old header edge while the keyboard closes.
      const alignBlock = last?.blockKey !== blockKey
        ? last !== null || offset > 0
        : Math.abs(blockTop - last.top) <= 1 || (last.offset !== offset && Math.abs(scroll - last.offset) <= 1)
      // When the keyboard or timer resizes the viewport, respect a deliberate scroll away from this set.
      // A set added below leaves this one where it was, so the page stays where Add set put it.
      const grewBelow = last?.rowKey === rowKey && last.viewport === viewport && blockHeight > last.blockHeight + 1
        && Math.abs(rowY - last.rowY) <= 1 && Math.abs(rowHeight - last.rowHeight) <= 1
      const follow = last?.rowKey !== rowKey || (!grewBelow && last.rowY + last.rowHeight > scroll && last.rowY < scroll + last.viewport)
      const target = rowHeight && follow
        ? workoutScrollTarget(scroll, viewport, rowY, rowHeight, alignBlock ? blockY : undefined)
        : alignBlock ? blockY : null
      if (focused?.matches('.workout-session-list button:focus-visible')) {
        focused.scrollIntoView?.({ block: 'nearest', behavior: 'instant' })
      } else if (!readingAlert && target !== null && Math.abs(scroll - target) > 0.5) {
        window.scrollTo({ top: target, behavior: 'instant' })
      }

      if (!row || !rowKey || typeof IntersectionObserver === 'undefined') {
        observer?.disconnect()
        observer = null
        observerSpec = null
        return
      }
      const nextSpec = `${rowKey}:${Math.round(rowTop)}:${Math.round(bottom)}`
      if (nextSpec === observerSpec && observer) return
      observer?.disconnect()
      observerSpec = nextSpec
      observer = new IntersectionObserver(([entry]) => onHidden(entry?.isIntersecting ? null : rowKey), { rootMargin: `-${Math.round(rowTop)}px 0px -${Math.round(bottom)}px 0px` })
      observer.observe(row)
    }
    revealRef.current = (button) => {
      showAboveSetPanel(button, panel)
      if (!row || !rowKey || row.getBoundingClientRect().bottom > Math.round(header.getBoundingClientRect().height + labelsHeight())) return
      // The panel names a set that is out of sight and grows by that line; the observer would add it only after a paint.
      flushSync(() => onHidden(rowKey))
      showAboveSetPanel(button, panel)
    }
    watch()
    // The provider moves the panel by a CSS variable it sets after this effect runs.
    const frame = requestAnimationFrame(watch)
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(watch)
    for (const node of [header, panel, labels, row, stack.firstElementChild]) if (node) resized?.observe(node)
    window.addEventListener('resize', watch)
    window.visualViewport?.addEventListener('resize', watch)
    return () => {
      revealRef.current = null
      cancelAnimationFrame(frame)
      observer?.disconnect()
      resized?.disconnect()
      window.removeEventListener('resize', watch)
      window.visualViewport?.removeEventListener('resize', watch)
    }
  }, [rowKey, blockKey, viewportBottomInset, onHidden, revealRef])
  return null
}

export default function WorkoutPage() {
  const { user } = useAuthStore()
  const uid = user?.uid
  const { profile } = useProfileStore()
  const units = profile?.units ?? 'kg'
  const {
    active,
    displaced,
    restTimer: rest,
    setLabel,
    addExercise,
  } = useWorkoutStore()
  const navigate = useNavigate()
  const location = useLocation()
  const routeState = location.state as { startNew?: unknown; launched?: unknown; cut?: unknown } | null
  // The uid that asked for the workout: history entries outlive a sign-out, a reload and Back.
  const startFromRoute = routeState?.startNew
  // Train's Shorten while a workout runs lands here asking for the sheet of the session it showed.
  const cutFromRoute = typeof routeState?.cut === 'string' ? routeState.cut : null
  // A plan just started on Train is already in the store, so it shows (locked) while the session is confirmed.
  const justLaunched = routeState?.launched === true
  const hasRouteRequest = Boolean(startFromRoute || justLaunched || cutFromRoute)
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const { compactFixedUi, visualViewportHeight } = useMobileInteraction()
  const lowViewport = !isDesktop && visualViewportHeight < 420
  const compact = compactFixedUi || lowViewport
  const mobileRestVariant = compact ? 'compact' : 'full'

  const {
    activeSessionSyncStatus,
    beginClosure,
    beginDiscardClosure,
    closureIntent,
    closureState,
    confirmClosure,
    continueStaleSession,
    discardStaleSession,
    markClosureError,
    markClosureUnconfirmed,
    prepareFinishClosure,
    ready,
    reloadAuthentication,
    reloadCurrentSession,
    retryActiveSessionSync,
    retryClosureRead,
    startNewSession,
    staleSession,
  } = useActiveSession(user?.uid ?? null)
  // Check once on mount whether the already-hydrated session is owned and safe to preview (inert) while confirming.
  const [resumePreview] = useState<{ uid: string; sessionId: string } | null>(() => {
    if (!uid || !active || isActiveSessionStale(active) || hasStoredClosure(uid)) return null
    const owned = volatileSessionEdit(active)?.uid === uid
      || confirmedSessionRevision(uid, active, null) !== null
      || hasActiveSessionBackup(uid, active.sessionId)
    return owned ? { uid, sessionId: active.sessionId } : null
  })
  // A finish left pending by a reload is sent again once on its own, but only with its revision: the server then
  // refuses it if the session changed meanwhile and answers a repeat with the same workout. Discards stay manual.
  const [recoveredFinish, setRecoveredFinish] = useState(() => readRecoveredFinish(user?.uid))
  const [recoveryTried, setRecoveryTried] = useState(false)
  // Until that one attempt has run, the "could not confirm" alert would only flash and take focus.
  const recoveryPending = !recoveryTried && closureState === 'closure_unconfirmed' && recoveredFinish !== null
    && closureIntent?.action === 'finish' && closureIntent.session.sessionId === recoveredFinish.session.sessionId
    && closureIntent.sessionRevision === recoveredFinish.sessionRevision
  const recoveryClaimedRef = useRef(false)
  useEffect(() => {
    if (activeSessionSyncStatus === 'unsaved' || displaced) toast.dismiss('workout-not-synced')
  }, [activeSessionSyncStatus, displaced])
  const retryRecoveredFinish = useEffectEvent(() => {
    if (recoveryClaimedRef.current) return
    recoveryClaimedRef.current = true
    setRecoveryTried(true)
    void retryClosure()
  })
  useEffect(() => {
    // Clearing the route request gives the entry a new key, and the summary frame belongs to one key.
    if (ready && recoveryPending && !hasRouteRequest) retryRecoveredFinish()
  }, [hasRouteRequest, ready, recoveryPending])
  // A closure answer that arrives after the user left this page must not pull them back; a layout cleanup runs
  // in the commit that removes the page, before an answer can land.
  const mountedRef = useRef(false)
  useLayoutEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const activeSessionId = active?.sessionId
  const { dismissLogQuestions, askToLog } = useLogQuestions(uid, ready && !staleSession ? active : null, closureState)
  const [showPicker, setShowPicker] = useState(false)
  const [exerciseMenu, setExerciseMenu] = useState<string | null>(null)
  const [replacingClientId, setReplacingClientId] = useState<string | null>(null)
  const [closureRejection, setClosureRejection] = useState<string | null>(null)
  const addExerciseRef = useRef<HTMLButtonElement>(null)
  const [handlingStaleSession, setHandlingStaleSession] = useState(false)
  const scrolledBlockRef = useRef<string | null>(null)
  const [lastLogged, setLastLogged] = useState<{ exerciseId: string; setIndex: number; draw: boolean } | null>(null)
  const [hiddenRow, setHiddenRow] = useState<string | null>(null)
  const revealAddSetRef = useRef<((button: HTMLButtonElement) => void) | null>(null)
  const [manualExerciseClientId, setManualExerciseClientId] = useState<string | null>(null)
  const [selectedSet, setSelectedSet] = useState<{ exerciseId: string; setId: string } | null>(null)
  const [discardPrompt, setDiscardPrompt] = useState<{
    kind: 'discard' | 'finish-empty'
    uid: string
    session: ActiveWorkout
  } | null>(null)
  function discardStillApplies() {
    return discardPrompt?.uid === useAuthStore.getState().user?.uid
      && discardPrompt?.session === useWorkoutStore.getState().active
  }
  if (discardPrompt && (staleSession || !discardStillApplies())) setDiscardPrompt(null)
  const keepTrainingRef = useRef<HTMLButtonElement>(null)
  const [sessionSheet, setSessionSheet] = useState<'options' | 'type' | 'plan' | null>(null)
  // The Shorten sheet belongs to one session; a session started in its place opens without it.
  const [cutFor, setCutFor] = useState(cutFromRoute)
  const [cutAsked, setCutAsked] = useState(cutFromRoute)
  if (cutFromRoute !== cutAsked) {
    setCutAsked(cutFromRoute)
    if (cutFromRoute) setCutFor(cutFromRoute)
  }
  const cutOpen = cutFor !== null && cutFor === active?.sessionId
  const confirmFinishEmpty = discardPrompt?.kind === 'finish-empty'
  const [pendingFinish, setPendingFinish] = useState<{ uid: string; sessionId: string } | null>(null)
  const pendingFinishMatches = pendingFinish !== null
    && pendingFinish.uid === user?.uid
    && pendingFinish.sessionId === active?.sessionId
  const [pendingExerciseRemoval, setPendingExerciseRemoval] = useState<{ sessionId: string; exerciseClientId: string; sets: string } | null>(null)
  const [pendingSetRemoval, setPendingSetRemoval] = useState<PendingSetRemoval | null>(null)
  if (pendingFinish && (!pendingFinishMatches || staleSession)) setPendingFinish(null)
  if (pendingExerciseRemoval && staleSession) setPendingExerciseRemoval(null)
  if (pendingSetRemoval && staleSession) setPendingSetRemoval(null)
  const {
    state: userExercisesState,
    exercises: userExercises,
    retry: retryUserExercises,
    updateExercises,
  } = useUserExercises(user?.uid ?? null)
  async function createExercise(input: UserExerciseInput) {
    const operationUid = user?.uid
    if (!operationUid) throw new Error('Sign in again to add the exercise.')
    const created = await createUserExercise(operationUid, input)
    if (useAuthStore.getState().user?.uid !== operationUid) throw new Error('Sign in again to add the exercise.')
    updateExercises(operationUid, (current) => [created, ...current])
    return created
  }
  const loadedUserExercises = userExercisesState.status === 'success' ? userExercisesState.data : null
  const userExerciseMeta = useMemo(
    () => new Map(userExercises.map((entry) => [`user:${entry.id}`, entry])),
    [userExercises],
  )
  const exerciseCatalog = useMemo(
    () => new Map([...exerciseDb, ...userExercises].map((exercise) => [exercise.id, exercise])),
    [userExercises],
  )
  useEffect(() => {
    if (loadedUserExercises) useWorkoutStore.getState().setExerciseMeta(new Map(loadedUserExercises.map((entry) => [`user:${entry.id}`, entry])))
  }, [loadedUserExercises])
  const activeExercises = active?.exercises ?? null
  const manualIndex = activeExercises?.findIndex((exercise, index) => getExerciseClientId(exercise, index) === manualExerciseClientId) ?? -1
  const panelIndex = manualIndex >= 0 ? manualIndex : focusExerciseIndex(activeExercises ?? [])
  const panelExercise = activeExercises?.[panelIndex] ?? null
  const { panelHistory, historyFor, loadProgression } = useSessionProgression(uid, activeSessionId, panelExercise)
  const [sessionTemplate, setSessionTemplate] = useState<{ key: string; template: WorkoutTemplate | null } | null>(null)
  const [readiness, setReadiness] = useState<{ key: string; low: boolean } | null>(null)
  const [dismissedHints, setDismissedHints] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!ready || !hasRouteRequest) return
    navigate(location.pathname, { replace: true, state: null })
    if (uid && startFromRoute === uid && !active && closureState === 'idle') void startNewSession()
  }, [active, closureState, hasRouteRequest, location.pathname, navigate, ready, startFromRoute, startNewSession, uid])

  const focusSetWeight = useCallback((exerciseKey: string, setId: string) => {
    flushSync(() => {
      setManualExerciseClientId(exerciseKey)
      setSelectedSet({ exerciseId: exerciseKey, setId })
    })
    // Sonner hands focus back to the element from before the toast when focus leaves it; let that happen first.
    const inToast = document.activeElement instanceof HTMLElement && document.activeElement.closest('[data-sonner-toaster]')
    if (inToast) (document.activeElement as HTMLElement).blur()
    document.querySelector<HTMLInputElement>('.workout-set-panel input[role="spinbutton"]')?.focus()
  }, [])

  const handleToggleSet = useCallback(function toggleSet(exerciseIndex: number, setIndex: number, confirmed = false) {
    const { active: currentActive, toggleSetDone } = useWorkoutStore.getState()
    const currentSet = currentActive?.exercises[exerciseIndex]?.sets[setIndex]
    const wasNotDone = currentSet && !currentSet.done
    // The toast's action comes later; a set logged in between must not be unticked by it.
    if (confirmed && !wasNotDone) return
    const completesExercise = wasNotDone && currentActive?.exercises[exerciseIndex]?.sets.every(
      (set, index) => index === setIndex || set.done,
    )
    const completedSets = currentActive?.exercises[exerciseIndex]?.sets.filter((set) => set.done).length ?? 0
    const error = wasNotDone ? completedSetError(currentSet, completedSets) : null
    if (error) {
      toast.error(error)
      return
    }
    const loggedExercise = currentActive?.exercises[exerciseIndex]
    const history = loggedExercise && historyFor(loggedExercise)
    const slip = wasNotDone && !confirmed && loggedExercise ? weightSlip(currentSet.weight, history && lastSessionBest(history), units) : null
    const unweighted = wasNotDone && !confirmed && loggedExercise
      && needsWeightConfirm(currentSet, { exerciseId: loggedExercise.exerciseId, exerciseSource: loggedExercise.exerciseSource, ...catalogueMeta(loggedExercise.exerciseId, loggedExercise.exerciseSource, userExerciseMeta) })
    if (currentActive && loggedExercise && currentSet && (unweighted || slip)) {
      // Indexes can shift before the tap (a removed set, a cut, a sync), so the action finds the same set again.
      const exerciseKey = getExerciseClientId(loggedExercise, exerciseIndex)
      const setKey = currentSet.clientId
      askToLog(currentActive, {
        exerciseKey, slip,
        log: () => {
          const exercises = useWorkoutStore.getState().active?.exercises ?? []
          const at = exercises.findIndex((exercise, index) => getExerciseClientId(exercise, index) === exerciseKey)
          const setAt = at >= 0 ? exercises[at]!.sets.findIndex((set, index) => (setKey ? set.clientId === setKey : index === setIndex)) : -1
          if (setAt >= 0) toggleSet(at, setAt, true)
        },
        enterWeight: () => focusSetWeight(exerciseKey, setKey ?? String(setIndex)),
      })
      return
    }
    dismissLogQuestions()
    toggleSetDone(exerciseIndex, setIndex)
    if (wasNotDone) {
      const next = useWorkoutStore.getState().active
      const rest = next ? restAfterSet(next.exercises, exerciseIndex, sessionRoles(next.exercises, userExerciseMeta), next.compression?.shortRest === true) : 0
      if (rest > 0) useWorkoutStore.getState().startRestTimer(rest)
      else useWorkoutStore.getState().clearRestTimer()
      const exercise = currentActive?.exercises[exerciseIndex]
      if (exercise) {
        const exerciseId = getExerciseClientId(exercise, exerciseIndex)
        setLastLogged({ exerciseId, setIndex, draw: true })
        // The next exercise waits for "Go to", so the logged set and Undo stay on screen; a pair or circuit moves on by itself.
        // Inside an open round the next member takes the screen, even if this one was picked with Go to.
        const partner = next ? nextGroupMember(next.exercises, exerciseIndex) : null
        if (next && partner !== null && partner !== exerciseIndex) setManualExerciseClientId(getExerciseClientId(next.exercises[partner]!, partner))
        else if (completesExercise) setManualExerciseClientId(exerciseId)
      }
      setSelectedSet(null)
      if ('vibrate' in navigator) navigator.vibrate(12)
    } else {
      useWorkoutStore.getState().clearRestTimer()
      // The set taken back is the one to redo, also when a pair has moved on to the next round.
      const exercise = currentActive?.exercises[exerciseIndex]
      if (exercise && currentSet) {
        const clientId = getExerciseClientId(exercise, exerciseIndex)
        setManualExerciseClientId(clientId)
        setSelectedSet({ exerciseId: clientId, setId: currentSet.clientId ?? String(setIndex) })
      }
    }
  }, [askToLog, dismissLogQuestions, focusSetWeight, historyFor, units, userExerciseMeta])

  const handleAddRestTime = useCallback((deltaSec: number) => {
    useWorkoutStore.getState().addRestTimerSeconds(deltaSec)
  }, [])

  const handleSkipRest = useCallback(() => useWorkoutStore.getState().skipRest(), [])

  const handleUpdateSet = useCallback((exerciseIndex: number, setIndex: number, field: 'weight' | 'reps', value: string) => {
    useWorkoutStore.getState().updateSet(exerciseIndex, setIndex, field, value)
  }, [])

  const handleAdjustSet = useCallback((exerciseIndex: number, setIndex: number, field: 'weight' | 'reps', delta: number) => {
    useWorkoutStore.getState().adjustSet(exerciseIndex, setIndex, field, delta)
    if ('vibrate' in navigator) navigator.vibrate(6)
  }, [])

  const handleRemoveSet = useCallback((exerciseIndex: number, setIndex: number) => {
    const { active: currentActive, removeSet } = useWorkoutStore.getState()
    const exercise = currentActive?.exercises[exerciseIndex]
    const set = exercise?.sets[setIndex]
    if (!exercise || !set) return

    const hasEnteredData = set.done || set.weight.trim() !== '' || set.reps.trim() !== ''
    if (!hasEnteredData) {
      dismissLogQuestions()
      removeSet(exerciseIndex, setIndex)
      return
    }

    if (!exercise.clientId || !set.clientId) {
      toast.error('Could not prepare to safely remove this set. Refresh the view and try again.')
      return
    }
    setPendingSetRemoval({ exerciseClientId: exercise.clientId, setClientId: set.clientId, done: set.done })
  }, [dismissLogQuestions])

  function handleConfirmRemoveSet() {
    if (!pendingSetRemoval) return
    const { active: currentActive, removeSet } = useWorkoutStore.getState()
    const exerciseIndex = currentActive?.exercises.findIndex(
      (exercise) => exercise.clientId === pendingSetRemoval.exerciseClientId,
    ) ?? -1
    const setIndex = currentActive?.exercises[exerciseIndex]?.sets.findIndex(
      (set) => set.clientId === pendingSetRemoval.setClientId,
    ) ?? -1

    if (exerciseIndex >= 0 && setIndex >= 0) {
      dismissLogQuestions()
      removeSet(exerciseIndex, setIndex)
    }
    setPendingSetRemoval(null)
  }

  const handleAddSets = useCallback((exerciseIndices: number[], button: HTMLButtonElement) => {
    if ('vibrate' in navigator) navigator.vibrate(8)
    flushSync(() => exerciseIndices.forEach((index) => useWorkoutStore.getState().addSet(index)))
    if (isDesktop) button.scrollIntoView?.({ block: 'nearest', behavior: 'instant' })
    else revealAddSetRef.current?.(button)
  }, [isDesktop])

  // Quick picks — top exercises from recent sessions, shown when live session is empty
  const [quickPicks, setQuickPicks] = useState<RecentExercisePick[]>([])
  const exerciseSnapshotByClientId = useMemo(() => {
    if (!activeExercises) return new Map<string, WorkoutExercise>()
    return new Map(
      activeExercises.map((exercise, exerciseIndex) => [getExerciseClientId(exercise, exerciseIndex), exercise]),
    )
  }, [activeExercises])

  useEffect(() => {
    if (!user) return
    getRecentWorkouts(user.uid, 10)
      .then((wks) => setQuickPicks(recentExercisePicks(wks)))
      .catch(() => {})
  }, [user])

  const handlePickExercise = async (id: string, name: string, source: 'global' | 'user') => {
    if ((useWorkoutStore.getState().active?.exercises.length ?? 0) >= MAX_SESSION_EXERCISES) {
      toast.error(`A workout can hold up to ${MAX_SESSION_EXERCISES} exercises.`)
      return
    }
    addExercise(id, name, source)
    const nextActive = useWorkoutStore.getState().active
    const addedExerciseIndex = (nextActive?.exercises.length ?? 0) - 1
    const addedExercise = nextActive?.exercises[addedExerciseIndex]
    if (addedExercise) {
      setManualExerciseClientId(getExerciseClientId(addedExercise, addedExerciseIndex))
      setSelectedSet(null)
      loadProgression(addedExercise)
    }
    if (!user) return
    try {
      const sessions = await getExerciseSessions(user.uid, id, source, 1)
      const last = sessions[0]
      if (!last || last.bestSetWeight <= 0) return
      const state = useWorkoutStore.getState()
      if (!state.active) return
      // The same exercise can be in the session twice; the prefill belongs to the one just added.
      const idx = state.active.exercises.findIndex((ex) => ex.clientId === addedExercise?.clientId)
      if (idx === -1) return
      state.prefillSets(idx, last.bestSetWeight, last.bestSetReps)
    } catch { /* silent */ }
  }

  const templateId = active?.templateId ?? null
  const progressionKey = uid && activeSessionId ? JSON.stringify([uid, activeSessionId, templateId]) : null
  useEffect(() => {
    if (!templateId || !progressionKey) return
    let current = true
    getTemplate(templateId).then(
      (template) => { if (current) setSessionTemplate({ key: progressionKey, template }) },
      () => { if (current) setSessionTemplate({ key: progressionKey, template: null }) },
    )
    return () => { current = false }
  }, [progressionKey, templateId])

  useEffect(() => {
    if (!uid || !progressionKey) return
    let current = true
    getReadiness(uid, todayKey()).then((entry) => {
      if (current) setReadiness({ key: progressionKey, low: entry !== null && computeReadinessScore(entry).tone === 'low' })
    }, () => { if (current) setReadiness({ key: progressionKey, low: false }) })
    return () => { current = false }
  }, [progressionKey, uid])

  const exerciseKeys = JSON.stringify(activeExercises?.map(({ clientId, exerciseSource, exerciseId }) => [clientId, exerciseSource, exerciseId]))
  const loadExercises = useEffectEvent(() => activeExercises?.forEach(loadProgression))
  useEffect(() => { loadExercises() }, [loadProgression, exerciseKeys])

  const saving = closureState === 'submitting'
  const [openingSummary, setOpeningSummary] = useState<{ uid: string; locationKey: string } | null>(null)
  const [finishFailed, setFinishFailed] = useState(false)
  if (finishFailed && activeSessionSyncStatus === 'idle') setFinishFailed(false)
  const closureLocked = closureState !== 'idle' && closureState !== 'closure_rejected'

  async function handleClosureError(error: unknown, action: WorkoutClosureIntent['action']): Promise<void> {
    if (!(error instanceof WorkoutClosureError)) {
      markClosureUnconfirmed()
      return
    }
    const failure = await markClosureError(error)
    if (failure === 'closure_rejected') setClosureRejection(error.message)
    if (failure === 'active_session_changed') {
      toast.error(action === 'discard'
        ? 'The session changed on another device. Nothing was discarded.'
        : 'The session changed on another device. Check the data and finish it again.')
    }
  }

  async function submitFinish(intent: WorkoutClosureIntent, uid = user?.uid) {
    if (!uid || intent.action !== 'finish') return
    setFinishFailed(false)
    try {
      const prepared = intent.sessionRevision
        ? { status: 'ready', sessionRevision: intent.sessionRevision } as const
        : await prepareFinishClosure(intent)
      if (useAuthStore.getState().user?.uid !== uid) return
      if (prepared.status === 'failed') {
        setFinishFailed(true)
        return
      }

      const result = await finishWorkoutLifecycle({
        request: () => finalizeWorkout(intent.session.sessionId, prepared.sessionRevision),
        clearConfirmed: () => {
          // Clearing the workout can render the empty route before navigation commits.
          setOpeningSummary({ uid, locationKey: location.key })
          return confirmClosure({ ...intent, sessionRevision: prepared.sessionRevision })
        },
      })
      if (useAuthStore.getState().user?.uid !== uid) return
      if (result.status === 'closure_unconfirmed') {
        markClosureUnconfirmed()
        return
      }
      if (!mountedRef.current) return
      navigate(`/workout/${encodeURIComponent(result.workoutId)}`, {
        replace: true,
        state: {
          workoutResult: {
            workoutId: result.workoutId,
            status: result.status,
          },
        },
      })
    } catch (error) {
      setOpeningSummary(null)
      if (useAuthStore.getState().user?.uid !== uid) return
      console.error('[finish workout closure error]', error)
      await handleClosureError(error, 'finish')
    }
  }

  async function doFinish() {
    if (!active || !user || closureLocked) return
    const intent = beginClosure('finish', active)
    if (intent) await submitFinish(intent)
  }

  function handleLogAllAndFinish(confirmed = false) {
    setDiscardPrompt(null)
    const current = useWorkoutStore.getState().active
    if (!current || !user || closureLocked) return
    const unweighted = confirmed ? null : firstUnweightedOpenSet(current.exercises, (exercise) => catalogueMeta(exercise.exerciseId, exercise.exerciseSource, userExerciseMeta))
    if (unweighted) {
      const exercise = current.exercises[unweighted.exerciseIndex]!
      const exerciseKey = getExerciseClientId(exercise, unweighted.exerciseIndex)
      const setKey = exercise.sets[unweighted.setIndex]?.clientId ?? String(unweighted.setIndex)
      askToLog(current, {
        log: () => handleLogAllAndFinish(true),
        enterWeight: () => focusSetWeight(exerciseKey, setKey),
      })
      return
    }
    useWorkoutStore.getState().logOpenSets()
    const logged = useWorkoutStore.getState().active
    const intent = logged && beginClosure('finish', logged)
    if (intent) void submitFinish(intent)
  }

  function handleFinish() {
    if (!active || !user || closureLocked) return
    const hasSets = active.exercises.some((exercise) => exercise.sets.some((set) => set.done))
    if (!hasSets) {
      setDiscardPrompt({ kind: 'finish-empty', uid: user.uid, session: active })
      return
    }
    if (navigator.onLine) void loadWorkoutDetailPage().catch(() => undefined)
    const unfinished = active.exercises.reduce(
      (count, exercise) => count + exercise.sets.filter((set) => !set.done).length,
      0,
    )
    if (unfinished > 0) {
      setPendingFinish({ uid: user.uid, sessionId: active.sessionId })
      return
    }
    void doFinish()
  }

  function handleConfirmFinish(pending: { uid: string; sessionId: string }) {
    if (closureLocked) return
    const currentUser = useAuthStore.getState().user
    const currentActive = useWorkoutStore.getState().active
    if (
      !currentUser
      || currentUser.uid !== pending.uid
      || !currentActive
      || currentActive.sessionId !== pending.sessionId
    ) return

    const hasCompletedSets = currentActive.exercises.some(
      (exercise) => exercise.sets.some((set) => set.done),
    )
    if (!hasCompletedSets) {
      setDiscardPrompt({ kind: 'finish-empty', uid: currentUser.uid, session: currentActive })
      return
    }

    const intent = beginClosure('finish', currentActive)
    if (intent) void submitFinish(intent, currentUser.uid)
  }

  function handleDiscard() {
    if (user && active) setDiscardPrompt({ kind: 'discard', uid: user.uid, session: active })
  }

  // The exercise's ⋯ offers Replace while nothing is logged; removing always asks.
  const handleRemoveExercise = useCallback((exerciseIndex: number) => {
    const currentActive = useWorkoutStore.getState().active
    const exercise = currentActive?.exercises[exerciseIndex]
    if (!exercise) return
    if (!exercise.clientId) {
      toast.error('Could not prepare to safely remove this exercise. Refresh the view and try again.')
      return
    }
    if (!exercise.sets.some((set) => set.done)) setExerciseMenu(exercise.clientId)
    else setPendingExerciseRemoval({ sessionId: currentActive.sessionId, exerciseClientId: exercise.clientId, sets: JSON.stringify(exercise.sets) })
  }, [])

  function askRemoveExercise(clientId: string) {
    const currentActive = useWorkoutStore.getState().active
    const exercise = currentActive?.exercises.find((candidate) => candidate.clientId === clientId)
    if (currentActive && exercise) setPendingExerciseRemoval({ sessionId: currentActive.sessionId, exerciseClientId: clientId, sets: JSON.stringify(exercise.sets) })
  }

  async function handleReplaceExercise(clientId: string, id: string, name: string, source: 'global' | 'user') {
    const store = useWorkoutStore.getState()
    const index = store.active?.exercises.findIndex((exercise) => exercise.clientId === clientId) ?? -1
    if (index < 0) return
    dismissLogQuestions()
    store.replaceExercise(index, id, name, source)
    const replacement = useWorkoutStore.getState().active?.exercises[index]
    if (!replacement?.clientId || replacement.exerciseId !== id) return
    if (manualExerciseClientId === clientId) setManualExerciseClientId(replacement.clientId)
    setSelectedSet(null)
    if (!user) return
    loadProgression(replacement)
    try {
      const last = (await getExerciseSessions(user.uid, id, source, 1))[0]
      if (!last || last.bestSetWeight <= 0) return
      const state = useWorkoutStore.getState()
      const idx = state.active?.exercises.findIndex((exercise) => exercise.clientId === replacement.clientId) ?? -1
      if (idx >= 0) state.prefillWeights(idx, last.bestSetWeight)
    } catch { /* silent */ }
  }

  function handleConfirmRemoveExercise() {
    if (!pendingExerciseRemoval) return
    const { active: currentActive, removeExercise } = useWorkoutStore.getState()
    const index = currentActive?.sessionId === pendingExerciseRemoval.sessionId
      ? currentActive.exercises.findIndex((exercise) => exercise.clientId === pendingExerciseRemoval.exerciseClientId)
      : -1
    // Sets that changed while the dialog was open came from another device: the user confirmed a different exercise.
    if (index >= 0 && JSON.stringify(currentActive!.exercises[index]!.sets) !== pendingExerciseRemoval.sets) toast.error('This exercise changed on another device. Check it and remove it again if you still want to.')
    else if (index >= 0) {
      dismissLogQuestions()
      removeExercise(index)
    }
    setPendingExerciseRemoval(null)
  }

  const handleApplySuggestion = useCallback((exerciseIndex: number, hintKey: string, values: { weight?: number; reps?: number }) => {
    useWorkoutStore.getState().applyOverload(exerciseIndex, values)
    setDismissedHints((prev) => {
      const next = new Set(prev)
      next.add(hintKey)
      return next
    })
  }, [])

  const handleDismissSuggestion = useCallback((hintKey: string) => {
    setDismissedHints((prev) => {
      const next = new Set(prev)
      next.add(hintKey)
      return next
    })
  }, [])

  async function handleConfirmDiscard() {
    setDiscardPrompt(null)
    if (!discardPrompt || closureLocked || !discardStillApplies()) return
    await submitDiscard(discardPrompt.session)
  }

  async function submitDiscard(session: ActiveWorkout) {
    if (!user) return
    const intent = await beginDiscardClosure(session)
    if (!intent || useAuthStore.getState().user?.uid !== user.uid) return
    try {
      const result = await discardWorkoutLifecycle({
        session: intent.session,
        sessionRevision: intent.discardRevision ?? null,
        clearConfirmed: () => confirmClosure(intent),
      })
      if (useAuthStore.getState().user?.uid !== user.uid) return
      if (result.status === 'closure_unconfirmed') {
        markClosureUnconfirmed()
        return
      }
      if (mountedRef.current) navigate('/dashboard', { replace: true })
    } catch (error) {
      if (useAuthStore.getState().user?.uid !== user.uid) return
      console.error('[discard workout closure error]', error)
      await handleClosureError(error, 'discard')
    }
  }

  async function handleContinueStaleSession() {
    if (handlingStaleSession) return
    setHandlingStaleSession(true)
    try {
      const result = await continueStaleSession()
      if (result.status === 'ignored') return
      if (result.status === 'sync_failed') {
        toast.error('Session restored locally. Retry sync.')
        return
      }
      toast.success('Saved session resumed with a refreshed timer.')
    } catch (error) {
      console.error('[continue stale session error]', error)
      toast.error('Could not restore the session. Try again.')
    } finally {
      setHandlingStaleSession(false)
    }
  }

  async function handleDiscardStaleSession() {
    if (handlingStaleSession) return
    setHandlingStaleSession(true)
    try {
      const result = await discardStaleSession()
      if (result.status === 'ignored' || result.status === 'closure_unconfirmed') return
      toast.success(result.replacement
        ? 'Old session discarded. Starting fresh.'
        : 'Old session discarded. Current session preserved.')
    } catch (error) {
      console.error('[discard stale session error]', error)
      if (!(error instanceof WorkoutClosureError)) {
        toast.error('Could not discard the old session. Try again.')
      }
    } finally {
      setHandlingStaleSession(false)
    }
  }

  async function retryClosure() {
    if (!closureIntent || closureState === 'submitting') return
    if (closureIntent.action === 'finish') {
      const intent = beginClosure('finish', closureIntent.session)
      if (intent) await submitFinish(intent)
      return
    }
    const restart = closureIntent.afterDiscard === undefined
      ? isActiveSessionStale(closureIntent.session, closureIntent.createdAt)
      : closureIntent.afterDiscard === 'restart'
    if (restart) {
      await handleDiscardStaleSession()
      return
    }
    await submitDiscard(closureIntent.session)
  }

  const handleSelectPanelSet = useCallback((setIndex: number) => {
    const currentActive = useWorkoutStore.getState().active
    if (!currentActive) return
    const currentManual = currentActive.exercises.findIndex((exercise, index) => getExerciseClientId(exercise, index) === manualExerciseClientId)
    const index = currentManual >= 0 ? currentManual : focusExerciseIndex(currentActive.exercises)
    const exercise = currentActive.exercises[index]
    const set = exercise?.sets[setIndex]
    if (!exercise || !set) return
    const clientId = getExerciseClientId(exercise, index)
    setSelectedSet({ exerciseId: clientId, setId: set.clientId ?? String(setIndex) })
  }, [manualExerciseClientId])

  if (closureState === 'storage_unreadable' || closureState === 'storage_damaged') {
    return (
      <div className="mx-auto max-w-lg">
        <ActionFeedback
          status="error"
          message={closureState === 'storage_damaged'
            ? 'The saved workout request is damaged. Your copy was kept. Check the latest workout on another device.'
            : 'Could not read your workout from this browser’s storage. Allow site data and try again.'}
          onRetry={() => {
            setRecoveredFinish(readRecoveredFinish(user?.uid))
            retryClosureRead()
          }}
        />
      </div>
    )
  }

  if (displaced && displaced.uid === uid && !closureIntent) {
    return <DisplacedWorkoutReview draft={displaced} units={units} onReload={reloadCurrentSession} />
  }

  const ownedResume = resumePreview !== null && resumePreview.uid === uid && resumePreview.sessionId === active?.sessionId && !isActiveSessionStale(active)
  const confirming = !ready && active !== null && activeSessionSyncStatus !== 'failed' && closureState === 'idle' && (justLaunched || ownedResume)
  if (!ready && !confirming) {
    if (activeSessionSyncStatus === 'failed') {
      return (
        <div className="mx-auto max-w-lg">
          <ActionFeedback
            status="error"
            message="Could not load the current session. Check your connection and try again."
            onRetry={reloadAuthentication}
          />
        </div>
      )
    }
    return <WorkoutLoadingSkeleton />
  }

  const closureFeedback = (
    <>
      {closureState === 'active_session_changed' && (
        <div className="surface-panel mb-4 rounded-[var(--radius-xl)] border p-4" role="alert" ref={revealClosureAlert} tabIndex={-1} style={{ borderColor: 'var(--danger)' }}>
          <p className="text-sm font-semibold text-white">The session changed on another device.</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
            Could not load current data. Editing is locked until the session is synced with the server.
          </p>
          <button
            type="button"
            onClick={() => { void reloadCurrentSession() }}
            className="mt-3 rounded-[var(--radius-lg)] px-4 py-2.5 text-sm font-semibold"
            style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
          >
            Load current session
          </button>
        </div>
      )}
      {closureState === 'closure_unconfirmed' && !recoveryPending && (
        <div className="surface-panel mb-4 rounded-[var(--radius-xl)] border p-4" role="alert" ref={revealClosureAlert} tabIndex={-1} style={{ borderColor: 'var(--danger)' }}>
          <p className="text-sm font-semibold text-white">Could not confirm session closure.</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
            Your workout data is preserved. Editing is locked until the server confirms the outcome.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { void retryClosure() }}
              className="rounded-[var(--radius-lg)] px-4 py-2.5 text-sm font-semibold"
              style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
            >
              Try again
            </button>
          </div>
        </div>
      )}

      {closureState === 'session_mismatch' && (
        <div className="surface-panel mb-4 rounded-[var(--radius-xl)] border p-4" role="alert" ref={revealClosureAlert} tabIndex={-1} style={{ borderColor: 'var(--danger)' }}>
          <p className="text-sm font-semibold text-white">This session is no longer active on the server.</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
            Could not automatically sync the session opened on another device.
          </p>
          <button
            type="button"
            onClick={() => { void reloadCurrentSession() }}
            className="mt-3 rounded-[var(--radius-lg)] px-4 py-2.5 text-sm font-semibold"
            style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
          >
            Try again
          </button>
        </div>
      )}

      {closureState === 'closure_conflict' && (
        <div className="surface-panel mb-4 rounded-[var(--radius-xl)] border p-4" role="alert" ref={revealClosureAlert} tabIndex={-1} style={{ borderColor: 'var(--danger)' }}>
          <p className="text-sm font-semibold text-white">The server rejected closing this session.</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
            This session was already closed with a different outcome, and automatic reconciliation failed.
          </p>
          <button
            type="button"
            onClick={() => { void reloadCurrentSession() }}
            className="mt-3 rounded-[var(--radius-lg)] px-4 py-2.5 text-sm font-semibold"
            style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
          >
            Try again
          </button>
        </div>
      )}

      {closureState === 'auth_required' && (
        <div className="surface-panel mb-4 rounded-[var(--radius-xl)] border p-4" role="alert" ref={revealClosureAlert} tabIndex={-1} style={{ borderColor: 'var(--danger)' }}>
          <p className="text-sm font-semibold text-white">Your sign-in session needs refreshing.</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
            Your workout data is preserved. Sign in again, then retry closing the session.
          </p>
          <button
            type="button"
            onClick={reloadAuthentication}
            className="mt-3 rounded-[var(--radius-lg)] px-4 py-2.5 text-sm font-semibold"
            style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
          >
            Sign in again
          </button>
        </div>
      )}

      {closureState === 'closure_rejected' && (
        <div className="surface-panel mb-4 rounded-[var(--radius-xl)] border p-4" role="alert" ref={revealClosureAlert} tabIndex={-1} style={{ borderColor: 'var(--danger)' }}>
          <p className="text-sm font-semibold text-white">The server did not accept this workout.</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
            {closureRejection ?? 'Some of its data is invalid.'} Correct it and try again.
          </p>
        </div>
      )}

      {closureState === 'closure_failed' && (
        <div className="surface-panel mb-4 rounded-[var(--radius-xl)] border p-4" role="alert" ref={revealClosureAlert} tabIndex={-1} style={{ borderColor: 'var(--danger)' }}>
          <p className="text-sm font-semibold text-white">This session cannot be closed.</p>
          <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
            The server refused this request. Try again, or reload the page to see the latest state.
          </p>
          <button
            type="button"
            onClick={() => { void retryClosure() }}
            className="mt-3 rounded-[var(--radius-lg)] px-4 py-2.5 text-sm font-semibold"
            style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
          >
            Try again
          </button>
        </div>
      )}

      {(recoveryPending || (saving && (!active || closureIntent?.action === 'finish'))) && (
        <div className="session-saving" role="status">{recoveryPending ? 'Checking saved workout…' : closureIntent?.action === 'discard' ? 'Discarding workout…' : 'Saving workout…'}</div>
      )}
    </>
  )
  if (!active && openingSummary && openingSummary.uid === uid && openingSummary.locationKey === location.key) {
    return <WorkoutDetailSkeleton afterFinish />
  }
  if (!active && closureLocked) return closureFeedback

  if (staleSession && !confirming) {
    return (
      <div className="mx-auto max-w-lg">
        <div className="surface-panel rounded-[var(--radius-xl)] p-6">
          <p className="eyebrow mb-2" style={{ color: 'var(--accent)' }}>Active session</p>
          <h1 className="section-title">Resume an old session?</h1>
          <p className="mt-3 text-sm leading-6" style={{ color: 'var(--muted)' }}>
            You have an active session from {staleSession.ageLabel} ago. Resume your exercises with a refreshed timer, or discard the session and start again.
          </p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <motion.button
              type="button"
              onClick={() => { void handleContinueStaleSession() }}
              disabled={handlingStaleSession}
              className="rounded-[var(--radius-lg)] px-4 py-3 text-sm font-semibold disabled:opacity-50"
              style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
              whileTap={{ scale: 0.97 }}
            >
              Continue
            </motion.button>
            <motion.button
              type="button"
              onClick={() => { void handleDiscardStaleSession() }}
              disabled={handlingStaleSession}
              className="rounded-[var(--radius-lg)] px-4 py-3 text-sm font-semibold disabled:opacity-50"
              style={{ background: 'rgba(255,255,255,0.04)', color: 'var(--muted)', border: '1px solid var(--border)' }}
              whileTap={{ scale: 0.97 }}
            >
              Discard and start again
            </motion.button>
          </div>
        </div>
      </div>
    )
  }

  if (!active) {
    return (
      <section
        className="workout-session-entry"
        style={{ maxWidth: '32rem' }}
        aria-labelledby="workout-session-entry-title"
      >
        <h1 id="workout-session-entry-title" className="section-title">New workout</h1>
        {activeSessionSyncStatus === 'failed' && (
          <p role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>
            Could not start the workout. Check your connection and try again.
          </p>
        )}
        <motion.button
          type="button"
          onClick={() => { void startNewSession() }}
          className="workout-primary-action"
          style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
          whileTap={{ scale: 0.97 }}
        >
          Start a new session
        </motion.button>
      </section>
    )
  }

  const menuExercise = exerciseMenu ? active.exercises.find((exercise) => exercise.clientId === exerciseMenu) ?? null : null
  const replacing = replacingClientId ? active.exercises.find((exercise) => exercise.clientId === replacingClientId) ?? null : null
  const loggableSets = loggableSetCount(active.exercises)
  const totalSets = active.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0)
  const unfinishedSets = active.exercises.reduce((sum, exercise) => (
    sum + exercise.sets.filter((set) => !set.done).length
  ), 0)
  const completedSets = active.exercises.reduce((sum, exercise) => (
    sum + exercise.sets.filter((set) => set.done && parseReps(set.reps) > 0).length
  ), 0)
  const totalVolume = workoutVolume(active.exercises.map((exercise) => ({
    ...exercise,
    sets: exercise.sets.filter((set) => set.done).map((set) => ({ weight: parseWeight(set.weight), reps: parseReps(set.reps) })),
  })))
  const strongestSet = active.exercises.reduce((top, exercise) => {
    if (!countsTowardVolume(exercise.exerciseId, exercise.exerciseSource)) return top
    const next = exercise.sets.reduce((currentTop, set) => (
      set.done ? Math.max(currentTop, parseWeight(set.weight)) : currentTop
    ), 0)
    return Math.max(top, next)
  }, 0)
  const activeLabel = active.label?.trim() || 'Session in progress'

  const currentExerciseClientId = panelExercise ? getExerciseClientId(panelExercise, panelIndex) : null
  const selectedSetId = selectedSet?.exerciseId === currentExerciseClientId ? selectedSet?.setId ?? null : null
  const currentSetIndex = panelExercise ? panelSetIndex(panelExercise.sets, selectedSetId) : -1
  const queue = upNextQueue(active.exercises, panelIndex)
  const nextExerciseIndex = queue[0] ?? -1
  const blocks = sessionBlocks(active.exercises)
  const currentBlock = blocks.find((block) => block.kind === 'group' ? block.indices.includes(panelIndex) : block.index === panelIndex)
  const currentBlockKey = currentBlock ? currentBlock.kind === 'group' ? `group:${currentBlock.group}` : currentExerciseClientId : null
  const currentBlockRef = (node: HTMLDivElement | null) => {
    if (!isDesktop || !node || scrolledBlockRef.current === currentBlockKey) return
    const first = scrolledBlockRef.current === null
    scrolledBlockRef.current = currentBlockKey
    if (!first || blocks[0] !== currentBlock) scrollWorkoutBlock(node, !first)
  }
  const goToExercise = (index: number) => {
    const exercise = active.exercises[index]
    if (!exercise) return
    setManualExerciseClientId(getExerciseClientId(exercise, index))
    setSelectedSet(null)
    setLastLogged((logged) => logged && { ...logged, draw: false })
  }
  const selectMemberSet = (index: number, setIndex: number) => {
    const exercise = active.exercises[index]
    const set = exercise?.sets[setIndex]
    if (!exercise || !set) return
    const clientId = getExerciseClientId(exercise, index)
    setManualExerciseClientId(clientId)
    setSelectedSet({ exerciseId: clientId, setId: set.clientId ?? String(setIndex) })
  }
  const panelSet = (currentSetIndex >= 0 ? panelExercise?.sets[currentSetIndex] : null) ?? null
  const currentRowKey = panelSet ? `${currentExerciseClientId}:${panelSet.clientId ?? currentSetIndex}` : null
  const panelTitle = setPanelLine(panelSet, currentSetIndex, panelExercise?.name ?? '',
    currentBlock?.kind === 'group' ? MEMBER_LETTERS[currentBlock.indices.indexOf(panelIndex)] ?? '?' : null,
    !isDesktop && hiddenRow !== null && hiddenRow === currentRowKey, nextExerciseIndex >= 0)
  const back = panelExercise ? backTarget(active.exercises, panelIndex) : null
  const cachedPlan = templateId
    ? (() => {
        const plans = useDashboardStore.getState().plans
        return uid && plans && plans.uid === uid ? plans.templates.find((template) => template.id === templateId) : undefined
      })()
    : undefined
  const sessionPlan = sessionTemplate?.key === progressionKey ? sessionTemplate.template : cachedPlan
  const lowReadiness = readiness?.key === progressionKey ? readiness.low : null
  const planDayAt = sessionPlan ? planDayIndex(sessionPlan, active.planDayId) : -1
  const progressionHint = (exercise: WorkoutExercise) => {
    const exerciseMeta = exerciseCatalog.get(exercise.exerciseId)
    const hint = sessionHint(
      panelHistory && lowReadiness !== null && (!templateId || sessionPlan !== undefined) ? buildProgression({
        exercise, sessions: panelHistory,
        target: planTarget(sessionPlan, exercise.exerciseId, exercise.exerciseSource, active?.planDayId),
        equipment: exerciseMeta?.equipment,
        category: exerciseMeta?.category,
        units,
        lowReadiness,
        now: Date.now(),
      }) : null,
      exercise.sets,
      units,
      exerciseMeta?.equipment,
    )
    // The hint can change after the first set; dismissing one must not hide the next.
    return { hint, hintKey: JSON.stringify([user?.uid, active.sessionId, exercise.exerciseSource, exercise.exerciseId, hint?.label]) }
  }
  const targets = sessionPlan?.days[planDayAt]?.exercises
  const plannedSets = targets?.reduce((sum, item) => sum + item.sets, 0) ?? 0
  const positions = targets ? planPositions(targets, active.exercises) : []
  const sessionTargets = positions.map(index => targets?.[index])
  const panelTarget = sessionTargets[panelIndex]
  const firstTime = panelHistory?.length === 0
  const { hint, hintKey } = panelExercise ? progressionHint(panelExercise) : { hint: null, hintKey: '' }
  const visibleHint = hint && !dismissedHints.has(hintKey) ? {
    suggestion: hint,
    onApply: () => handleApplySuggestion(panelIndex, hintKey, { weight: hint.weight, reps: hint.reps }),
    onDismiss: () => handleDismissSuggestion(hintKey),
  } : null
  const setPanel = panelExercise && (saving || !closureLocked) && (
    <WorkoutSetPanel
      exerciseIndex={panelIndex}
      exerciseName={panelExercise.name}
      title={panelTitle}
      set={panelSet}
      setIndex={currentSetIndex}
      units={units}
      backTo={back && backLabel(back.setIndex, currentBlock?.kind === 'group' ? MEMBER_LETTERS[currentBlock.indices.indexOf(back.exerciseIndex)] ?? '?' : null)}
      nextExercise={nextExerciseIndex >= 0
        ? { index: nextExerciseIndex, name: active.exercises[nextExerciseIndex]?.name ?? '' }
        : null}
      finishing={saving}
      hint={!isDesktop && visibleHint && (
        <OverloadHint
          hint={visibleHint.suggestion}
          onApply={visibleHint.onApply}
          onDismiss={visibleHint.onDismiss}
          trial={firstTime && panelTarget?.targetReps && !panelTarget.targetWeight && exerciseCatalog.get(panelExercise.exerciseId)?.equipment !== 'dumbbell'
            ? { reps: panelTarget.targetReps, units } : undefined}
        />
      )}
      rest={rest !== null ? (
        <RestTimerBar
          rest={rest}
          onAddTime={handleAddRestTime}
          onSkip={handleSkipRest}
          variant={isDesktop ? 'full' : mobileRestVariant}
          label={setPanelRestLabel(panelSet, currentSetIndex)}
        />
      ) : null}
      onAdjustSet={handleAdjustSet}
      onUpdateSet={handleUpdateSet}
      onToggleSet={handleToggleSet}
      onClearSelection={() => (back && back.exerciseIndex !== panelIndex ? goToExercise(back.exerciseIndex) : setSelectedSet(null))}
      onGoToExercise={goToExercise}
      onFinish={handleFinish}
    />
  )
  const ledgerItem = (exercise: WorkoutExercise, index: number) => {
    const clientId = getExerciseClientId(exercise, index)
    return (
      <WorkoutExerciseLedgerItem
        key={clientId}
        exerciseClientId={clientId}
        exerciseIndex={index}
        fallbackExercise={exerciseSnapshotByClientId.get(clientId) ?? exercise}
        panelSetIndex={currentSetIndex}
        inlinePanel={isDesktop ? setPanel : undefined}
        hintDismissed={dismissedHints.has(hintKey)}
        hintKey={hintKey}
        target={panelTarget}
        suggestion={isDesktop ? hint : null}
        units={units}
        userId={user?.uid}
        sessionId={active.sessionId}
        onAddSet={handleAddSets}
        onApplySuggestion={handleApplySuggestion}
        onDismissSuggestion={handleDismissSuggestion}
        drawnSetIndex={lastLogged?.draw && lastLogged.exerciseId === clientId ? lastLogged.setIndex : null}
        onRemoveExercise={handleRemoveExercise}
        onRemoveSet={handleRemoveSet}
        onSelectSet={handleSelectPanelSet}
        onToggleSet={handleToggleSet}
      />
    )
  }
  const position = currentBlock?.kind === 'group'
    ? `${currentBlock.indices.length === 2 ? 'Superset' : 'Circuit'} · Set ${currentSetIndex + 1}${MEMBER_LETTERS[currentBlock.indices.indexOf(panelIndex)]}`
    : `Set ${currentSetIndex + 1} of ${panelExercise?.sets.length}`
  const compactExercise = lowViewport ? panelExercise : null
  const compactLayout = visualViewportHeight < 340 ? 'short' : 'regular'
  const exerciseOptions = panelExercise && (
    <button type="button" className="workout-exercise-more" onClick={() => handleRemoveExercise(panelIndex)} aria-label={`More for ${panelExercise.name}`}>
      <Ellipsis size={21} aria-hidden="true" />
    </button>
  )
  const syncInHeader = !isDesktop && !finishFailed && !confirming
  const syncNotice = !closureLocked && (
    <ActiveSessionSyncStatus
      status={activeSessionSyncStatus}
      finishFailed={finishFailed}
      compact={syncInHeader && compactExercise !== null}
      alertRef={finishFailed ? revealClosureAlert : undefined}
      onRetry={() => { if (finishFailed) handleFinish(); else void retryActiveSessionSync() }}
      onReload={() => { void reloadCurrentSession() }}
    />
  )
  const sessionHeader = (
    <div className="workout-session-header">
      <button
        type="button"
        className="workout-back"
        onClick={() => navigate('/dashboard')}
        disabled={closureLocked}
        aria-label="Back to Train"
        aria-describedby="workout-back-help"
      >
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <span id="workout-back-help" className="sr-only">Your workout keeps running</span>
      <div className="workout-session-title">
        {compactExercise ? <h1>{compactExercise.name}</h1> : <strong>{activeLabel}</strong>}
        <small className="tabular-nums">
          <ElapsedSessionTimer startedAt={active.startedAt} minutes />
          {panelExercise && (panelSet || rest) && <> <span className="session-slash">/</span> {panelSet ? position : panelTitle}</>}
        </small>
      </div>
      {compactExercise && exerciseOptions}
      <motion.button
        type="button"
        className="workout-desktop-finish"
        onClick={handleFinish}
        disabled={closureLocked}
        whileTap={{ scale: 0.95 }}
      >
        {saving ? '...' : 'Finish'}
      </motion.button>
    </div>
  )

  return (
    <div
      className="workout-focus-shell session"
      data-first={firstTime && panelTarget ? true : undefined}
      data-rest={rest !== null || undefined}
      data-compact={compact ? compactLayout : undefined}
      role="region"
      aria-label={`Active session: ${activeLabel}`}
      data-panel={setPanel && !isDesktop ? true : undefined}
    >
      {!syncInHeader && syncNotice}
      {closureFeedback}
      <div className="contents" inert={closureLocked || confirming ? true : undefined}>

      <div className="workout-session-top">
        {sessionHeader}
        {syncInHeader && syncNotice}
        {!isDesktop && panelExercise && !compactExercise && (
          <div className="session-focus">
            <h1 data-long={panelExercise.name.length > 30 || undefined}>{panelExercise.name}</h1>
            {exerciseOptions}
          </div>
        )}
        <div className="session-info">
          {planDayAt >= 0 && (
            <button type="button" className="time-control-action workout-plan-trigger" onClick={() => setSessionSheet('plan')} aria-haspopup="dialog">
              Plan
            </button>
          )}
          <span className="session-count">{totalSets > 0 && <><RollingNumber value={completedSets} /> of {totalSets} {pluralize(totalSets, 'set', 'sets')}</>}</span>
          {active.exercises.length > 0 && <SessionTimeLine session={active} userExercises={userExerciseMeta} onOpen={() => setCutFor(active.sessionId)} />}
          <button
            type="button"
            className="workout-mobile-options-trigger"
            onClick={() => setSessionSheet('options')}
            aria-label="More workout options"
            aria-haspopup="dialog"
          >
            <SlidersHorizontal size={20} aria-hidden="true" />
          </button>
        </div>
        {totalSets > 0 && <SetProgress segments={active.exercises.map(({ sets }) => ({ total: sets.length, done: sets.filter(set => set.done).length }))} />}
      </div>

      <div className="workout-session-grid">
        <div className="workout-session-list min-w-0">
          {active.exercises.length === 0 ? (
            <>
              <section className="workout-empty-state" aria-label="No exercises yet">
                <motion.button
                  ref={addExerciseRef}
                  type="button"
                  onClick={() => setShowPicker(true)}
                  className="workout-primary-action"
                  style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
                  whileTap={{ scale: 0.97 }}
                >
                  <Plus size={16} strokeWidth={2.4} />
                  Add exercise
                </motion.button>
              </section>
              {quickPicks.length > 0 && (
                <section className="workout-quick-start" aria-labelledby="workout-quick-start-title">
                  <h3 id="workout-quick-start-title">Recently used</h3>
                  <div className="workout-quick-pick-list">
                    {quickPicks.map(({ id, name, source }) => {
                      const meta = exerciseCatalog.get(id)
                      return (
                        <motion.button
                          key={`${source}:${id}`}
                          type="button"
                          onClick={() => handlePickExercise(id, name, source)}
                          className="workout-quick-pick"
                          whileTap={{ scale: 0.98 }}
                        >
                          <span className="workout-quick-pick-copy">
                            <strong className="workout-quick-pick-name">{name}</strong>
                            {meta?.category && (
                              <span className="workout-quick-pick-meta">
                                {EXERCISE_CATEGORY_LABELS[meta.category] ?? meta.category}
                              </span>
                            )}
                          </span>
                          <span className="workout-quick-pick-action">Add</span>
                        </motion.button>
                      )
                    })}
                  </div>
                </section>
              )}
            </>
          ) : (
            <div className="workout-exercise-stack">
              {blocks.map((block) => {
                if (block.kind === 'group' && !block.indices.includes(panelIndex)) {
                  return <CollapsedGroup key={`group:${block.group}`} session={active} indices={block.indices} upNext={block.indices.includes(nextExerciseIndex)} onOpen={goToExercise} />
                }
                if (block.kind === 'group') {
                  const key = `group:${block.group}`
                  return (
                    <div key={key} className="workout-block" ref={key === currentBlockKey ? currentBlockRef : undefined}>
                      <GroupBlock
                        session={active}
                        indices={block.indices}
                        currentIndex={panelIndex}
                        panelSet={currentSetIndex}
                        units={units}
                        userId={user?.uid}
                        userExercises={userExerciseMeta}
                        inlinePanel={isDesktop ? setPanel : undefined}
                        targets={sessionTargets}
                        hint={isDesktop ? visibleHint : null}
                        drawnSetId={lastLogged?.draw ? active.exercises.find((exercise, index) => getExerciseClientId(exercise, index) === lastLogged.exerciseId)?.sets[lastLogged.setIndex]?.clientId ?? null : null}
                        onSelect={selectMemberSet}
                        onToggle={handleToggleSet}
                        onRemove={handleRemoveExercise}
                        onRemoveSet={handleRemoveSet}
                        onAddRound={handleAddSets}
                      />
                    </div>
                  )
                }
                const exercise = active.exercises[block.index]!
                const clientId = getExerciseClientId(exercise, block.index)
                return block.index === panelIndex ? (
                  <div key={clientId} className="workout-block" ref={currentBlockRef}>{ledgerItem(exercise, block.index)}</div>
                ) : (
                  <CollapsedExercise key={clientId} exercise={exercise} units={units} upNext={block.index === nextExerciseIndex && !firstTime} onOpen={() => goToExercise(block.index)} />
                )
              })}
              <button ref={addExerciseRef} type="button" className="workout-list-add" onClick={() => setShowPicker(true)}>
                {isDesktop && <Plus size={15} strokeWidth={2.4} aria-hidden="true" />}
                Add exercise
                {!isDesktop && <ChevronRight size={18} aria-hidden="true" />}
              </button>
            </div>
          )}
        </div>
      </div>

      {!isDesktop && setPanel}
      {!isDesktop && setPanel && currentBlockKey && <MobileSessionLayout rowKey={currentRowKey} blockKey={currentBlockKey} onHidden={setHiddenRow} revealRef={revealAddSetRef} />}

      <AnimatePresence>
        {sessionSheet === 'plan' && sessionPlan && planDayAt >= 0 && (
          <BottomSheet
            key="plan-sheet"
            title={planDayName(sessionPlan, planDayAt)}
            description={<>
              Original plan <span className="session-slash">/</span> {plannedSets} {pluralize(plannedSets, 'set', 'sets')}
              {sessionPlan.days.length > 1 && <span className="session-plan-day">{sessionPlan.name} · Day {planDayAt + 1} of {sessionPlan.days.length}</span>}
            </>}
            onClose={() => setSessionSheet(null)}
          >
            <PlanDay exercises={active.exercises} positions={positions} current={panelIndex} rest={rest} uid={user?.uid} plan={sessionPlan} dayIndex={planDayAt} units={units} />
          </BottomSheet>
        )}
        {sessionSheet && sessionSheet !== 'plan' && (
          <BottomSheet
            key="session-sheet"
            title={sessionSheet === 'type' ? 'Session type' : 'Workout options'}
            description={sessionSheet === 'options' && isDesktop ? (
              <span className="workout-options-summary tabular-nums">
                {active.exercises.length} {pluralize(active.exercises.length, 'exercise', 'exercises')} · {completedSets}/{totalSets} sets · {formatCompactVolume(totalVolume, units)}
                {strongestSet ? ` · heaviest ${kgToDisplayWeight(strongestSet, units)} ${units}` : ''}
              </span>
            ) : undefined}
            onClose={() => setSessionSheet(null)}
          >
            {sessionSheet === 'type' ? (
              WORKOUT_LABELS.map((label) => (
                <button
                  key={label}
                  type="button"
                  className="bottom-sheet-row"
                  aria-pressed={active.label === label}
                  onClick={() => { setLabel(active.label === label ? '' : label); setSessionSheet('options') }}
                >
                  <span>{label}</span>
                  {active.label === label && <Check size={16} aria-hidden="true" />}
                </button>
              ))
            ) : (
              <>
                <button type="button" className="bottom-sheet-row" onClick={() => { setSessionSheet(null); setShowPicker(true) }}>
                  <span>Add exercise</span>
                  <Plus size={16} aria-hidden="true" />
                </button>
                <button type="button" className="bottom-sheet-row" onClick={() => setSessionSheet('type')}>
                  <span>Session type</span>
                  <small>{active.label || 'None'}</small>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
                <hr className="bottom-sheet-rule" />
                <button type="button" className="bottom-sheet-row" data-quiet onClick={() => { setSessionSheet(null); handleDiscard() }}>
                  <span>Discard workout</span>
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </>
            )}
          </BottomSheet>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {cutOpen && (
          <SessionCutSheet
            key="cut-sheet"
            session={active}
            userExercises={userExerciseMeta}
            disabled={closureLocked}
            onCut={(choice, now) => useWorkoutStore.getState().cutRest(choice, now, userExerciseMeta)}
            onFinish={handleFinish}
            onClose={() => setCutFor(null)}
          />
        )}
      </AnimatePresence>

      <ExercisePicker
        open={showPicker}
        recent={quickPicks}
        onSelect={(id, name, source) => {
          setShowPicker(false)
          void handlePickExercise(id, name, source)
          window.requestAnimationFrame(() => addExerciseRef.current?.focus())
        }}
        onClose={() => setShowPicker(false)}
        userExercisesState={userExercisesState}
        onRetryUserExercises={retryUserExercises}
        onCreate={createExercise}
      />

      <ExercisePicker
        open={replacing !== null}
        title={replacing ? `Replace ${replacing.name}` : undefined}
        initialCategory={replacing ? (replacing.exerciseSource === 'user' ? userExercises : exerciseDb).find(({ id }) => id === replacing.exerciseId)?.category : undefined}
        onSelect={(id, name, source) => {
          setReplacingClientId(null)
          if (replacing?.clientId) void handleReplaceExercise(replacing.clientId, id, name, source)
        }}
        onClose={() => setReplacingClientId(null)}
        userExercisesState={userExercisesState}
        onRetryUserExercises={retryUserExercises}
        onCreate={createExercise}
      />

      <AnimatePresence>
        {menuExercise?.clientId && (
          <BottomSheet key="exercise-menu" title={menuExercise.name} onClose={() => setExerciseMenu(null)}>
            <button type="button" className="bottom-sheet-row" onClick={() => { setExerciseMenu(null); setReplacingClientId(menuExercise.clientId!) }}>
              <span>Replace</span>
              <ArrowLeftRight size={16} aria-hidden="true" />
            </button>
            <button type="button" className="bottom-sheet-row" data-quiet onClick={() => { setExerciseMenu(null); askRemoveExercise(menuExercise.clientId!) }}>
              <span>Remove exercise</span>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </BottomSheet>
        )}
      </AnimatePresence>

      {discardPrompt?.kind === 'discard' && (
        <ConfirmDialog
          title="Discard workout?"
          message="All data from this session will be lost."
          confirmLabel="Discard workout"
          cancelLabel="Back"
          danger
          onConfirm={() => void handleConfirmDiscard()}
          onCancel={() => setDiscardPrompt(null)}
        />
      )}

      {confirmFinishEmpty && loggableSets === 0 && (
        <ConfirmDialog
          title="Finish without saving?"
          message="No sets are marked complete. The session will be discarded without saving a workout."
          confirmLabel="Discard session"
          cancelLabel="Back"
          danger
          onConfirm={() => void handleConfirmDiscard()}
          onCancel={() => setDiscardPrompt(null)}
        />
      )}

      <AnimatePresence>
        {confirmFinishEmpty && loggableSets > 0 && (
          <BottomSheet
            key="finish-empty-sheet"
            title="Finish workout?"
            description="No sets are marked complete."
            initialFocusRef={keepTrainingRef}
            onClose={() => setDiscardPrompt(null)}
          >
            <div className="finish-sheet-actions">
              <button type="button" className="dialog-action" disabled={closureLocked} onClick={() => handleLogAllAndFinish()}>
                Log {loggableSets} {pluralize(loggableSets, 'set', 'sets')} and finish
              </button>
              <button
                type="button"
                className="dialog-action"
                data-quiet
                disabled={closureLocked}
                onClick={() => void handleConfirmDiscard()}
              >
                Discard session
              </button>
              <button ref={keepTrainingRef} type="button" className="dialog-action" data-quiet onClick={() => setDiscardPrompt(null)}>
                Keep training
              </button>
            </div>
          </BottomSheet>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pendingFinishMatches && (
          <BottomSheet
            key="finish-sheet"
            title="Finish workout?"
            description={`${completedSets} ${pluralize(completedSets, 'set', 'sets')} logged, ${unfinishedSets} not logged. Only logged sets are saved.`}
            initialFocusRef={keepTrainingRef}
            onClose={() => setPendingFinish(null)}
          >
            <div className="finish-sheet-actions">
              <button
                type="button"
                className="dialog-action"
                disabled={closureLocked}
                onClick={() => {
                  setPendingFinish(null)
                  if (pendingFinish) handleConfirmFinish(pendingFinish)
                }}
              >
                Save {completedSets} {pluralize(completedSets, 'set', 'sets')} and finish
              </button>
              <button ref={keepTrainingRef} type="button" className="dialog-action" data-quiet onClick={() => setPendingFinish(null)}>
                Keep training
              </button>
            </div>
          </BottomSheet>
        )}
      </AnimatePresence>

      {pendingExerciseRemoval !== null && (() => {
        const exercise = active.exercises.find((candidate) => candidate.clientId === pendingExerciseRemoval.exerciseClientId)
        const entered = exercise?.sets.some((set) => set.done || set.weight.trim() !== '' || set.reps.trim() !== '')
        return (
        <ConfirmDialog
          title={exercise ? `Remove ${exercise.name}?` : 'Remove exercise?'}
          message={entered ? 'Remove this exercise and its sets from the active session?' : 'Remove this exercise from the active session?'}
          confirmLabel="Remove exercise"
          cancelLabel="Keep"
          danger
          onConfirm={handleConfirmRemoveExercise}
          onCancel={() => setPendingExerciseRemoval(null)}
        />
        )
      })()}
      {pendingSetRemoval && (
        <ConfirmDialog
          title="Remove set?"
          message={removeSetMessage(pendingSetRemoval.done)}
          confirmLabel="Remove set"
          cancelLabel="Keep"
          danger
          onConfirm={handleConfirmRemoveSet}
          onCancel={() => setPendingSetRemoval(null)}
        />
      )}
      </div>
    </div>
  )
}
