import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'

const { auth } = vi.hoisted(() => ({
  auth: {
    currentUser: null as { uid: string; getIdToken: () => Promise<string> } | null,
  },
}))

// Mock Firebase before any service imports — prevents initializeApp() from running
vi.mock('../firebase', () => ({ db: {}, auth }))
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(), getDoc: vi.fn(), getDocFromServer: vi.fn(), getDocs: vi.fn(), getDocsFromServer: vi.fn(), collection: vi.fn(), query: vi.fn(),
  where: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), startAfter: vi.fn(),
}))

import { getExistingWorkoutDays } from '../historyImportDays'
import {
  calcStreak,
  deleteWorkout,
  getWorkout,
  getWorkoutHistory,
  getFirstWorkoutAt,
  getRecentWorkoutPage,
  getHistoryForCsv,
  retryPendingMaterializations,
  retryWorkoutMaterialization,
  updateWorkout,
} from '../workoutService'
import { clearWorkoutDeleteRecovery, readWorkoutDeleteRecovery, writeWorkoutDeleteRecovery } from '../workoutDeleteRecovery'
import type { WorkoutSummary } from '../workoutService'

/** Returns a WorkoutSummary with startedAt set to N days ago (relative to now) */
function workoutDaysAgo(daysAgo: number): WorkoutSummary {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  d.setHours(12, 0, 0, 0) // noon, deterministic
  return { id: `w-${daysAgo}`, startedAt: d.getTime() } as WorkoutSummary
}

