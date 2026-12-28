import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readActiveSessionBackupRecord, writeActiveSessionBackup } from '../../lib/activeSessionBackup'
import { TemplateLaunchConflictError } from '../../lib/templateLaunchService'
import { WorkoutClosureError } from '../../lib/workoutClosureService'
import type { WorkoutTemplate } from '../../lib/templateService'
import type { ActiveWorkout } from '../../store/workoutStore'
import type { ExerciseSession } from '../../lib/exerciseDetailService'
import { resetUserCaches } from '../../lib/userCacheReset'
import { useDashboardStore } from '../../store/dashboardStore'
import { usePreviousSessions } from '../usePreviousSessions'
import { useTemplateWorkoutLaunch } from '../useTemplateWorkoutLaunch'

const mocks = vi.hoisted(() => ({
  active: null as ActiveWorkout | null,
  displaced: null as { uid: string } | null,
  getDocFromServer: vi.fn(),
  getExerciseSessions: vi.fn(),
  getTemplates: vi.fn(),
  getTemplate: vi.fn(),
  createPersistedTemplateWorkout: vi.fn(),
  hydrateFromDoc: vi.fn(),
  navigate: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('../../store/workoutStore', async importOriginal => ({
  ...await importOriginal<typeof import('../../store/workoutStore')>(),
  useWorkoutStore: Object.assign((selector: (state: {
    active: ActiveWorkout | null
    hydrateFromDoc: typeof mocks.hydrateFromDoc
  }) => unknown) => selector({
    active: mocks.active,
    hydrateFromDoc: mocks.hydrateFromDoc,
  }), { getState: () => mocks }),
}))

vi.mock('../../lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDocFromServer: mocks.getDocFromServer }))
vi.mock('../../lib/exerciseDetailService', () => ({ getExerciseSessions: mocks.getExerciseSessions }))
vi.mock('../../lib/templateLaunchService', async importOriginal => ({
  ...await importOriginal<typeof import('../../lib/templateLaunchService')>(),
  beginTemplateLaunch: (uid: string, replaces: unknown) => ({
    persist: (workout: ActiveWorkout) => mocks.createPersistedTemplateWorkout(uid, workout, replaces),
    release: () => undefined,
    assertCurrent: () => undefined,
  }),
}))

vi.mock('../../lib/templateService', async () => ({
  ...await vi.importActual<typeof import('../../lib/templateService')>('../../lib/templateService'),
  getTemplates: mocks.getTemplates,
  getTemplate: mocks.getTemplate,
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => mocks.navigate }
})

vi.mock('../../router/pageLoaders', () => ({ preloadRouteByPath: () => Promise.resolve() }))

vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

const template: WorkoutTemplate = {
  id: 'template-a',
  userId: 'user-1',
  name: 'Plan A',
  createdAt: 1,
  updatedAt: 2,
  days: [{
    name: 'Day A',
    exercises: [{
      exerciseId: 'squat',
      exerciseSource: 'global',
      name: 'Squat',
      sets: 3,
      targetReps: 5,
      targetWeight: 100,
    }],
  }],
}

const workout: ActiveWorkout = {
  sessionId: 'session-1',
  startedAt: 10,
  templateId: template.id,
  label: template.name,
  exercises: [],
}

const logged: ActiveWorkout = { ...workout, exercises: [{
  exerciseId: 'squat', exerciseSource: 'global', name: 'Squat',
  sets: [{ weight: '80', reps: '5', done: true }],
}] }

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

function wrapper({ children }: { children: ReactNode }) {
  return <MemoryRouter>{children}</MemoryRouter>
}

describe('useTemplateWorkoutLaunch', () => {
  beforeEach(() => {
    mocks.active = null
    mocks.displaced = null
    writeActiveSessionBackup('user-1', workout, { baseRevision: 'revision-1', unsynced: false })
    mocks.getDocFromServer.mockReset()
    resetUserCaches()
    mocks.getExerciseSessions.mockReset().mockResolvedValue([])
    mocks.getTemplate.mockReset().mockResolvedValue(template)
    mocks.getTemplates.mockReset().mockResolvedValue([template])
    mocks.createPersistedTemplateWorkout.mockReset()
    mocks.hydrateFromDoc.mockReset()
    mocks.navigate.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.toastError.mockReset()
  })

  it.each(['before', 'during'])('holds the plan when an unsent workout needs review %s launch', async when => {
    const plan = deferred<WorkoutTemplate>()
    mocks.getTemplate.mockReturnValueOnce(plan.promise)
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })
    if (when === 'before') mocks.displaced = { uid: 'user-1' }
    await act(async () => {
      const start = result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
      mocks.displaced = { uid: 'user-1' }
      plan.resolve(template)
      await start
    })
    expect(mocks.createPersistedTemplateWorkout).not.toHaveBeenCalled()
    expect(mocks.hydrateFromDoc).not.toHaveBeenCalled()
    expect(result.current.launchOperation).toBeNull()
  })

  it('moves from idle through pending to one hydration and navigation', async () => {
    const launch = deferred<ActiveWorkout>()
    mocks.createPersistedTemplateWorkout.mockReturnValue(launch.promise)
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })

    expect(result.current.launchOperation).toBeNull()

    act(() => {
      void result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
    })

    expect(result.current.launchOperation).toEqual({
      target: { template, dayIndex: 0, requestKey: 'templates:template-a:primary' },
      replaces: null,
      status: 'pending',
      errorMessage: null,
    })
    expect(result.current.launchingTemplateId).toBe(template.id)

    await act(async () => launch.resolve(workout))

    expect(mocks.hydrateFromDoc).toHaveBeenCalledTimes(1)
    expect(mocks.hydrateFromDoc).toHaveBeenCalledWith(workout)
    expect(mocks.navigate).toHaveBeenCalledTimes(1)
    expect(mocks.navigate).toHaveBeenCalledWith('/workout/new', { state: { launched: true } })
    // Train keeps Starting… until the session page replaces it.
    expect(result.current.launchOperation?.status).toBe('pending')
  })

  describe('previous sets on the first frame of the started session', () => {
    const squat = { exerciseId: 'squat', exerciseSource: 'global' as const }
    const bench = { exerciseId: 'bench', exerciseSource: 'global' as const }
    const last = { id: 's-1', startedAt: 5, bestSetWeight: 0, bestSetReps: 6, sets: [{ weight: 0, reps: 6 }] } as ExerciseSession
    const pair: WorkoutTemplate = {
      ...template, days: [{ ...template.days[0], exercises: [template.days[0].exercises[0], { ...template.days[0].exercises[0], ...bench }] }],
    }

    async function start(plan = template) {
      mocks.getTemplate.mockResolvedValue(plan)
      const launch = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })
      await act(() => launch.result.current.requestTemplateLaunch(plan, 0, 'templates:template-a:primary'))
      return launch
    }

    // The background read never answers here, so only what the start already knew can show.
    function firstFrame(exercises = [squat], uid = 'user-1', sessionId = workout.sessionId) {
      mocks.getExerciseSessions.mockReset().mockReturnValue(new Promise(() => undefined))
      const view = renderHook(() => usePreviousSessions(uid, exercises, sessionId))
      expect(mocks.getExerciseSessions).toHaveBeenCalledTimes(exercises.length)
      const { sessions } = view.result.current
      view.unmount()
      return sessions
    }

    beforeEach(() => mocks.createPersistedTemplateWorkout.mockResolvedValue(workout))

    it('shows the sets the start read, for this user, session and exercise only', async () => {
      mocks.getExerciseSessions.mockImplementation(async (_uid, id) => id === 'squat' ? [last] : [])
      await start(pair)

      expect(firstFrame([squat, bench])).toEqual([last, null])
      expect(firstFrame([{ ...squat, exerciseId: 'row' }])).toBeNull()
      expect(firstFrame([squat], 'user-2')).toBeNull()
      expect(firstFrame([squat], 'user-1', 'another-session')).toBeNull()
      act(() => useDashboardStore.getState().invalidateWorkoutResults('user-1'))
      expect(firstFrame()).toBeNull()
    })

    it('leaves an exercise the start could not read unknown', async () => {
      mocks.getExerciseSessions.mockImplementation(async (_uid, id) => {
        if (id === 'bench') throw new Error('offline')
        return [last]
      })
      await start(pair)

      expect(firstFrame([squat])).toEqual([last])
      expect(firstFrame([bench])).toBeNull()
      expect(firstFrame([squat, bench])).toBeNull()
    })

    it('drops the sets when history changed during the start or the user signed out after it', async () => {
      mocks.getExerciseSessions.mockImplementationOnce(async () => {
        useDashboardStore.getState().invalidateWorkoutResults('user-1')
        return [last]
      })
      await start()
      expect(firstFrame()).toBeNull()

      mocks.getExerciseSessions.mockReset().mockResolvedValue([last])
      await start()
      resetUserCaches()
      expect(firstFrame()).toBeNull()
    })

    it('shows nothing after a failed start and the read sets after its retry', async () => {
      mocks.getExerciseSessions.mockResolvedValue([last])
      mocks.createPersistedTemplateWorkout.mockReset().mockRejectedValueOnce(new Error('ack lost')).mockResolvedValue(workout)
      const { result } = await start()
      expect(firstFrame()).toBeNull()

      await act(() => result.current.retryTemplateLaunch())
      expect(firstFrame()).toEqual([last])
    })

    it('shows nothing when the screen is left before the start answers', async () => {
      const saved = deferred<ActiveWorkout>()
      const sent = deferred<void>()
      mocks.getExerciseSessions.mockResolvedValue([last])
      mocks.createPersistedTemplateWorkout.mockReset().mockImplementation(() => { sent.resolve(); return saved.promise })
      const { result, unmount } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })
      await act(async () => {
        const requested = result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
        await sent.promise
        unmount()
        saved.resolve(workout)
        await requested
      })
      expect(firstFrame()).toBeNull()
    })
  })

  it('opens the running plan without hydrating over edits already seen by the listener', async () => {
    const started = deferred<ActiveWorkout>()
    const waiting = deferred<void>()
    mocks.createPersistedTemplateWorkout.mockImplementationOnce(() => {
      waiting.resolve()
      return started.promise
    })
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })
    await act(async () => {
      const pending = result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
      await waiting.promise
      mocks.active = logged
      started.resolve(workout)
      await pending
    })

    expect(mocks.hydrateFromDoc).not.toHaveBeenCalled()
    expect(mocks.navigate).toHaveBeenCalledWith('/workout/new', { state: { launched: true } })
  })

  it.each([
    ['deleted', null],
    ['emptied', { ...template, days: [{ ...template.days[0], exercises: [] }] }],
    ['changed', { ...template, days: [{ ...template.days[0], name: 'Renamed day' }] }],
  ])('invalidates a %s template target before starting a workout', async (_state, freshTemplate) => {
    const onTargetUnavailable = vi.fn()
    mocks.getTemplate.mockResolvedValueOnce(freshTemplate)
    mocks.getTemplates.mockResolvedValueOnce(freshTemplate ? [freshTemplate] : [])
    const { result } = renderHook(
      () => useTemplateWorkoutLaunch('user-1', onTargetUnavailable),
      { wrapper },
    )

    await act(async () => {
      await result.current.requestTemplateLaunch(template, 0, 'dashboard:template-a:selection:0')
    })

    expect(mocks.createPersistedTemplateWorkout).not.toHaveBeenCalled()
    expect(mocks.hydrateFromDoc).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(onTargetUnavailable).toHaveBeenCalledWith(
      {
        template,
        dayIndex: 0,
        requestKey: 'dashboard:template-a:selection:0',
      },
      freshTemplate ? [freshTemplate] : [],
    )
    expect(result.current.launchOperation).toBeNull()
  })

  it('revalidates a pending replacement after confirmation', async () => {
    const onTargetUnavailable = vi.fn()
    mocks.active = { ...workout, label: 'Current workout' }
    const { result } = renderHook(
      () => useTemplateWorkoutLaunch('user-1', onTargetUnavailable),
      { wrapper },
    )

    await act(async () => {
      await result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
    })
    mocks.getTemplate.mockResolvedValueOnce(null)
    mocks.getTemplates.mockResolvedValueOnce([])
    await act(async () => {
      await result.current.confirmTemplateLaunch()
    })

    expect(mocks.createPersistedTemplateWorkout).not.toHaveBeenCalled()
    expect(onTargetUnavailable).toHaveBeenCalledTimes(1)
    expect(result.current.pendingLaunch).toBeNull()
  })

  it('never sends discard based on the cached list when the selected plan cannot be confirmed', async () => {
    mocks.active = workout
    mocks.getTemplate.mockRejectedValueOnce(new Error('offline'))
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })
    await act(() => result.current.requestTemplateLaunch(template, 0, 'plan'))
    await act(() => result.current.confirmTemplateLaunch())

    expect(result.current.launchOperation?.status).toBe('error')
    expect(mocks.createPersistedTemplateWorkout).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('keeps read failures retryable and revalidates the target on retry', async () => {
    const onTargetUnavailable = vi.fn()
    mocks.getTemplate
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(null)
    mocks.getTemplates.mockResolvedValueOnce([])
    const { result } = renderHook(
      () => useTemplateWorkoutLaunch('user-1', onTargetUnavailable),
      { wrapper },
    )

    await act(async () => {
      await result.current.requestTemplateLaunch(template, 0, 'dashboard:template-a:selection:0')
    })
    expect(result.current.launchOperation?.status).toBe('error')
    expect(onTargetUnavailable).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.retryTemplateLaunch()
    })

    expect(mocks.createPersistedTemplateWorkout).not.toHaveBeenCalled()
    expect(onTargetUnavailable).toHaveBeenCalledTimes(1)
    expect(result.current.launchOperation).toBeNull()
  })

  it('stores the exact failed target as a retryable non-replace operation', async () => {
    mocks.createPersistedTemplateWorkout.mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })

    await act(async () => {
      await result.current.requestTemplateLaunch(template, 0, 'templates:template-a:summary:0')
    })

    expect(result.current.launchOperation).toEqual({
      target: { template, dayIndex: 0, requestKey: 'templates:template-a:summary:0' },
      replaces: null,
      candidate: expect.objectContaining({ workout: expect.objectContaining({ templateId: template.id }) }),
      status: 'error',
      errorMessage: 'Could not start the plan.',
    })
    expect(result.current.launchingTemplateId).toBeNull()
  })

  it('retries the submitted workout with the same id and recommendations after an unknown result', async () => {
    const overrides = { items: [{ dayExerciseIndex: 0, sets: 2, weight: 102.5, reps: 5 }] }
    mocks.createPersistedTemplateWorkout
      .mockRejectedValueOnce(new Error('ack lost'))
      .mockResolvedValueOnce(workout)
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })

    await act(() => result.current.requestTemplateLaunch(template, 0, 'dashboard:template-a:quick', overrides))
    const candidate = result.current.launchOperation?.candidate?.workout
    expect(candidate?.exercises[0].sets).toHaveLength(2)
    expect(candidate?.exercises[0].sets[0].weight).toBe('102.5')
    await act(() => result.current.retryTemplateLaunch())

    expect(mocks.createPersistedTemplateWorkout).toHaveBeenNthCalledWith(2, 'user-1', candidate, null)
    expect(mocks.navigate).toHaveBeenCalledOnce()
  })

  it('keeps the session id when Today recomputes a failed launch or returns to the plan as written', async () => {
    const overrides = { items: [{ dayExerciseIndex: 0, sets: 2, weight: 102.5, reps: 5 }] }
    mocks.createPersistedTemplateWorkout
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(workout)
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })

    await act(() => result.current.requestTemplateLaunch(template, 0, 'dashboard:template-a:quick'))
    await act(() => result.current.retryTemplateLaunch(overrides))
    await act(() => result.current.retryTemplateLaunch(null))

    const submitted = mocks.createPersistedTemplateWorkout.mock.calls.map(([, candidate]) => candidate as ActiveWorkout)
    expect(submitted.map(candidate => candidate.exercises[0].sets.length)).toEqual([3, 2, 3])
    expect(new Set(submitted.map(candidate => candidate.sessionId)).size).toBe(1)
  })

  it('opens the conflict dialog without calling the service when local work exists', async () => {
    writeActiveSessionBackup('user-1', logged, { baseRevision: 'revision-1', unsynced: false })
    mocks.active = { ...logged, exercises: [{ ...logged.exercises[0], clientId: 'row' }] }
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })

    await act(async () => {
      await result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
    })

    expect(result.current.pendingLaunch).toEqual({
      template,
      dayIndex: 0,
      requestKey: 'templates:template-a:primary',
      replaces: { session: logged, sessionRevision: 'revision-1' },
    })
    expect(mocks.getDocFromServer).not.toHaveBeenCalled()
    expect(mocks.createPersistedTemplateWorkout).not.toHaveBeenCalled()
  })

  it.each([workout.sessionId, 'another-session'])('keeps the original confirmation when %s changes before consent and retry', async (sessionId) => {
    mocks.active = workout
    writeActiveSessionBackup('user-1', workout, { baseRevision: 'old', unsynced: true, unanswered: ['revision-1'] })
    mocks.getDocFromServer.mockResolvedValueOnce({
      exists: () => true, data: () => ({ ...workout, sessionRevision: 'revision-1' }),
    })
    mocks.createPersistedTemplateWorkout
      .mockRejectedValueOnce(new WorkoutClosureError('ambiguous', 'ack lost'))
      .mockRejectedValueOnce(new WorkoutClosureError('definitive', 'Conflict', { status: 409, code: 'active_session_changed' }))
    const { result, rerender } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })

    await act(() => result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary'))
    mocks.active = { ...logged, sessionId }
    writeActiveSessionBackup('user-1', mocks.active, { baseRevision: 'revision-2', unsynced: false })
    rerender()
    await act(() => result.current.confirmTemplateLaunch())

    const original = { session: workout, sessionRevision: 'revision-1' }
    const candidate = result.current.launchOperation?.candidate?.workout
    expect(result.current.launchOperation).toMatchObject({ replaces: original, status: 'error' })
    expect(mocks.createPersistedTemplateWorkout).toHaveBeenCalledWith('user-1', candidate, original)

    await act(() => result.current.retryTemplateLaunch({ items: [{ dayExerciseIndex: 0, sets: 1 }] }))
    expect(mocks.createPersistedTemplateWorkout).toHaveBeenNthCalledWith(
      2, 'user-1', expect.objectContaining({ sessionId: candidate?.sessionId }), original,
    )
    expect(result.current.pendingLaunch).toBeNull()
    expect(result.current.launchOperation).toBeNull()
    expect(mocks.hydrateFromDoc).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledOnce()
  })

  it.each([
    ['another tab', logged, 'unanswered'],
    ['another device', workout, 'new-revision'],
  ] as const)('requires a new decision for an unseen set from %s after a lost reply', async (_source, draft, sessionRevision) => {
    mocks.active = workout
    const backup = writeActiveSessionBackup('user-1', draft, {
      baseRevision: 'revision-1', unsynced: true, unanswered: ['unanswered'],
    })
    mocks.getDocFromServer.mockResolvedValueOnce({
      exists: () => true, data: () => ({ ...logged, sessionRevision }),
    })
    const { result, rerender } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })
    await act(() => result.current.requestTemplateLaunch(template, 0, 'plan'))
    expect(result.current.pendingLaunch).toBeNull()
    expect(result.current.launchOperation).toBeNull()
    expect(readActiveSessionBackupRecord('user-1')).toEqual(backup)
    expect(mocks.toastError).toHaveBeenCalledOnce()

    mocks.active = logged
    writeActiveSessionBackup('user-1', logged, { baseRevision: sessionRevision, unsynced: false })
    rerender()
    await act(() => result.current.retryTemplateLaunch())
    expect(result.current.pendingLaunch).toBeNull()
    await act(() => result.current.requestTemplateLaunch(template, 0, 'plan'))
    expect(result.current.pendingLaunch).toMatchObject({ replaces: { session: logged, sessionRevision } })
    expect(mocks.createPersistedTemplateWorkout).not.toHaveBeenCalled()
  })

  it('deduplicates a double click while a launch is pending', async () => {
    const launch = deferred<ActiveWorkout>()
    mocks.createPersistedTemplateWorkout.mockReturnValue(launch.promise)
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })

    act(() => {
      void result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
      void result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
    })

    await act(async () => { await Promise.resolve() })
    expect(mocks.createPersistedTemplateWorkout).toHaveBeenCalledTimes(1)
    await act(async () => launch.resolve(workout))
  })

  it('does not hydrate or navigate for a stale user generation', async () => {
    const launch = deferred<ActiveWorkout>()
    mocks.createPersistedTemplateWorkout.mockReturnValue(launch.promise)
    const { result, rerender } = renderHook(
      ({ uid }: { uid: string }) => useTemplateWorkoutLaunch(uid),
      { initialProps: { uid: 'user-1' }, wrapper },
    )

    act(() => {
      void result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
    })
    rerender({ uid: 'user-2' })
    await act(async () => launch.resolve(workout))

    expect(mocks.hydrateFromDoc).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it('clears a failed operation on uid change and cannot retry the old target', async () => {
    mocks.createPersistedTemplateWorkout.mockRejectedValue(new Error('offline'))
    const { result, rerender } = renderHook(
      ({ uid }: { uid: string }) => useTemplateWorkoutLaunch(uid),
      { initialProps: { uid: 'user-1' }, wrapper },
    )

    await act(async () => {
      await result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
    })
    expect(result.current.launchOperation?.status).toBe('error')

    rerender({ uid: 'user-2' })

    expect(result.current.launchOperation).toBeNull()
    await act(async () => {
      await result.current.retryTemplateLaunch()
    })
    expect(mocks.createPersistedTemplateWorkout).toHaveBeenCalledTimes(1)
  })

  it('clears the conflict dialog on uid change and cannot confirm the old target', async () => {
    mocks.active = { ...workout, label: 'Trwająca session' }
    const { result, rerender } = renderHook(
      ({ uid }: { uid: string }) => useTemplateWorkoutLaunch(uid),
      { initialProps: { uid: 'user-1' }, wrapper },
    )

    await act(async () => {
      await result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
    })
    expect(result.current.pendingLaunch).not.toBeNull()

    rerender({ uid: 'user-2' })

    expect(result.current.pendingLaunch).toBeNull()
    await act(async () => {
      await result.current.confirmTemplateLaunch()
    })
    expect(mocks.createPersistedTemplateWorkout).not.toHaveBeenCalled()
  })

  it.each(['navigation', 'account switch', 'plan change', 'leaving before discard'])('settles a delayed plan read after %s', async reason => {
    if (reason === 'leaving before discard') mocks.active = workout
    const plan = deferred<WorkoutTemplate>()
    mocks.getTemplate.mockReturnValueOnce(plan.promise)
    const saved: ActiveWorkout[] = []
    mocks.createPersistedTemplateWorkout.mockImplementationOnce(async (_uid, candidate) => {
      saved.push(candidate)
      return candidate
    })
    const { result, unmount, rerender } = renderHook(
      ({ uid }: { uid: string }) => useTemplateWorkoutLaunch(uid),
      { initialProps: { uid: 'user-1' }, wrapper },
    )
    if (mocks.active) await act(() => result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary'))
    let requested: Promise<void>
    act(() => {
      requested = mocks.active
        ? result.current.confirmTemplateLaunch()
        : result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
    })
    if (reason === 'account switch') rerender({ uid: 'user-2' })
    else unmount()
    await act(async () => {
      plan.resolve(reason === 'plan change' ? { ...template, days: [] } : template)
      await requested
    })

    expect(saved.map(item => item.templateId)).toEqual(reason === 'navigation' ? [template.id] : [])
    expect(mocks.hydrateFromDoc).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('dismisses the stored error without changing the conflict target', async () => {
    mocks.createPersistedTemplateWorkout.mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })

    await act(async () => {
      await result.current.requestTemplateLaunch(template, 0, 'templates:template-a:primary')
    })
    act(() => result.current.dismissTemplateLaunchError())

    expect(result.current.launchOperation).toBeNull()
    expect(result.current.pendingLaunch).toBeNull()
  })

  it('asks about the first server conflict and retires the confirmation if another workout arrives', async () => {
    const current = { session: { ...workout, sessionId: 'server-session' }, sessionRevision: 'revision-server' }
    mocks.createPersistedTemplateWorkout.mockRejectedValueOnce(new TemplateLaunchConflictError(current))
      .mockRejectedValueOnce(new TemplateLaunchConflictError({ session: { ...workout, sessionId: 'winner' }, sessionRevision: 'newer' }))
    const { result } = renderHook(() => useTemplateWorkoutLaunch('user-1'), { wrapper })

    await act(async () => {
      await result.current.requestTemplateLaunch(template, 0, 'templates:template-a:detail:0')
    })

    expect(result.current.pendingLaunch).toEqual({
      template,
      dayIndex: 0,
      requestKey: 'templates:template-a:detail:0',
      replaces: current,
    })
    expect(result.current.launchOperation).toBeNull()
    await act(() => result.current.confirmTemplateLaunch())
    expect(mocks.createPersistedTemplateWorkout).toHaveBeenLastCalledWith('user-1', expect.anything(), current)
    expect(result.current.pendingLaunch).toBeNull()
    expect(result.current.launchOperation).toBeNull()
    expect(mocks.hydrateFromDoc).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })
})
