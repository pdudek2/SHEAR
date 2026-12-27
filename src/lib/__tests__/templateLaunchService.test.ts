import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from 'firebase/auth'

const auth = vi.hoisted(() => ({ currentUser: { uid: 'user-1' } }))
vi.mock('../exerciseDetailService', () => ({ getExerciseSessions: vi.fn() }))
vi.mock('../firebase', () => ({ db: {}, auth }))
vi.mock('../activeSessionBackup', () => ({ readActiveSessionBackupRecord: vi.fn(), writeActiveSessionBackup: vi.fn(), clearActiveSessionBackup: vi.fn() }))
vi.mock('firebase/firestore', () => ({ doc: () => ({}), getDocFromServer: vi.fn(), runTransaction: vi.fn() }))
vi.mock('../workoutClosureService', async importOriginal => ({
  ...await importOriginal<typeof import('../workoutClosureService')>(),
  discardWorkoutSession: vi.fn(),
}))

import { getDocFromServer, runTransaction } from 'firebase/firestore'
import { useWorkoutStore, type ActiveWorkout } from '../../store/workoutStore'
import { useAuthStore } from '../../store/authStore'
import { clearActiveSessionBackup, readActiveSessionBackupRecord, writeActiveSessionBackup } from '../activeSessionBackup'
import { rememberSessionConfirmation } from '../activeSessionSaveQueue'
import { ActiveSessionConflictError, type ClaimedActiveSession } from '../activeSessionService'
import { discardWorkoutSession, WorkoutClosureError } from '../workoutClosureService'
import { readWorkoutClosureIntent } from '../workoutClosureIntent'
import { getExerciseSessions } from '../exerciseDetailService'
import { beginTemplateLaunch, prepareTemplateWorkout, templateReplacementTarget } from '../templateLaunchService'
import type { WorkoutTemplate } from '../templateService'

async function createPersistedTemplateWorkout(uid: string, candidate: ActiveWorkout, replaces: ClaimedActiveSession | null) {
  const attempt = beginTemplateLaunch(uid, replaces)
  try {
    return await attempt.persist(candidate)
  } finally {
    attempt.release()
  }
}

const unanswered = {
  uid: 'user-1', savedAt: 1, unsynced: true, baseRevision: 'revision-1', unanswered: ['landed', 'lost'],
  session: {
    sessionId: 'replaced-session', startedAt: 1,
    exercises: [{
      exerciseId: 'squat', exerciseSource: 'global' as const, name: 'Squat',
      sets: [{ weight: '80', reps: '5', done: true }],
    }],
  },
}

function templateWithDuplicateExercise(): WorkoutTemplate {
  const exercise = {
    exerciseId: 'incline-bench-press',
    exerciseSource: 'global' as const,
    name: 'Incline Bench Press',
    sets: 3,
    targetReps: 8,
    targetWeight: 30,
  }
  return {
    id: 'template-1',
    userId: 'user-1',
    name: 'Upper',
    createdAt: 1,
    updatedAt: 2,
    days: [{ name: 'Day 1', exercises: [exercise, { ...exercise }] }],
  }
}