describe('workout reads', () => {
  afterEach(() => { auth.currentUser = null })

  it('only shows an offline workout to its owner, even after an account switch', async () => {
    const { getDoc } = await import('firebase/firestore')
    const data = { userId: 'owner', label: 'Upper', exercises: [] }
    vi.mocked(getDoc).mockResolvedValue({
      exists: () => true, id: 'w', data: () => data, metadata: { fromCache: true },
    } as never)
    auth.currentUser = { uid: 'owner', getIdToken: async () => 'token' }
    await expect(getWorkout('w')).resolves.toMatchObject({ label: 'Upper', fromCache: true })
    const { getDocFromServer } = await import('firebase/firestore')
    vi.mocked(getDocFromServer).mockRejectedValueOnce(new Error('offline'))
    await expect(getWorkout('w', true)).rejects.toThrow('offline')
    auth.currentUser = { uid: 'other', getIdToken: async () => 'other' }
    await expect(getWorkout('w')).rejects.toThrow()
  })

  it('distinguishes partial history from a confirmed end, even when only a later page is cached', async () => {
    const { getDocs } = await import('firebase/firestore')
    auth.currentUser = { uid: 'owner', getIdToken: async () => 'token' }
    const page = (ids: string[], fromCache: boolean) => ({
      docs: ids.map(id => ({ id, data: () => ({ userId: 'owner', exercises: [] }) })),
      empty: !ids.length, metadata: { fromCache },
    }) as never
    const read = vi.mocked(getDocs)
    read.mockResolvedValueOnce(page([], true))
    await expect(getWorkoutHistory('owner')).rejects.toThrow()
    read.mockResolvedValueOnce(page(['one'], true))
    expect(await getWorkoutHistory('owner')).toMatchObject({ workouts: [{ id: 'one' }], fromCache: true })
    read.mockResolvedValueOnce(page(['one', 'two'], false)).mockResolvedValueOnce(page([], true))
    expect(await getWorkoutHistory('owner', 2, 4)).toMatchObject({ workouts: [{ id: 'one' }, { id: 'two' }], fromCache: true })
    read.mockResolvedValueOnce(page(['one', 'two'], false)).mockResolvedValueOnce(page(['three', 'four'], false))
    expect(await getWorkoutHistory('owner', 2, 4)).toMatchObject({ fromCache: false, truncated: false })
    read.mockResolvedValueOnce(page(['one', 'two'], false)).mockResolvedValueOnce(page(['three', 'four', 'five'], false))
    const result = await getWorkoutHistory('owner', 2, 4)
    expect(result.truncated).toBe(true)
    expect(result.workouts.map(row => row.id)).toEqual(['one', 'two', 'three', 'four'])
  })

  it('does not prepare a CSV from a partial cache or a read completed after changing account', async () => {
    const { getDocs } = await import('firebase/firestore')
    auth.currentUser = { uid: 'owner', getIdToken: async () => 'token' }
    const row = { id: 'one', data: () => ({ userId: 'owner', exercises: [] }) }
    vi.mocked(getDocs).mockResolvedValueOnce({ docs: [row], metadata: { fromCache: true } } as never)
    await expect(getHistoryForCsv('owner')).rejects.toThrow()
    vi.mocked(getDocs).mockImplementationOnce(async () => {
      auth.currentUser = { uid: 'other', getIdToken: async () => 'token' }
      return { docs: [row], metadata: { fromCache: false } } as never
    })
    await expect(getHistoryForCsv('owner')).rejects.toThrow()
  })

  it('checks only the requested local dates through duplicate rows, missing days and a change of account', async () => {
    const { getDocsFromServer } = await import('firebase/firestore')
    auth.currentUser = { uid: 'owner', getIdToken: async () => 'token' }
    const rows = ['2025-03-30', '2025-10-25', '2025-10-26', '2025-10-26'].map(date => ({ date, time: '12:00' }))
    const page = (...timestamps: string[]) => ({
      docs: timestamps.map(timestamp => ({ get: () => new Date(timestamp).getTime() })),
    }) as never
    const read = vi.mocked(getDocsFromServer)
    read.mockResolvedValueOnce(page('2025-10-26T23:59', '2025-10-26T03:00', '2025-10-26T03:00'))
      .mockResolvedValueOnce(page('2025-10-24T12:00', '2025-03-30T00:00'))
    expect(await getExistingWorkoutDays('owner', rows)).toEqual(new Set(['2025-03-30', '2025-10-26']))
    read.mockResolvedValueOnce(page('2025-10-26T23:59', '2025-10-26T03:00', '2025-10-26T01:00'))
      .mockRejectedValueOnce(new Error('offline'))
    await expect(getExistingWorkoutDays('owner', rows)).rejects.toThrow()
    read.mockImplementationOnce(async () => {
      auth.currentUser = null
      return page('2025-03-30T12:00')
    })
    await expect(getExistingWorkoutDays('owner', rows)).rejects.toThrow()
  })

  it('can confirm the first finish only from a complete recent page from the server', async () => {
    const { getDocs } = await import('firebase/firestore')
    const row = (id: string, finishedAt: number) => {
      const data = { startedAt: finishedAt - 10, finishedAt }
      return { id, data: () => data, get: (field: keyof typeof data) => data[field] }
    }
    const docs = [row('late', 310), row('early', 110)]
    const page = (fromCache = false, hasPendingWrites = false) => ({ docs, metadata: { fromCache, hasPendingWrites } }) as never
    const read = vi.mocked(getDocs)
    read.mockResolvedValueOnce(page()).mockResolvedValueOnce(page())
    expect(await getRecentWorkoutPage('owner', 3)).toMatchObject({ confirmed: true, firstWorkoutAt: 110 })
    expect((await getRecentWorkoutPage('owner', 2)).firstWorkoutAt).toBeUndefined()
    for (const local of [page(true), page(false, true)]) {
      read.mockResolvedValueOnce(local)
      expect(await getRecentWorkoutPage('owner', 3)).toMatchObject({ confirmed: false, firstWorkoutAt: undefined })
    }
    read.mockResolvedValueOnce({ docs: [], empty: true, metadata: { fromCache: false } } as never)
    expect(await getRecentWorkoutPage('owner', 3)).toMatchObject({ confirmed: true, firstWorkoutAt: null })
  })

  it('never counts an unconfirmed or invalid first date as complete history', async () => {
    const { getDocs } = await import('firebase/firestore')
    const page = (finishedAt: number, hasPendingWrites: boolean) => ({
      docs: [{ id: 'first', get: (field: string) => field === 'startedAt' ? 100 : finishedAt }],
      metadata: { fromCache: false, hasPendingWrites },
    }) as never
    const read = vi.mocked(getDocs)
    read.mockResolvedValueOnce(page(99, false))
    await expect(getFirstWorkoutAt('owner', 'finishedAt')).resolves.toBeNull()
    read.mockResolvedValueOnce(page(110, true))
    await expect(getFirstWorkoutAt('owner', 'finishedAt')).rejects.toThrow()
    read.mockResolvedValueOnce(page(110, false))
    await expect(getFirstWorkoutAt('owner', 'finishedAt')).resolves.toBe(110)
  })

  it('only reports an absent workout after confirmation from the server', async () => {
    const { getDoc } = await import('firebase/firestore')
    auth.currentUser = { uid: 'owner', getIdToken: async () => 'token' }
    vi.mocked(getDoc).mockResolvedValueOnce({ exists: () => false, metadata: { fromCache: true } } as never)
      .mockResolvedValueOnce({ exists: () => false, metadata: { fromCache: false } } as never)
    await expect(getWorkout('w')).rejects.toThrow()
    await expect(getWorkout('w')).resolves.toBeNull()
  })
})

