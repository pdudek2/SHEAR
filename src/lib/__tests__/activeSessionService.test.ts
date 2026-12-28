import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  deleteDoc: vi.fn(),
  doc: vi.fn(),
  getDocFromServer: vi.fn(),
  onSnapshot: vi.fn(),
  runTransaction: vi.fn(),
}))

import { doc, getDocFromServer, runTransaction } from 'firebase/firestore'
import {
  ActiveSessionConflictError,
  claimActiveSession,
  attemptedRevisionOf,
  saveActiveSession,
} from '../activeSessionService'
import { deriveLegacySessionId } from '../sessionIdentity'
import { resetUserCaches } from '../userCacheReset'
import type { ActiveWorkout } from '../../store/workoutStore'
import type { LoadedActiveSession } from '../activeSessionService'

const sessionRef = { path: 'activeSessions/user-1' }
const transactionGet = vi.fn()
const transactionSet = vi.fn()
let snapshotHandler: ((snapshot: ReturnType<typeof sessionSnapshot>) => void) | undefined

function sessionSnapshot(data?: Record<string, unknown>) {
  return {
    exists: () => data !== undefined,
    data: () => data,
  }
}

const workout: ActiveWorkout = {
  sessionId: 'session-1',
  startedAt: 123,
  templateId: 'template-1',
  label: '  Push A  ',
  exercises: [{
    clientId: 'exercise-client-id',
    exerciseId: 'bench-press',
    exerciseSource: 'global',
    name: 'Bench Press',
    sets: [{
      clientId: 'set-client-id',
      weight: '80',
      reps: '8',
      done: false,
    }],
  }],
}

beforeEach(() => {
  vi.clearAllMocks()
  transactionGet.mockReset()
  transactionSet.mockReset()
  vi.mocked(doc).mockReturnValue(sessionRef as never)
  vi.spyOn(Date, 'now').mockReturnValue(999)
  snapshotHandler = undefined
  vi.mocked(runTransaction).mockImplementation(async (_db, update) => (
    update({
      get: transactionGet,
      set: transactionSet,
    } as never)
  ))
})

