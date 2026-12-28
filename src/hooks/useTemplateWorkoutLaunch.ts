import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ActiveSessionConflictError, type ClaimedActiveSession } from '../lib/activeSessionService'
import {
  beginTemplateLaunch,
  prepareTemplateWorkout,
  templateReplacementTarget,
  TemplateLaunchConflictError,
  TemplateRecoveryError,
  type TemplateWorkoutCandidate,
} from '../lib/templateLaunchService'
import { WorkoutClosureError } from '../lib/workoutClosureService'
import {
  getTemplate,
  getTemplates,
  type TemplateLaunch,
  type WorkoutTemplate,
} from '../lib/templateService'
import { stripWorkoutClientIds, useWorkoutStore } from '../store/workoutStore'
import { preloadRouteByPath } from '../router/pageLoaders'
import { seedPreviousSessions } from './usePreviousSessions'

export interface TemplateLaunchTarget {
  template: WorkoutTemplate
  dayIndex: number
  requestKey: string
  launch?: TemplateLaunch
}

export interface TemplateLaunchOperation {
  target: TemplateLaunchTarget
  replaces: ClaimedActiveSession | null
  candidate?: TemplateWorkoutCandidate
  status: 'pending' | 'error'
  errorMessage: string | null
}

export interface TemplateWorkoutLaunch {
  pendingLaunch: TemplateLaunchTarget | null
  launchOperation: TemplateLaunchOperation | null
  launchingTemplateId: string | null
  requestTemplateLaunch: (
    template: WorkoutTemplate,
    dayIndex: number,
    requestKey: string,
    launch?: TemplateLaunch,
  ) => Promise<void>
  confirmTemplateLaunch: (launch?: TemplateLaunch) => Promise<void>
  cancelTemplateLaunch: () => void
  // A rebuilt launch replaces the failed one. Null starts the plan as written.
  retryTemplateLaunch: (launch?: TemplateLaunch | null) => Promise<void>
  dismissTemplateLaunchError: () => void
}

