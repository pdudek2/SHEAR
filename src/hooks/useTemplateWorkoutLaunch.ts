import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  hasActiveSessionWork,
  TemplateLaunchConflictError,
} from '../lib/activeSessionService'
import { createPersistedTemplateWorkout } from '../lib/templateLaunchService'
import {
  getTemplates,
  type TemplateLaunch,
  type WorkoutTemplate,
} from '../lib/templateService'
import { useWorkoutStore } from '../store/workoutStore'
import { preloadRouteByPath } from '../router/pageLoaders'

export interface TemplateLaunchTarget {
  template: WorkoutTemplate
  dayIndex: number
  requestKey: string
  launch?: TemplateLaunch
}

export interface TemplateLaunchOperation {
  target: TemplateLaunchTarget
  replaceExisting: boolean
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
  // A rebuilt launch replaces the failed one; null starts the plan as written.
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
  const [pendingLaunch, setPendingLaunch] = useState<TemplateLaunchTarget | null>(null)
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
    replaceExisting: boolean,
  ) => {
    if (!uid || launchLockRef.current) return
    launchLockRef.current = true
    const generation = ++launchGenerationRef.current
    setLaunchOperation({
      target,
      replaceExisting,
      status: 'pending',
      errorMessage: null,
    })

    // The session page loads with the request, so Train goes straight to it with no step between.
    const pageReady = preloadRouteByPath('/workout/new').catch(() => undefined)
    try {
      const currentTemplates = await getTemplates(uid)
      if (!isCurrentLaunch(generation)) return
      const currentTemplate = currentTemplates.find((template) => template.id === target.template.id)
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
        setLaunchOperation(null)
        onTargetUnavailable?.(target, currentTemplates)
        toast.error('Workout no longer available.')
        return
      }
      const currentTarget = { ...target, template: currentTemplate }
      const workout = target.launch
        ? await createPersistedTemplateWorkout(
            uid,
            currentTarget.template,
            currentTarget.dayIndex,
            replaceExisting,
            currentTarget.launch,
          )
        : await createPersistedTemplateWorkout(
            uid,
            currentTarget.template,
            currentTarget.dayIndex,
            replaceExisting,
          )
      await pageReady
      if (!isCurrentLaunch(generation)) return
      // The operation stays pending until this screen goes, so it keeps showing Starting… instead of the running workout.
      hydrateFromDoc(workout)
      navigate('/workout/new', { state: { launched: true } })
    } catch (error) {
      if (!isCurrentLaunch(generation)) return
      if (!replaceExisting && error instanceof TemplateLaunchConflictError) {
        setLaunchOperation(null)
        setPendingLaunch(target)
        return
      }
      console.error('[useTemplateWorkoutLaunch] launch failed', error)
      setLaunchOperation({
        target,
        replaceExisting,
        status: 'error',
        errorMessage: 'Could not start the plan.',
      })
    } finally {
      if (launchGenerationRef.current === generation) {
        launchLockRef.current = false
      }
    }
  }, [hydrateFromDoc, isCurrentLaunch, navigate, onTargetUnavailable, uid])

  const requestTemplateLaunch = useCallback(async (
    template: WorkoutTemplate,
    dayIndex: number,
    requestKey: string,
    launch?: TemplateLaunch,
  ) => {
    if (!uid || launchLockRef.current) return
    const target: TemplateLaunchTarget = launch
      ? { template, dayIndex, requestKey, launch }
      : { template, dayIndex, requestKey }
    if (hasActiveSessionWork(active)) {
      setLaunchOperation(null)
      setPendingLaunch(target)
      return
    }

    await beginLaunch(target, false)
  }, [active, beginLaunch, uid])

  const confirmTemplateLaunch = useCallback(async (launch?: TemplateLaunch) => {
    if (!pendingLaunch || launchLockRef.current) return
    const target = launch ? { ...pendingLaunch, launch } : pendingLaunch
    setPendingLaunch(null)
    await beginLaunch(target, true)
  }, [beginLaunch, pendingLaunch])

  const cancelTemplateLaunch = useCallback(() => {
    setPendingLaunch(null)
  }, [])

  const retryTemplateLaunch = useCallback(async (launch?: TemplateLaunch | null) => {
    if (!launchOperation || launchOperation.status !== 'error') return
    const { template, dayIndex, requestKey } = launchOperation.target
    const target = launch === undefined ? launchOperation.target
      : launch ? { template, dayIndex, requestKey, launch } : { template, dayIndex, requestKey }
    await beginLaunch(target, launchOperation.replaceExisting)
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