describe('saveActiveSession', () => {
  it('writes and returns a fresh revision for every save', async () => {
    transactionGet
      .mockResolvedValueOnce(sessionSnapshot())
      .mockResolvedValueOnce(sessionSnapshot({
        sessionId: 'session-1',
        sessionRevision: '00000000-0000-4000-8000-000000000001',
      }))
    vi.spyOn(crypto, 'randomUUID')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000001')
      .mockReturnValueOnce('00000000-0000-4000-8000-000000000002')

    await expect(saveActiveSession('user-1', workout, null)).resolves.toEqual({
      sessionRevision: '00000000-0000-4000-8000-000000000001',
    })
    await expect(saveActiveSession(
      'user-1',
      workout,
      '00000000-0000-4000-8000-000000000001',
    )).resolves.toEqual({
      sessionRevision: '00000000-0000-4000-8000-000000000002',
    })

    expect(transactionSet.mock.calls.map(([, document]) => (
      document as { sessionRevision: string }
    ).sessionRevision)).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ])
  })

  it('accepts a stored revision from this client\'s own unanswered save', async () => {
    transactionGet.mockResolvedValue(sessionSnapshot({
      sessionId: 'session-1',
      sessionRevision: 'revision-lost-answer',
    }))

    await expect(saveActiveSession('user-1', workout, 'revision-known', ['revision-lost-answer']))
      .resolves.toEqual({ sessionRevision: expect.any(String) })
    await expect(saveActiveSession('user-1', workout, 'revision-known', ['revision-other']))
      .rejects.toBeInstanceOf(ActiveSessionConflictError)
  })

  it('remembers the revision a save tried to write when its commit got no answer, and only then', async () => {
    transactionGet.mockResolvedValue(sessionSnapshot({ sessionId: 'session-1', sessionRevision: 'revision-known' }))
    const lost = new Error('unavailable')
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
      await update({ get: transactionGet, set: transactionSet } as never)
      throw lost
    })
    vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce('00000000-0000-4000-8000-000000000009')
    await expect(saveActiveSession('user-1', workout, 'revision-known')).rejects.toBe(lost)
    expect(attemptedRevisionOf(lost)).toBe('00000000-0000-4000-8000-000000000009')

    // Offline the read fails before any write: nothing can have landed, so nothing is remembered
    const offline = new Error('unavailable')
    vi.mocked(runTransaction).mockRejectedValueOnce(offline)
    await expect(saveActiveSession('user-1', workout, 'revision-known')).rejects.toBe(offline)
    expect(attemptedRevisionOf(offline)).toBeNull()
  })

  it('treats finding its own write on the SDK\'s retry of the same save as success', async () => {
    let stored = 'revision-known'
    transactionGet.mockImplementation(async () => sessionSnapshot({ sessionId: 'session-1', sessionRevision: stored }))
    transactionSet.mockImplementation((_ref, document: { sessionRevision: string }) => { stored = document.sessionRevision })
    // The commit lands, its answer is lost, and the SDK runs the function again
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
      await update({ get: transactionGet, set: transactionSet } as never)
      return update({ get: transactionGet, set: vi.fn() } as never)
    })

    const saved = await saveActiveSession('user-1', workout, 'revision-known')
    expect(saved.sessionRevision).toBe(stored)
    expect(stored).not.toBe('revision-known')
  })

  it('rejects a stale revision without writing', async () => {
    transactionGet.mockResolvedValue(sessionSnapshot({
      sessionId: 'session-1',
      sessionRevision: 'revision-server',
    }))

    await expect(saveActiveSession('user-1', workout, 'revision-stale'))
      .rejects.toBeInstanceOf(ActiveSessionConflictError)
    expect(transactionSet).not.toHaveBeenCalled()
  })
})

describe('claimActiveSession', () => {
  it('creates the candidate only when no server session exists', async () => {
    transactionGet.mockResolvedValue(sessionSnapshot())

    const expectedDocument = expect.objectContaining({
      userId: 'user-1',
      sessionId: 'session-1',
      sessionRevision: expect.any(String),
      startedAt: 123,
      templateId: 'template-1',
      label: 'Push A',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '80', reps: '8', done: false }],
      }],
      updatedAt: 999,
    })

    await expect(claimActiveSession('user-1', workout)).resolves.toEqual({
      session: workout,
      sessionRevision: expect.any(String),
    })

    expect(transactionSet).toHaveBeenCalledOnce()
    expect(transactionSet).toHaveBeenCalledWith(sessionRef, expectedDocument)
  })

  it.each(['Pull', undefined])('preserves a concurrent session even if blank (label: %s)', async (label) => {
    transactionGet.mockResolvedValue(sessionSnapshot({
      sessionId: 'server-session',
      sessionRevision: 'revision-server',
      startedAt: 456,
      templateId: null,
      label,
      exercises: [],
    }))

    await expect(claimActiveSession('user-1', workout)).resolves.toMatchObject({
      session: {
        sessionId: 'server-session',
        startedAt: 456,
        label,
      },
      sessionRevision: 'revision-server',
    })
    expect(transactionSet).not.toHaveBeenCalled()
  })

  it('returns the committed launch on SDK retry without writing twice', async () => {
    let stored: Record<string, unknown> | undefined
    transactionGet.mockImplementation(async () => sessionSnapshot(stored))
    transactionSet.mockImplementation((_ref, document: Record<string, unknown>) => { stored = document })
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
      await update({ get: transactionGet, set: transactionSet } as never)
      return update({ get: transactionGet, set: transactionSet } as never)
    })

    const claimed = await claimActiveSession('user-1', workout)
    expect(transactionSet).toHaveBeenCalledOnce()
    expect(claimed.sessionRevision).toBe(stored?.sessionRevision)
    expect(claimed.session.sessionId).toBe(workout.sessionId)
  })

  it.each(['before replay', 'during read'])('abandons a superseded launch %s even if the session was then closed', async when => {
    let current = true
    transactionGet.mockResolvedValueOnce(sessionSnapshot()).mockImplementationOnce(async () => {
      current = false
      return sessionSnapshot()
    })
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
      await update({ get: transactionGet, set: transactionSet } as never)
      if (when === 'before replay') current = false
      return update({ get: transactionGet, set: transactionSet } as never)
    })

    await expect(claimActiveSession('user-1', workout, () => current)).rejects.toThrow()
    expect(transactionSet).toHaveBeenCalledOnce()
    expect(transactionGet).toHaveBeenCalledTimes(when === 'before replay' ? 1 : 2)
  })

  it('propagates transaction read failures without writing', async () => {
    const offlineError = new Error('client is offline')
    transactionGet.mockRejectedValue(offlineError)

    await expect(
      claimActiveSession('user-1', workout),
    ).rejects.toBe(offlineError)
    expect(transactionSet).not.toHaveBeenCalled()
  })
})

