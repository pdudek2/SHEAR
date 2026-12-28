import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPreviousSessionsCache, usePreviousSessions } from '../usePreviousSessions'
import { getExerciseSessions, type ExerciseSession } from '../../lib/exerciseDetailService'
import { useAuthStore } from '../../store/authStore'
import { useDashboardStore } from '../../store/dashboardStore'

vi.mock('../../lib/exerciseDetailService', () => ({
  getExerciseSessions: vi.fn(),
}))

const bench = { exerciseId: 'bench-press', exerciseSource: 'global' as const }
const benchSession: ExerciseSession = {
  id: 's-1',
  workoutId: 'w-1',
  startedAt: 1000,
  label: 'Push',
  totalSets: 1,
  totalReps: 8,
  totalVolume: 640,
  bestSetWeight: 80,
  bestSetReps: 8,
  sets: [{ weight: 80, reps: 8 }],
}
const updatedSession: ExerciseSession = {
  id: 's-2',
  workoutId: 'w-2',
  startedAt: 2000,
  label: 'Push',
  totalSets: 1,
  totalReps: 8,
  totalVolume: 680,
  bestSetWeight: 85,
  bestSetReps: 8,
  sets: [{ weight: 85, reps: 8 }],
}

describe('usePreviousSessions', () => {
  beforeEach(() => {
    clearPreviousSessionsCache()
    useDashboardStore.getState().clearSnapshot()
    vi.mocked(getExerciseSessions).mockReset()
    useAuthStore.setState({ user: { uid: 'user-1' } } as never)
  })

  it('seeds warm history on remount within the same session while still refreshing and surfacing refresh errors', async () => {
    let resolveSecond!: (rows: ExerciseSession[]) => void
    vi.mocked(getExerciseSessions)
      .mockResolvedValueOnce([benchSession])
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([updatedSession])

    const first = renderHook(() => usePreviousSessions('user-1', [bench], 'session-1'))
    await act(async () => { await Promise.resolve() })
    expect(first.result.current.sessions).toEqual([benchSession])
    first.unmount()

    const second = renderHook(() => usePreviousSessions('user-1', [bench], 'session-1'))
    expect(second.result.current.sessions).toEqual([benchSession])
    expect(getExerciseSessions).toHaveBeenCalledTimes(2)
    await act(async () => { resolveSecond([updatedSession]) })
    expect(second.result.current.sessions).toEqual([updatedSession])
    second.unmount()

    const third = renderHook(() => usePreviousSessions('user-1', [bench], 'session-1'))
    await act(async () => { await Promise.resolve() })
    expect(third.result.current.sessions).toEqual([undefined])
    expect(third.result.current.retry).not.toBeNull()
    act(() => third.result.current.retry?.())
    await act(async () => { await Promise.resolve() })
    expect(third.result.current.sessions).toEqual([updatedSession])
    third.unmount()

    useDashboardStore.getState().patchWorkout('user-1', 'w-2', null)
    vi.mocked(getExerciseSessions).mockReturnValueOnce(new Promise(() => undefined))
    const afterEdit = renderHook(() => usePreviousSessions('user-1', [bench], 'session-1'))
    expect(afterEdit.result.current.sessions).toBeNull()
    afterEdit.unmount()
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores a late %s from an unmounted mount after Resume already refreshed newer data',
    async (outcome) => {
      let resolveOld!: (rows: ExerciseSession[]) => void
      let rejectOld!: (error: Error) => void
      const newer: ExerciseSession = { ...updatedSession, bestSetWeight: 115, sets: [{ weight: 115, reps: 7 }] }
      vi.mocked(getExerciseSessions)
        .mockImplementationOnce(() => new Promise((resolve, reject) => {
          resolveOld = resolve
          rejectOld = reject
        }))
        .mockResolvedValueOnce([newer])
        .mockReturnValueOnce(new Promise(() => undefined))

      const first = renderHook(() => usePreviousSessions('user-1', [bench], 'session-1'))
      first.unmount()

      const second = renderHook(() => usePreviousSessions('user-1', [bench], 'session-1'))
      await act(async () => { await Promise.resolve() })
      expect(second.result.current.sessions?.[0]?.bestSetWeight).toBe(115)

      await act(async () => {
        if (outcome === 'resolve') resolveOld([benchSession])
        else rejectOld(new Error('offline on previous screen'))
      })
      expect(second.result.current.sessions?.[0]?.bestSetWeight).toBe(115)
      second.unmount()

      const third = renderHook(() => usePreviousSessions('user-1', [bench], 'session-1'))
      expect(third.result.current.sessions?.[0]?.bestSetWeight).toBe(115)
      third.unmount()
    },
  )

  it('ignores the discarded pass-1 read under React StrictMode and commits pass-2 cleanly', async () => {
    let resolvePass1!: (rows: ExerciseSession[]) => void
    const newer: ExerciseSession = { ...updatedSession, bestSetWeight: 115, sets: [{ weight: 115, reps: 7 }] }
    vi.mocked(getExerciseSessions)
      .mockImplementationOnce(() => new Promise((resolve) => { resolvePass1 = resolve }))
      .mockResolvedValueOnce([newer])
      .mockReturnValueOnce(new Promise(() => undefined))

    const view = renderHook(() => usePreviousSessions('user-1', [bench], 'session-1'), { reactStrictMode: true })
    expect(getExerciseSessions).toHaveBeenCalledTimes(2)
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })
    expect(view.result.current.sessions?.[0]?.bestSetWeight).toBe(115)

    await act(async () => { resolvePass1([benchSession]) })
    expect(view.result.current.sessions?.[0]?.bestSetWeight).toBe(115)
    view.unmount()

    const resumed = renderHook(() => usePreviousSessions('user-1', [bench], 'session-1'))
    expect(resumed.result.current.sessions?.[0]?.bestSetWeight).toBe(115)
    resumed.unmount()
  })
})