describe('calcStreak', () => {
  it('returns 0 for empty workout list', () => {
    expect(calcStreak([])).toBe(0)
  })

  it('returns 1 when only today has a workout', () => {
    expect(calcStreak([workoutDaysAgo(0)])).toBe(1)
  })

  it('returns 1 when only yesterday has a workout (no training today yet)', () => {
    // Key fix from BUG: streak should NOT reset to 0 in the morning before training
    expect(calcStreak([workoutDaysAgo(1)])).toBe(1)
  })

  it('counts consecutive days ending yesterday', () => {
    const workouts = [
      workoutDaysAgo(1),
      workoutDaysAgo(2),
      workoutDaysAgo(3),
    ]
    expect(calcStreak(workouts)).toBe(3)
  })

  it('counts consecutive days including today', () => {
    const workouts = [
      workoutDaysAgo(0),
      workoutDaysAgo(1),
      workoutDaysAgo(2),
    ]
    expect(calcStreak(workouts)).toBe(3)
  })

  it('stops at a gap', () => {
    const workouts = [
      workoutDaysAgo(0),
      workoutDaysAgo(1),
      // gap on day 2
      workoutDaysAgo(3),
      workoutDaysAgo(4),
    ]
    // Streak is 2 (today + yesterday), then breaks at day 2 gap
    expect(calcStreak(workouts)).toBe(2)
  })

  it('returns 0 when last workout was 2+ days ago', () => {
    const workouts = [workoutDaysAgo(2), workoutDaysAgo(3)]
    expect(calcStreak(workouts)).toBe(0)
  })

  it('handles multiple workouts on the same day (deduplicates)', () => {
    // Two workouts today — should still count as 1 day streak
    const workouts = [
      workoutDaysAgo(0),
      workoutDaysAgo(0),
      workoutDaysAgo(1),
    ]
    expect(calcStreak(workouts)).toBe(2)
  })
})

describe('retryPendingMaterializations', () => {
  beforeEach(() => {
    auth.currentUser = {
      uid: 'user-1',
      getIdToken: vi.fn().mockResolvedValue('token'),
    }
  })

  afterEach(() => {
    auth.currentUser = null
    vi.unstubAllGlobals()
  })

  it('returns an empty retry summary when no workouts are pending', async () => {
    expect(await retryPendingMaterializations([])).toEqual({ attempted: 0, failed: 0 })
  })

  it('counts attempted and failed pending materializations', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ ok: true }),
      })
      .mockResolvedValueOnce({
        ok: false,
        json: vi.fn().mockResolvedValue({ error: 'Materialization failed' }),
      }))

    const pendingA = { id: 'pending-a', materialized: false } as WorkoutSummary
    const done = { id: 'done', materialized: true } as WorkoutSummary
    const pendingB = { id: 'pending-b', materialized: false } as WorkoutSummary

    expect(await retryPendingMaterializations([pendingA, done, pendingB])).toEqual({
      attempted: 2,
      failed: 1,
    })
  })
})

describe('retryWorkoutMaterialization', () => {
  beforeEach(() => {
    auth.currentUser = {
      uid: 'user-1',
      getIdToken: vi.fn().mockResolvedValue('token'),
    }
  })

  afterEach(() => {
    auth.currentUser = null
    vi.unstubAllGlobals()
  })

  it('retries only the requested workout and resolves on success', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ ok: true }),
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(retryWorkoutMaterialization('workout-42')).resolves.toBeUndefined()
    expect(fetchMock).toHaveBeenCalledWith('/api/materialize-workout', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ workoutId: 'workout-42' }),
    }))
  })

  it('propagates a failed retry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: vi.fn().mockResolvedValue({ error: 'Projection unavailable' }),
    }))

    await expect(retryWorkoutMaterialization('workout-42'))
      .rejects.toThrow('Projection unavailable')
  })
})