describe('loadActiveSessionFromServer', () => {
  it('bypasses the local cache and returns the authoritative session', async () => {
    const service = await import('../activeSessionService') as unknown as {
      loadActiveSessionFromServer: (uid: string) => Promise<LoadedActiveSession>
    }
    expect(service.loadActiveSessionFromServer).toBeTypeOf('function')
    vi.mocked(getDocFromServer).mockResolvedValue(sessionSnapshot({
      sessionId: 'server-session',
      sessionRevision: 'revision-server',
      startedAt: 456,
      templateId: null,
      label: 'Pull',
      exercises: [],
    }) as never)

    await expect(service.loadActiveSessionFromServer('user-1')).resolves.toMatchObject({
      session: {
        sessionId: 'server-session',
        label: 'Pull',
      },
      sessionRevision: 'revision-server',
    })
    expect(getDocFromServer).toHaveBeenCalledWith(sessionRef)
  })
})

describe('active session hydration', () => {
  it('derives a deterministic session ID for a legacy remote document', async () => {
    const { onSnapshot } = await import('firebase/firestore')
    const { subscribeToActiveSession } = await import('../activeSessionService')
    vi.mocked(onSnapshot).mockImplementation(((
      _ref: unknown,
      _options: unknown,
      onNext: (snapshot: unknown) => void,
    ) => {
      snapshotHandler = onNext as typeof snapshotHandler
      return vi.fn()
    }) as never)
    const onChange = vi.fn()

    subscribeToActiveSession('user-1', onChange)
    snapshotHandler?.({
      exists: () => true,
      data: () => ({ startedAt: 500, exercises: [] }),
      metadata: { fromCache: false, hasPendingWrites: false },
    } as never)

    expect(onChange).toHaveBeenCalledWith({
      session: {
        sessionId: deriveLegacySessionId('user-1', 500),
        startedAt: 500,
        templateId: null,
        planDayId: null,
        exercises: [],
      },
      sessionRevision: null,
      fromCache: false,
      hasPendingWrites: false,
    })
  })

  it('keeps the plan day and the time of done sets from the stored document', async () => {
    const { onSnapshot } = await import('firebase/firestore')
    const { subscribeToActiveSession } = await import('../activeSessionService')
    vi.mocked(onSnapshot).mockImplementation(((_ref: unknown, _options: unknown, onNext: (snapshot: unknown) => void) => {
      snapshotHandler = onNext as typeof snapshotHandler
      return vi.fn()
    }) as never)
    const onChange = vi.fn()

    subscribeToActiveSession('user-1', onChange)
    snapshotHandler?.({
      exists: () => true,
      data: () => ({ sessionId: 'session-1', startedAt: 500, planDayId: 'upper-a', exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: [
        { weight: '80', reps: '5', done: true, completedAt: 900 },
        { weight: '80', reps: '5', done: false, completedAt: 950 },
      ] }] }),
      metadata: { fromCache: false, hasPendingWrites: false },
    } as never)

    const session = onChange.mock.calls[0]![0].session
    expect(session.planDayId).toBe('upper-a')
    expect(session.exercises[0].sets).toEqual([
      { weight: '80', reps: '5', done: true, completedAt: 900 },
      { weight: '80', reps: '5', done: false },
    ])
  })
})

