import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  getFirstWorkoutAt,
  getRecentWorkoutPage,
  retryPendingMaterializations,
  getProgressSessions,
  getLatestProgressRecord,
} = vi.hoisted(() => ({
  getFirstWorkoutAt: vi.fn(),
  getRecentWorkoutPage: vi.fn(),
  retryPendingMaterializations: vi.fn(),
  getProgressSessions: vi.fn(),
  getLatestProgressRecord: vi.fn(),
}))

vi.mock('../workoutService', () => ({
  getFirstWorkoutAt,
  getRecentWorkoutPage,
  retryPendingMaterializations,
}))

vi.mock('../progressService', () => ({
  getProgressSessions,
  getLatestProgressRecord,
}))

const NOW = new Date('2026-07-10T12:00:00Z').getTime()
const sessions = { sessions: [], omittedAt: null }
const records = { records: [], truncated: false }

async function loadProgressData(uid = 'user-1', rangeDays = 90, now = NOW) {
  const service = await import('../progressLoadService')
  return service.loadProgressData(uid, rangeDays, new AbortController().signal, now)
}

beforeEach(() => {
  vi.resetAllMocks()
  getRecentWorkoutPage.mockResolvedValue({ workouts: [], confirmed: true, firstWorkoutAt: null })
  retryPendingMaterializations.mockResolvedValue({ attempted: 0, failed: 0 })
  getProgressSessions.mockResolvedValue(sessions)
  getLatestProgressRecord.mockResolvedValue(records)
  getFirstWorkoutAt.mockResolvedValue(NOW - 400 * 86_400_000)
})

describe('loadProgressData', () => {
  it.each([30, 90, 365])('loads both the current and previous %s-day periods', async (rangeDays) => {
    const result = await loadProgressData('user-1', rangeDays)

    expect(getRecentWorkoutPage).toHaveBeenCalledWith('user-1', 50)
    expect(getProgressSessions).toHaveBeenCalledWith('user-1', NOW - 2 * rangeDays * 86_400_000, expect.any(AbortSignal))
    expect(result).toMatchObject({
      sessions: { status: 'success', value: sessions },
      records: { status: 'success', value: records },
      firstWorkoutAt: null,
      recentWorkouts: [],
      freshness: 'fresh',
      fetchedAt: NOW,
    })
  })

  it('does not retry or load the projections after leaving during the recent read', async () => {
    const controller = new AbortController()
    getRecentWorkoutPage.mockImplementationOnce(async () => {
      controller.abort()
      return { workouts: [{ id: 'pending', materialized: false }], confirmed: true }
    })
    const service = await import('../progressLoadService')

    await expect(service.loadProgressData('user-1', 90, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })

    expect(retryPendingMaterializations).not.toHaveBeenCalled()
    expect(getProgressSessions).not.toHaveBeenCalled()
    expect(getLatestProgressRecord).not.toHaveBeenCalled()
    expect(getFirstWorkoutAt).not.toHaveBeenCalled()
  })

  it('uses the whole recent page without a second first-workout read on small accounts', async () => {
    const workouts = [
      { id: 'later', finishedAt: NOW - 10_000, materialized: true },
      { id: 'first', finishedAt: NOW - 50_000, materialized: true },
    ]
    getRecentWorkoutPage.mockResolvedValueOnce({ workouts, confirmed: true, firstWorkoutAt: workouts[1].finishedAt })
    getFirstWorkoutAt.mockRejectedValue(new Error('offline'))

    const result = await loadProgressData()

    expect(result).toMatchObject({ firstWorkoutAt: workouts[1].finishedAt, recentWorkouts: workouts, freshness: 'fresh' })
    expect(getFirstWorkoutAt).not.toHaveBeenCalled()
  })

  it('does not confirm a cached page or retry its stale writes with fresh projections', async () => {
    const workouts = [{ id: 'pending', finishedAt: NOW - 10_000, materialized: false }]
    getRecentWorkoutPage.mockResolvedValueOnce({ workouts, confirmed: false })
    const result = await loadProgressData()

    expect(result).toMatchObject({ firstWorkoutAt: NOW - 400 * 86_400_000, recentWorkouts: workouts, freshness: 'uncertain' })
    expect(retryPendingMaterializations).not.toHaveBeenCalled()
  })

  it('treats an unreadable first workout as unknown and keeps the periods', async () => {
    const workouts = Array.from({ length: 50 }, (_, i) => ({ id: String(i), finishedAt: NOW - i * 86_400_000, materialized: true }))
    getRecentWorkoutPage.mockResolvedValueOnce({ workouts, confirmed: true })
    getFirstWorkoutAt.mockRejectedValue(new Error('offline'))

    const result = await loadProgressData()

    expect(result).toMatchObject({ sessions: { status: 'success' }, firstWorkoutAt: null, freshness: 'missing-start' })
    expect(getFirstWorkoutAt).toHaveBeenCalledTimes(1)
  })

  it('reports freshness warning when recent-workout lookup fails and still loads projections', async () => {
    getRecentWorkoutPage.mockRejectedValue(new Error('recent workouts unavailable'))

    const result = await loadProgressData()

    expect(result).toMatchObject({
      freshness: 'uncertain',
      recentWorkouts: null,
      sessions: { status: 'success', value: sessions },
      records: { status: 'success', value: records },
    })
    expect(retryPendingMaterializations).not.toHaveBeenCalled()
  })

  it('reports freshness warning when any pending materialization retry fails', async () => {
    retryPendingMaterializations.mockResolvedValue({ attempted: 2, failed: 1 })

    const result = await loadProgressData()

    expect(result.freshness).toBe('uncertain')
  })

  it('returns sessions when records fail', async () => {
    const error = new Error('records unavailable')
    getLatestProgressRecord.mockRejectedValue(error)

    const result = await loadProgressData()

    expect(result.sessions).toEqual({ status: 'success', value: sessions })
    expect(result.records).toEqual({ status: 'error', error })
  })

  it('returns records when sessions fail', async () => {
    const error = new Error('sessions unavailable')
    getProgressSessions.mockRejectedValue(error)

    const result = await loadProgressData()

    expect(result.sessions).toEqual({ status: 'error', error })
    expect(result.records).toEqual({ status: 'success', value: records })
  })

  it('returns independent errors when both projections fail', async () => {
    const sessionsError = new Error('sessions unavailable')
    const recordsError = new Error('records unavailable')
    getProgressSessions.mockRejectedValue(sessionsError)
    getLatestProgressRecord.mockRejectedValue(recordsError)

    const result = await loadProgressData()

    expect(result.sessions).toEqual({ status: 'error', error: sessionsError })
    expect(result.records).toEqual({ status: 'error', error: recordsError })
  })
})