describe('workout mutation results', () => {
  const guard = { baseline: 'a'.repeat(64), operationId: 'delete-operation-1' }

  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    })
    auth.currentUser = {
      uid: 'user-1',
      getIdToken: vi.fn().mockResolvedValue('token'),
    }
  })

  afterEach(() => {
    auth.currentUser = null
    vi.unstubAllGlobals()
  })

  it.each([
    ['updateWorkout', updateWorkout, '/api/update-workout', { status: 'projection_pending' }],
    ['deleteWorkout', deleteWorkout, '/api/delete-workout', { status: 'cleanup_pending' }],
  ] as const)('returns the validated %s result', async (_name, operation, path, payload) => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue(payload),
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = operation === updateWorkout
      ? await updateWorkout('workout-1', { label: 'Updated', exercises: [] })
      : await deleteWorkout('workout-1', guard)

    expect(result).toEqual(payload)
    expect(fetchMock).toHaveBeenCalledWith(path, expect.objectContaining({ method: 'POST' }))
  })

  it.each([
    ['updateWorkout', () => updateWorkout('workout-1', { label: 'Updated', exercises: [] })],
  ] as const)('rejects a malformed successful %s response', async (_name, operation) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ status: 'unknown' }),
    }))

    await expect(operation()).rejects.toThrow('Invalid server response.')
  })

  it.each([
    { operation: { action: 'update', status: 'complete', revision: 2 }, expected: { status: 'materialized' } },
    { operation: { action: 'update', status: 'committed', revision: 2 }, expected: { status: 'projection_pending' } },
  ])('confirms a guarded update whose answer was lost as $expected.status', async ({ operation, expected }) => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'available', operation }) })
    vi.stubGlobal('fetch', fetchMock)
    await expect(updateWorkout('workout-1', { label: null, exercises: [] }, { operationId: 'op-1', baseline: 'b' })).resolves.toEqual(expected)
    expect(fetchMock).toHaveBeenLastCalledWith('/api/workout-mutation-state', expect.objectContaining({ body: JSON.stringify({ workoutId: 'workout-1', operationId: 'op-1' }) }))
  })

  it.each([
    ['the server has no receipt', { ok: true, json: async () => ({ status: 'available', operation: null }) }],
    ['a newer edit replaced it', { ok: true, json: async () => ({ status: 'available', operation: { action: 'update', status: 'superseded', revision: 2 } }) }],
    ['the check fails too', new TypeError('Failed to fetch')],
  ])('keeps a lost update unknown when %s', async (_name, check) => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', check instanceof Error ? fetchMock.mockRejectedValueOnce(check) : fetchMock.mockResolvedValueOnce(check))
    await expect(updateWorkout('workout-1', { label: null, exercises: [] }, { operationId: 'op-1', baseline: 'b' })).rejects.toThrow('Failed to fetch')
  })

  it('does not check the receipt after a rejected update', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: 'Workout changed.' }) })
    vi.stubGlobal('fetch', fetchMock)
    await expect(updateWorkout('workout-1', { label: null, exercises: [] }, { operationId: 'op-1', baseline: 'b' })).rejects.toThrow('Workout changed.')
    expect(fetchMock).toHaveBeenCalledOnce()
  })
  it('persists before a request that commits then loses its response, and retries after reload', async () => {
    let committed = false
    const fetchMock = vi.fn().mockImplementationOnce(async () => {
      expect(readWorkoutDeleteRecovery('user-1')).toEqual({ workoutId: 'workout-1', status: 'unknown', guard })
      committed = true
      throw new TypeError('response lost')
    }).mockImplementationOnce(async () => {
      expect(committed).toBe(true)
      return { ok: true, json: async () => ({ status: 'gone', operation: { action: 'delete', status: 'complete' } }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(deleteWorkout('workout-1', guard)).resolves.toEqual({ status: 'unknown' })
    const restored = readWorkoutDeleteRecovery('user-1')!
    await expect(deleteWorkout('another-workout')).rejects.toThrow('Retry the previous workout deletion')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await expect(deleteWorkout(restored.workoutId)).resolves.toEqual({ status: 'deleted' })
    expect(readWorkoutDeleteRecovery('user-1')).toBeNull()
  })

  it.each([
    { ok: true, json: async () => ({ status: 'invalid' }) },
    { ok: true, json: async () => { throw new Error('invalid JSON') } },
    { ok: false, status: 500, json: async () => ({ error: 'server interrupted' }) },
  ])('retains an unknown outcome for an ambiguous response', async (response) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    await expect(deleteWorkout('workout-1', guard)).resolves.toEqual({ status: 'unknown' })
    expect(readWorkoutDeleteRecovery('user-1')?.status).toBe('unknown')
  })

  it('rejects a definite rejection without claiming deletion, but keeps an earlier unknown intent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 403, json: async () => ({ error: 'forbidden' }),
    }))
    await expect(deleteWorkout('workout-1', guard)).rejects.toThrow('forbidden')
    expect(readWorkoutDeleteRecovery('user-1')).toBeNull()
    writeWorkoutDeleteRecovery('user-1', { workoutId: 'workout-1', status: 'unknown' })
    await expect(deleteWorkout('workout-1')).rejects.toThrow('forbidden')
    expect(readWorkoutDeleteRecovery('user-1')?.status).toBe('unknown')
  })

  it.each(['guarded', 'legacy'])('requires fresh confirmation after a %s recovery finds a newer workout', async kind => {
    writeWorkoutDeleteRecovery('user-1', { workoutId: 'workout-1', status: 'unknown', ...(kind === 'guarded' ? { guard } : {}) })
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ status: 'available', operation: null, baseline: 'b'.repeat(64) }),
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(deleteWorkout('workout-1')).rejects.toThrow('Review')
    expect(readWorkoutDeleteRecovery('user-1')).toBeNull()
    await expect(deleteWorkout('workout-1')).rejects.toThrow('Review')
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/workout-mutation-state'])
  })

  it('finishes a legacy cleanup only after confirming the workout is already deleted', async () => {
    writeWorkoutDeleteRecovery('user-1', { workoutId: 'workout-1', status: 'cleanup_pending' })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'gone', projection: 'deleted', operation: null }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ status: 'deleted' }) })
    vi.stubGlobal('fetch', fetchMock)
    await expect(deleteWorkout('workout-1')).resolves.toEqual({ status: 'deleted' })
    expect(readWorkoutDeleteRecovery('user-1')).toBeNull()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/workout-mutation-state', '/api/delete-workout'])
  })

  it('keeps confirmed cleanup pending when retry loses its response', async () => {
    writeWorkoutDeleteRecovery('user-1', { workoutId: 'workout-1', status: 'cleanup_pending' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(deleteWorkout('workout-1')).resolves.toEqual({ status: 'cleanup_pending' })
  })

  it('does not send a request after the account changes while obtaining a token', async () => {
    auth.currentUser!.getIdToken = async () => {
      auth.currentUser = { uid: 'user-2', getIdToken: async () => 'token-b' }
      return 'token-a'
    }
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(deleteWorkout('workout-1', guard)).rejects.toThrow('The user account has changed.')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(readWorkoutDeleteRecovery('user-1')).toBeNull()
  })

  it('clears only the captured owner and workout when the response arrives after account change', async () => {
    writeWorkoutDeleteRecovery('user-2', { workoutId: 'workout-2', status: 'unknown' })
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
      auth.currentUser = { uid: 'user-2', getIdToken: async () => 'token-b' }
      return { ok: true, json: async () => ({ status: 'deleted' }) }
    }))
    await expect(deleteWorkout('workout-1', guard)).resolves.toEqual({ status: 'deleted' })
    expect(readWorkoutDeleteRecovery('user-1')).toBeNull()
    expect(readWorkoutDeleteRecovery('user-2')?.workoutId).toBe('workout-2')
  })

  it.each(['workout-1', 'workout-2'])('keeps a newer recovery for %s when an old response arrives', async next => {
    const newer = { workoutId: next, status: 'unknown' as const, guard: { ...guard, operationId: 'delete-operation-2' } }
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
      // Another retry completed this delete and the next workout delete has started.
      clearWorkoutDeleteRecovery('user-1', 'workout-1')
      writeWorkoutDeleteRecovery('user-1', newer)
      return { ok: true, json: async () => ({ status: 'deleted' }) }
    }))
    await expect(deleteWorkout('workout-1', guard)).resolves.toEqual({ status: 'deleted' })
    expect(readWorkoutDeleteRecovery('user-1')).toEqual(newer)
  })

  it('keeps an unconfirmed deletion if a recovery check returns an incomplete response', async () => {
    const original = { workoutId: 'workout-1', status: 'unknown' as const, guard }
    writeWorkoutDeleteRecovery('user-1', original)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }))
    await expect(deleteWorkout('workout-1')).resolves.toEqual({ status: 'unknown' })
    expect(readWorkoutDeleteRecovery('user-1')).toEqual(original)
  })

  it('never sends the delete when persisting intent fails', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('storage full') } })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(deleteWorkout('workout-1', guard)).rejects.toThrow('storage full')
    expect(fetchMock).not.toHaveBeenCalled()
  })

})