export function useTemplateWorkoutLaunch(
  uid: string | null | undefined,
  onTargetUnavailable?: (target: TemplateLaunchTarget, templates: WorkoutTemplate[]) => void,
): TemplateWorkoutLaunch {
  const active = useWorkoutStore((state) => state.active)
  const hydrateFromDoc = useWorkoutStore((state) => state.hydrateFromDoc)
  const navigate = useNavigate()
  const [pendingLaunch, setPendingLaunch] = useState<(TemplateLaunchTarget & { replaces: ClaimedActiveSession }) | null>(null)
  const [launchOperation, setLaunchOperation] = useState<TemplateLaunchOperation | null>(null)
  const [launchStateUid, setLaunchStateUid] = useState(uid)
  const launchLockRef = useRef(false)
  const launchGenerationRef = useRef(0)
  const mountedRef = useRef(true)

  if (launchStateUid !== uid) {
    setLaunchStateUid(uid)
    setPendingLaunch(null)
    setLaunchOperation(null)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      launchGenerationRef.current += 1
      launchLockRef.current = false
    }
  }, [])

  useEffect(() => {
    launchGenerationRef.current += 1
    launchLockRef.current = false
  }, [uid])

  const isCurrentLaunch = useCallback((generation: number) => (
    mountedRef.current && launchGenerationRef.current === generation
  ), [])

  const beginLaunch = useCallback(async (
    target: TemplateLaunchTarget,
    replaces: ClaimedActiveSession | null,
    candidate?: TemplateWorkoutCandidate,
  ) => {
    if (!uid || launchLockRef.current) return
    launchLockRef.current = true
    const generation = ++launchGenerationRef.current
    setLaunchOperation({
      target,
      replaces,
      status: 'pending',
      errorMessage: null,
    })

    function checkForLocalDraft() {
      if (useWorkoutStore.getState().displaced?.uid === uid) throw new ActiveSessionConflictError()
    }

    // A selected plan can finish loading off-screen, but must not initiate a discard there.
    const canStart = () => isCurrentLaunch(generation) || (!mountedRef.current && !replaces)
    let attempt: ReturnType<typeof beginTemplateLaunch> | undefined
    try {
      checkForLocalDraft()
      if (active && !replaces && !candidate) {
        const current = await templateReplacementTarget(uid, active.sessionId)
        if (!isCurrentLaunch(generation)) return
        const shown = stripWorkoutClientIds(active).exercises
        const replacing = stripWorkoutClientIds(current.session).exercises
        if (JSON.stringify(shown) !== JSON.stringify(replacing)) throw new ActiveSessionConflictError()
        setLaunchOperation(null)
        setPendingLaunch({ ...target, replaces: current })
        return
      }

      attempt = beginTemplateLaunch(uid, replaces)
      // The session page loads with the request, so Train goes straight to it with no step between.
      const pageReady = preloadRouteByPath('/workout/new').catch(() => undefined)
      const currentTemplate = await getTemplate(target.template.id, true)
      if (!canStart()) return
      attempt.assertCurrent()
      const selectedDay = target.template.days[target.dayIndex]
      const currentDay = currentTemplate?.days[target.dayIndex]
      if (
        !currentTemplate
        || currentTemplate.userId !== uid
        || currentTemplate.name !== target.template.name
        || !selectedDay
        || !currentDay?.exercises.length
        || JSON.stringify(currentDay) !== JSON.stringify(selectedDay)
      ) {
        if (!isCurrentLaunch(generation)) return
        if (onTargetUnavailable) {
          const currentTemplates = await getTemplates(uid)
          if (!isCurrentLaunch(generation)) return
          onTargetUnavailable(target, currentTemplates)
        }
        setLaunchOperation(null)
        toast.error('Workout no longer available.')
        return
      }
      candidate = await prepareTemplateWorkout(uid, currentTemplate, target.dayIndex, target.launch, candidate)
      if (!canStart()) return
      checkForLocalDraft()
      const workout = await attempt.persist(candidate.workout)
      await pageReady
      if (!isCurrentLaunch(generation)) return
      attempt.assertCurrent(workout.sessionId)
      seedPreviousSessions(uid, workout.sessionId, candidate.lastSessions.epoch, candidate.lastSessions.entries)
      // The operation stays pending until this screen goes, so it keeps showing Starting… instead of the running workout.
      if (useWorkoutStore.getState().active?.sessionId !== workout.sessionId) hydrateFromDoc(workout)
      navigate('/workout/new', { state: { launched: true } })
    } catch (error) {
      if (!isCurrentLaunch(generation)) return
      if (!replaces && error instanceof TemplateLaunchConflictError) {
        setLaunchOperation(null)
        setPendingLaunch({ ...target, replaces: error.current })
        return
      }
      if (
        error instanceof ActiveSessionConflictError
        || error instanceof TemplateLaunchConflictError
        || (error instanceof WorkoutClosureError && error.kind === 'definitive' && error.status === 409)
      ) {
        setLaunchOperation(null)
        toast.error('The session changed. Open your workout to review it before starting the plan.')
        return
      }
      if (!(error instanceof TemplateRecoveryError)) console.error('[useTemplateWorkoutLaunch] launch failed', error)
      setLaunchOperation({
        target,
        replaces,
        candidate,
        status: 'error',
        errorMessage: error instanceof TemplateRecoveryError ? error.message : 'Could not start the plan.',
      })
    } finally {
      attempt?.release()
      if (launchGenerationRef.current === generation) {
        launchLockRef.current = false
      }
    }
  }, [active, hydrateFromDoc, isCurrentLaunch, navigate, onTargetUnavailable, uid])

  const requestTemplateLaunch = useCallback(async (
    template: WorkoutTemplate,
    dayIndex: number,
    requestKey: string,
    launch?: TemplateLaunch,
  ) => {
    const target: TemplateLaunchTarget = launch
      ? { template, dayIndex, requestKey, launch }
      : { template, dayIndex, requestKey }
    await beginLaunch(target, null)
  }, [beginLaunch])

  const confirmTemplateLaunch = useCallback(async (launch?: TemplateLaunch) => {
    if (!pendingLaunch || launchLockRef.current) return
    const { replaces, ...target } = pendingLaunch
    setPendingLaunch(null)
    await beginLaunch(launch ? { ...target, launch } : target, replaces)
  }, [beginLaunch, pendingLaunch])

  const cancelTemplateLaunch = useCallback(() => {
    setPendingLaunch(null)
  }, [])

  const retryTemplateLaunch = useCallback(async (launch?: TemplateLaunch | null) => {
    if (!launchOperation || launchOperation.status !== 'error') return
    const { template, dayIndex, requestKey } = launchOperation.target
    const target = launch === undefined ? launchOperation.target
      : launch ? { template, dayIndex, requestKey, launch } : { template, dayIndex, requestKey }
    await beginLaunch(target, launchOperation.replaces, launchOperation.candidate)
  }, [beginLaunch, launchOperation])

  const dismissTemplateLaunchError = useCallback(() => {
    setLaunchOperation((current) => current?.status === 'error' ? null : current)
  }, [])

  const launchingTemplateId = launchOperation?.status === 'pending'
    ? launchOperation.target.template.id
    : null

  return {
    pendingLaunch,
    launchOperation,
    launchingTemplateId,
    requestTemplateLaunch,
    confirmTemplateLaunch,
    cancelTemplateLaunch,
    retryTemplateLaunch,
    dismissTemplateLaunchError,
  }
}