describe('snapshots that arrive after this client\'s own save', () => {
  const base = 'revision-base'
  const lostAnswer = 'revision-lost'

  // Whether the listener passes the given server snapshot on as the current server state.
  async function trusted(uid: string, data?: { sessionId: string; sessionRevision?: string }) {
    const { onSnapshot } = await import('firebase/firestore')
    const { subscribeToActiveSession } = await import('../activeSessionService')
    const onChange = vi.fn()
    subscribeToActiveSession(uid, onChange)
    const onNext = vi.mocked(onSnapshot).mock.lastCall![2] as unknown as (snapshot: unknown) => void
    onNext({
      ...sessionSnapshot(data && { startedAt: 123, exercises: [], ...data }),
      metadata: { fromCache: false, hasPendingWrites: false },
    })
    return !onChange.mock.lastCall![0].fromCache
  }
  const stored = (sessionRevision?: string, sessionId = 'session-1') => ({ sessionId, ...(sessionRevision ? { sessionRevision } : {}) })
  const save = (uid: string, sessionId: string, expected: string | null, own: string[] = []) => {
    transactionGet.mockResolvedValue(sessionSnapshot(stored(own[0] ?? expected ?? undefined, sessionId)))
    return saveActiveSession(uid, { ...workout, sessionId }, expected, own)
  }

  beforeEach(resetUserCaches)

  it('distrusts only the revisions a confirmed save replaced, in the same session of the same account', async () => {
    transactionGet.mockResolvedValue(sessionSnapshot(stored('another-device')))
    await expect(saveActiveSession('user-1', workout, base, [lostAnswer])).rejects.toBeInstanceOf(ActiveSessionConflictError)
    expect(await trusted('user-1', stored(base))).toBe(true)

    const { sessionRevision } = await save('user-1', 'session-1', base, [lostAnswer])
    expect(await trusted('user-1', stored(base))).toBe(false)
    expect(await trusted('user-1', stored(lostAnswer))).toBe(false)

    expect(await trusted('user-1', stored(sessionRevision))).toBe(true)
    expect(await trusted('user-1', stored('another-device'))).toBe(true)
    expect(await trusted('user-1', stored(base, 'session-2'))).toBe(true)
    expect(await trusted('user-2', stored(base))).toBe(true)
  })

  it('distrusts the copy without a revision once a save gave it one, but never the absence of a session', async () => {
    expect(await trusted('user-1', stored())).toBe(true)
    await save('user-1', 'session-1', null)
    expect(await trusted('user-1', stored())).toBe(false)
    expect(await trusted('user-1')).toBe(true)
  })

  it('forgets a session once another one is saved or the account signs out, also for an answer that comes later', async () => {
    let answer!: () => void
    const held = new Promise<void>((resolve) => { answer = resolve })
    vi.mocked(runTransaction).mockImplementationOnce(async (_db, update) => {
      await update({ get: transactionGet, set: transactionSet } as never)
      await held
    })
    const late = save('user-1', 'session-1', base)
    await save('user-1', 'session-2', 'revision-two')
    answer()
    await late
    expect(await trusted('user-1', stored(base))).toBe(true)
    expect(await trusted('user-1', stored(base, 'session-2'))).toBe(true)
    expect(await trusted('user-1', stored('revision-two', 'session-2'))).toBe(false)

    resetUserCaches()
    expect(await trusted('user-1', stored('revision-two', 'session-2'))).toBe(true)
  })
})