function templateWithTargets(): WorkoutTemplate {
  return {
    id: 'template-2',
    userId: 'user-1',
    name: 'Lower',
    createdAt: 1,
    updatedAt: 2,
    days: [{
      name: 'Day 1',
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
}

describe('template workout launch', () => {
  let active: Record<string, unknown> | null
  const set = vi.fn()
  const get = async () => ({ exists: () => active !== null, data: () => active })

  afterEach(() => {
    vi.unstubAllGlobals()
    useWorkoutStore.getState().clearWorkout()
    useAuthStore.setState(useAuthStore.getInitialState())
  })

  beforeEach(() => {
    const saved = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => { saved.set(key, value) },
      removeItem: (key: string) => { saved.delete(key) },
    })
    vi.clearAllMocks()
    auth.currentUser = { uid: 'user-1' }
    useAuthStore.getState().setUser(auth.currentUser as User)
    active = null
    vi.mocked(getDocFromServer).mockImplementation(get as never)
    vi.mocked(runTransaction).mockImplementation(async (_db, update) => update({ get, set } as never))
    vi.mocked(readActiveSessionBackupRecord).mockReturnValue(null)
    vi.mocked(clearActiveSessionBackup).mockImplementation(() => { vi.mocked(readActiveSessionBackupRecord).mockReturnValue(null) })
    vi.mocked(getExerciseSessions).mockResolvedValue([])
  })

  it('loads each unique exercise once and persists history-backed values', async () => {
    vi.mocked(getExerciseSessions).mockResolvedValue([{
      id: 'session-1',
      workoutId: 'workout-1',
      startedAt: 10,
      label: 'Upper',
      totalSets: 3,
      totalReps: 18,
      totalVolume: 765,
      bestSetWeight: 42.5,
      bestSetReps: 6,
      sets: [{ weight: 42.5, reps: 6 }],
    }])

    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithDuplicateExercise(), 0)
    const workout = await createPersistedTemplateWorkout('user-1', candidate, null)

    expect(getExerciseSessions).toHaveBeenCalledTimes(1)
    expect(getExerciseSessions).toHaveBeenCalledWith('user-1', 'incline-bench-press', 'global', 1)
    expect(workout.exercises[0].sets[0]).toEqual({ weight: '42.5', reps: '8', done: false })
    expect(discardWorkoutSession).not.toHaveBeenCalled()
    expect(writeActiveSessionBackup).toHaveBeenCalledWith('user-1', workout, {
      baseRevision: set.mock.calls[0][1].sessionRevision,
      unsynced: false,
    })
  })

  it.each([
    ['server-revision', null],
    [null, null],
    ['landed', unanswered],
    ['revision-1', unanswered],
  ] as const)('closes the confirmed session at revision %s before claiming the slot', async (sessionRevision, backup) => {
    vi.mocked(getExerciseSessions).mockRejectedValue(new Error('history unavailable'))
    vi.mocked(readActiveSessionBackupRecord).mockReturnValue(backup)
    const session = backup?.session ?? { sessionId: 'replaced-session', startedAt: 1, exercises: [] }
    active = { ...session, sessionRevision }
    vi.mocked(discardWorkoutSession).mockImplementationOnce(async () => {
      expect(readWorkoutClosureIntent('user-1')).toMatchObject({
        action: 'discard', session, discardRevision: sessionRevision,
      })
      active = null
      return { status: 'discarded' }
    })
    const confirmed = await templateReplacementTarget('user-1', 'replaced-session')
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const workout = await createPersistedTemplateWorkout('user-1', candidate, confirmed)

    expect(workout.exercises[0].sets[0]).toEqual({ weight: '100', reps: '5', done: false })
    expect(discardWorkoutSession).toHaveBeenCalledWith('replaced-session', sessionRevision)
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    if (backup) expect(readActiveSessionBackupRecord('user-1')).toBeNull()
    expect(set).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ sessionId: candidate.sessionId }))
  })

  it('keeps an ambiguous discard recoverable without claiming the plan or erasing an earlier finish', async () => {
    active = { sessionId: 'replaced-session', startedAt: 1, exercises: [], sessionRevision: 'rev-a' }
    const original = await templateReplacementTarget('user-1', 'replaced-session')
    const { workout } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const ambiguous = new WorkoutClosureError('ambiguous', 'Lost reply')
    vi.mocked(discardWorkoutSession).mockRejectedValueOnce(ambiguous)
    await expect(createPersistedTemplateWorkout('user-1', workout, original)).rejects.toBe(ambiguous)
    expect(readWorkoutClosureIntent('user-1')).toMatchObject({
      action: 'discard', session: { sessionId: 'replaced-session' }, discardRevision: 'rev-a',
    })
    expect(set).not.toHaveBeenCalled()

    const later = { action: 'finish' as const, session: workout, createdAt: 2, sessionRevision: 'rev-b' }
    localStorage.setItem('ironlog:workout-closure:user-1', JSON.stringify({ uid: 'user-1', intent: later }))
    await expect(createPersistedTemplateWorkout('user-1', workout, original)).rejects.toThrow()
    expect(readWorkoutClosureIntent('user-1')).toEqual(later)
    expect(discardWorkoutSession).toHaveBeenCalledTimes(1)
    expect(set).not.toHaveBeenCalled()
  })

  it('preserves a later finish during a discard and requires recovery before any new claim', async () => {
    active = { sessionId: 'old', startedAt: 1, exercises: [], sessionRevision: 'rev-a' }
    const original = await templateReplacementTarget('user-1', 'old')
    const { workout } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const later = { action: 'finish' as const, session: { ...workout, sessionId: 'later' }, createdAt: 2 }
    vi.mocked(discardWorkoutSession).mockImplementationOnce(async () => {
      active = null
      localStorage.setItem('ironlog:workout-closure:user-1', JSON.stringify({ uid: 'user-1', intent: later }))
      return { status: 'discarded' }
    })

    await expect(createPersistedTemplateWorkout('user-1', workout, original)).rejects.toThrow()
    await expect(createPersistedTemplateWorkout('user-1', workout, null)).rejects.toThrow()
    expect(readWorkoutClosureIntent('user-1')).toEqual(later)
    expect(set).not.toHaveBeenCalled()
  })

  it('leaves the session alone when storage rejects the replacement intent', async () => {
    active = { sessionId: 'replaced-session', startedAt: 1, exercises: [], sessionRevision: 'rev-a' }
    const original = await templateReplacementTarget('user-1', 'replaced-session')
    const { workout } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    localStorage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') }

    await expect(createPersistedTemplateWorkout('user-1', workout, original)).rejects.toThrow()
    expect(discardWorkoutSession).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
  })

  it('refuses to target a different server session if the local revision is unavailable', async () => {
    active = { sessionId: 'new-session', startedAt: 1, exercises: [], sessionRevision: 'new-revision' }
    await expect(templateReplacementTarget('user-1', 'replaced-session'))
      .rejects.toBeInstanceOf(ActiveSessionConflictError)
  })

  it.each([
    ['replaced-session', 'another-device'],
    ['replaced-session', null],
    ['another-session', 'landed'],
  ])('does not treat %s at %s as the unanswered save', async (sessionId, sessionRevision) => {
    vi.mocked(readActiveSessionBackupRecord).mockReturnValue(unanswered)
    active = { ...unanswered.session, sessionId, sessionRevision }

    await expect(templateReplacementTarget('user-1', 'replaced-session')).rejects.toBeInstanceOf(ActiveSessionConflictError)
    expect(writeActiveSessionBackup).not.toHaveBeenCalled()
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
  })

  it.each(['another set', 'another workout', 'account switch'])('stops before discard after %s during confirmation', async (change) => {
    vi.mocked(readActiveSessionBackupRecord).mockReturnValue(unanswered)
    active = { ...unanswered.session, sessionRevision: 'landed' }
    const confirmed = await templateReplacementTarget('user-1', 'replaced-session')
    const { workout } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    if (change === 'another set') {
      const newer = structuredClone(unanswered)
      const sets = newer.session.exercises[0].sets
      sets.push({ ...sets[0], reps: '7' })
      vi.mocked(readActiveSessionBackupRecord).mockReturnValue(newer)
    } else if (change === 'another workout') {
      useWorkoutStore.getState().startWorkout()
    } else {
      auth.currentUser = { uid: 'user-2' }
    }

    await expect(createPersistedTemplateWorkout('user-1', workout, confirmed)).rejects.toThrow()
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(discardWorkoutSession).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
  })

  it.each([
    ['new-session', 'revision-1'],
    ['replaced-session', 'revision-2'],
  ])('never discards an unconfirmed version (%s, %s)', async (sessionId, sessionRevision) => {
    vi.mocked(readActiveSessionBackupRecord).mockReturnValue({
      uid: 'user-1', savedAt: 1, unsynced: true, baseRevision: 'revision-1',
      session: { sessionId: 'replaced-session', startedAt: 1, exercises: [] },
    })
    active = { sessionId, startedAt: 1, exercises: [], sessionRevision }
    const confirmed = await templateReplacementTarget('user-1', 'replaced-session')
    expect(getDocFromServer).not.toHaveBeenCalled()
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    vi.mocked(discardWorkoutSession).mockRejectedValueOnce(new WorkoutClosureError('definitive', 'closure conflict', { status: 409 }))

    await expect(createPersistedTemplateWorkout('user-1', candidate, confirmed)).rejects.toThrow('closure conflict')

    expect(discardWorkoutSession).toHaveBeenCalledWith('replaced-session', 'revision-1')
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(set).not.toHaveBeenCalled()
    expect(writeActiveSessionBackup).not.toHaveBeenCalled()
  })

  it('preserves a workout started between discard and claim, including a blank one', async () => {
    const confirmed = { session: { sessionId: 'replaced-session', startedAt: 1, exercises: [] }, sessionRevision: 'revision-1' }
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    vi.mocked(discardWorkoutSession).mockImplementationOnce(async () => {
      active = { sessionId: 'new-session', startedAt: 2, exercises: [], sessionRevision: 'new-revision' }
      return { status: 'discarded' }
    })

    await expect(createPersistedTemplateWorkout('user-1', candidate, confirmed))
      .rejects.toMatchObject({ current: { session: { sessionId: 'new-session' }, sessionRevision: 'new-revision' } })
    expect(discardWorkoutSession).toHaveBeenCalledExactlyOnceWith('replaced-session', 'revision-1')
    expect(set).not.toHaveBeenCalled()
    expect(writeActiveSessionBackup).not.toHaveBeenCalled()
  })

  it.each(['before a claim', 'during a claim', 'during discard'])('keeps unsynced work from another tab %s', async timing => {
    const { workout } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const draft = { ...unanswered, displaced: 'closed' as const }
    const change = () => vi.mocked(readActiveSessionBackupRecord).mockReturnValue(draft)
    const prior = timing === 'during discard' ? { session: unanswered.session, sessionRevision: 'landed' } : null
    if (timing === 'before a claim') change()
    if (timing === 'during a claim') {
      vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
        const result = await update({ get, set } as never)
        change()
        return result
      })
    }
    if (prior) {
      vi.mocked(readActiveSessionBackupRecord).mockReturnValue(unanswered)
      vi.mocked(discardWorkoutSession).mockImplementationOnce(async () => {
        change()
        return { status: 'discarded' }
      })
    }

    await expect(createPersistedTemplateWorkout('user-1', workout, prior)).rejects.toThrow()
    expect(readActiveSessionBackupRecord('user-1')).toEqual(draft)
    expect(writeActiveSessionBackup).not.toHaveBeenCalled()
    if (timing !== 'during a claim') expect(set).not.toHaveBeenCalled()
  })

  it.each(['preparing', 'saved'])('retires an earlier plan while the next plan is %s', async (phase) => {
    const { workout: first } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const second = { ...first, sessionId: 'second-plan', label: 'Second plan' }
    let next: ReturnType<typeof beginTemplateLaunch> | undefined
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => update({
      get: async () => {
        next = beginTemplateLaunch('user-1', null)
        if (phase === 'saved') {
          await next.persist(second)
          next.release()
        }
        return get()
      }, set,
    } as never))

    try {
      await expect(createPersistedTemplateWorkout('user-1', first, null)).rejects.toBeInstanceOf(ActiveSessionConflictError)
      if (phase === 'preparing') {
        expect(set).not.toHaveBeenCalled()
        await next!.persist(second)
      }
      expect(set.mock.calls.map(([, data]) => data.sessionId)).toEqual([second.sessionId])
      expect(writeActiveSessionBackup).toHaveBeenCalledTimes(1)
      expect(vi.mocked(writeActiveSessionBackup).mock.calls[0]?.[1]).toEqual(second)
    } finally {
      next?.release()
    }
  })

  it('does not revive a plan after a workout started and closed during preparation', async () => {
    const attempt = beginTemplateLaunch('user-1', null)
    try {
      useWorkoutStore.getState().startWorkout()
      useWorkoutStore.getState().clearWorkout()
      const { workout } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
      await expect(attempt.persist(workout)).rejects.toBeInstanceOf(ActiveSessionConflictError)
      expect(set).not.toHaveBeenCalled()
    } finally {
      attempt.release()
    }
  })

  it('does not start after a workout visible before the claim was dismissed', async () => {
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    useWorkoutStore.getState().startWorkout()
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
      useWorkoutStore.getState().clearWorkout()
      return update({ get, set } as never)
    })

    await expect(createPersistedTemplateWorkout('user-1', candidate, null)).rejects.toBeInstanceOf(ActiveSessionConflictError)
    expect(set).not.toHaveBeenCalled()
  })

  it.each(['before the read', 'during the read', 'before replay'])('offers a concurrent session observed %s', async (when) => {
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const other = { sessionId: 'other', startedAt: 123, exercises: [] }
    const show = () => {
      useWorkoutStore.getState().hydrateFromDoc(other)
      active = { ...other, sessionRevision: 'confirmed' }
    }
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
      if (when === 'before replay') await update({ get, set: () => undefined } as never)
      if (when !== 'during the read') show()
      return update({
        get: async () => {
          if (when === 'during the read') show()
          return get()
        }, set,
      } as never)
    })

    await expect(createPersistedTemplateWorkout('user-1', candidate, null)).rejects.toMatchObject({
      current: { session: other, sessionRevision: 'confirmed' },
    })
    expect(set).not.toHaveBeenCalled()
    expect(writeActiveSessionBackup).not.toHaveBeenCalled()
  })

  it('does not create a plan from an empty read while another session is open locally', async () => {
    const { workout } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    useWorkoutStore.getState().startWorkout()
    await expect(createPersistedTemplateWorkout('user-1', workout, null)).rejects.toBeInstanceOf(ActiveSessionConflictError)
    expect(set).not.toHaveBeenCalled()
  })

  it.each(['first launch', 'replacement'])('resumes later edits after a lost response to a %s', async mode => {
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const edited = { ...candidate, label: 'Edited remotely' }
    active = { ...edited, sessionRevision: 'new-revision' }

    const replaces = mode === 'replacement' ? { session: unanswered.session, sessionRevision: 'discarded' } : null
    if (replaces) {
      useWorkoutStore.getState().hydrateFromDoc(candidate)
      rememberSessionConfirmation('user-1', candidate, 'older-revision', null)
    }
    await expect(createPersistedTemplateWorkout('user-1', candidate, replaces)).resolves.toEqual(edited)
    expect(discardWorkoutSession).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
    expect(writeActiveSessionBackup).toHaveBeenCalledWith('user-1', edited, {
      baseRevision: 'new-revision', unsynced: false,
    })
  })

  it.each(['before a retry', 'during a read', 'after the commit', 'after signing back in', 'after closing this plan'])('does not resume a superseded plan %s', async timing => {
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const supersede = () => {
      if (timing === 'after signing back in') {
        useAuthStore.getState().setUser(null)
        useAuthStore.getState().setUser(auth.currentUser as User)
        return
      }
      if (timing === 'after closing this plan') useWorkoutStore.getState().hydrateFromDoc(candidate)
      else useWorkoutStore.getState().startWorkout()
      useWorkoutStore.getState().clearWorkout()
    }
    const writes: string[] = []
    const attempt = { get: async () => {
      if (timing === 'during a read') supersede()
      return get()
    }, set: (_ref: unknown, data: ActiveWorkout) => writes.push(data.sessionId) }
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
      const first = await update(attempt as never)
      if (timing !== 'during a read') supersede()
      if (timing === 'before a retry') return update(attempt as never)
      return first
    })

    await expect(createPersistedTemplateWorkout('user-1', candidate, null)).rejects.toBeInstanceOf(ActiveSessionConflictError)
    expect(writes).toEqual(timing === 'during a read' ? [] : [candidate.sessionId])
    expect(writeActiveSessionBackup).not.toHaveBeenCalled()
  })

  it.each(['the same plan', 'the same plan with full storage', 'another workout'])('leaves a newer confirmation of %s intact when the start responds last', async (source) => {
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const edited = { ...candidate, label: 'Edited remotely' }
    if (source === 'another workout') edited.sessionId = 'new-workout'
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
      const confirmed = await update({ get, set } as never)
      if (source === 'the same plan with full storage') {
        useWorkoutStore.getState().hydrateFromDoc(edited)
        rememberSessionConfirmation('user-1', edited, 'confirmed-edit', null)
      } else {
        vi.mocked(readActiveSessionBackupRecord).mockReturnValue({
          uid: 'user-1', savedAt: 1, unsynced: false, baseRevision: 'confirmed-edit', session: edited,
        })
      }
      return confirmed
    })

    const start = createPersistedTemplateWorkout('user-1', candidate, null)
    if (source === 'the same plan with full storage') {
      await expect(start).resolves.toMatchObject(edited)
      expect(writeActiveSessionBackup).toHaveBeenCalledWith('user-1', expect.objectContaining({ label: edited.label }), {
        baseRevision: 'confirmed-edit', unsynced: false,
      })
      return
    }
    if (source === 'the same plan') await expect(start).resolves.toEqual(edited)
    else await expect(start).rejects.toBeInstanceOf(ActiveSessionConflictError)
    expect(writeActiveSessionBackup).not.toHaveBeenCalled()
  })

  it('keeps unsynced edits to the launched session while recovering a lost response', async () => {
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    const edited = { ...candidate, label: 'Edited locally' }
    active = { ...candidate, sessionRevision: 'launch-revision' }
    vi.mocked(readActiveSessionBackupRecord).mockReturnValue({
      uid: 'user-1', savedAt: 1, unsynced: true, baseRevision: 'launch-revision', session: edited,
    })

    await expect(createPersistedTemplateWorkout('user-1', candidate, null)).resolves.toEqual(edited)
    expect(writeActiveSessionBackup).not.toHaveBeenCalled()
  })

  it('preserves a user exercise source through template launch', async () => {
    const template = templateWithTargets()
    template.days[0].exercises[0] = {
      ...template.days[0].exercises[0],
      exerciseId: 'custom-squat',
      exerciseSource: 'user',
    }

    const { workout } = await prepareTemplateWorkout('user-1', template, 0)

    expect(getExerciseSessions).toHaveBeenCalledWith('user-1', 'custom-squat', 'user', 1)
    expect(workout.exercises[0].exerciseSource).toBe('user')
  })

  it('prepares the recommended set count and weight', async () => {
    vi.mocked(getExerciseSessions).mockResolvedValue([{
      id: 'session-1',
      workoutId: 'workout-1',
      startedAt: 10,
      label: 'Lower',
      totalSets: 3,
      totalReps: 15,
      totalVolume: 1_500,
      bestSetWeight: 100,
      bestSetReps: 5,
      sets: [{ weight: 100, reps: 5 }],
    }])
    const overrides = { items: [{ dayExerciseIndex: 0, sets: 2, weight: 102.5, reps: 5 }] }

    const { workout } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0, overrides)

    expect(workout.exercises[0].sets).toEqual([
      { weight: '102.5', reps: '5', done: false },
      { weight: '102.5', reps: '5', done: false },
    ])
  })

  it('rejects without returning a workout when persistence fails', async () => {
    const { workout: candidate } = await prepareTemplateWorkout('user-1', templateWithTargets(), 0)
    vi.mocked(runTransaction).mockRejectedValueOnce(new Error('write failed'))

    await expect(
      createPersistedTemplateWorkout('user-1', candidate, null),
    ).rejects.toThrow('write failed')
    expect(writeActiveSessionBackup).not.toHaveBeenCalled()
  })
})
