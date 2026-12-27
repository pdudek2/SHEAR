import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  getFirstWorkoutAt,
  getRecentWorkouts,
  retryPendingMaterializations,
  getProgressSessions,
  getLatestProgressRecord,
} = vi.hoisted(() => ({
  getFirstWorkoutAt: vi.fn(),
  getRecentWorkouts: vi.fn(),
  retryPendingMaterializations: vi.fn(),
  getProgressSessions: vi.fn(),
  getLatestProgressRecord: vi.fn(),
}))

vi.mock('../workoutService', () => ({
  getFirstWorkoutAt,
  getRecentWorkouts,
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
  getRecentWorkouts.mockResolvedValue([])
  retryPendingMaterializations.mockResolvedValue({ attempted: 0, failed: 0 })
  getProgressSessions.mockResolvedValue(sessions)
  getLatestProgressRecord.mockResolvedValue(records)
  getFirstWorkoutAt.mockResolvedValue(NOW - 400 * 86_400_000)
})

describe('loadProgressData', () => {
  it.each([30, 90, 365])('loads both the current and previous %s-day periods', async (rangeDays) => {
    const result = await loadProgressData('user-1', rangeDays)

    expect(getRecentWorkouts).toHaveBeenCalledWith('user-1', 50)
    expect(getProgressSessions).toHaveBeenCalledWith('user-1', NOW - 2 * rangeDays * 86_400_000, expect.any(AbortSignal))
    expect(result).toMatchObject({
      sessions: { status: 'success', value: sessions },
      records: { status: 'success', value: records },
      firstWorkoutAt: NOW - 400 * 86_400_000,
      recentWorkouts: [],
      freshness: 'fresh',
      fetchedAt: NOW,
    })
  })

  it('does not retry or load the projections after leaving during the recent read', async () => {
    const controller = new AbortController()
    getRecentWorkouts.mockImplementationOnce(async () => {
      controller.abort()
      return [{ id: 'pending', materialized: false }]
    })
    const service = await import('../progressLoadService')

    await expect(service.loadProgressData('user-1', 90, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })

    expect(retryPendingMaterializations).not.toHaveBeenCalled()
    expect(getProgressSessions).not.toHaveBeenCalled()
    expect(getLatestProgressRecord).not.toHaveBeenCalled()
    expect(getFirstWorkoutAt).not.toHaveBeenCalled()
  })

  it('treats an unreadable first workout as unknown and keeps the periods', async () => {
    getFirstWorkoutAt.mockRejectedValue(new Error('offline'))

    const result = await loadProgressData()

    expect(result).toMatchObject({ sessions: { status: 'success' }, firstWorkoutAt: null })
  })

  it('reports freshness warning when recent-workout lookup fails and still loads projections', async () => {
    getRecentWorkouts.mockRejectedValue(new Error('recent workouts unavailable'))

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
