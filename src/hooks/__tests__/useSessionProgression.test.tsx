import { useEffect } from 'react'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSessionProgressionCache, useSessionProgression } from '../useSessionProgression'
import { readProgressionSessions } from '../../lib/overloadService'
import { useAuthStore } from '../../store/authStore'
import { useDashboardStore } from '../../store/dashboardStore'
import type { ProgressionSession } from '../../shared/progression'
import type { WorkoutExercise } from '../../store/workoutStore'

vi.mock('../../lib/overloadService', () => ({
  readProgressionSessions: vi.fn(),
}))

const bench: WorkoutExercise = {
  clientId: 'ex-1',
  exerciseId: 'bench-press',
  exerciseSource: 'global',
  name: 'Bench Press',
  sets: [{ clientId: 's-1', weight: '80', reps: '8', done: false }],
}

describe('useSessionProgression', () => {
  beforeEach(() => {
    clearSessionProgressionCache()
    useDashboardStore.getState().clearSnapshot()
    vi.mocked(readProgressionSessions).mockReset()
    useAuthStore.setState({ user: { uid: 'user-1' } } as never)
  })

  it('seeds Resume with loaded history while still refreshing on remount and dropping stale history after edits or failures', async () => {
    const initial = [{ finishedAt: 1000, sets: [{ weight: 80, reps: 8 }] }]
    const refreshed = [{ finishedAt: 2000, sets: [{ weight: 85, reps: 8 }] }]
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(readProgressionSessions)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(refreshed)
      .mockRejectedValueOnce(new Error('offline'))

    const first = renderHook(() => useSessionProgression('user-1', 'session-1', bench))
    act(() => first.result.current.loadProgression(bench))
    await act(async () => { await Promise.resolve() })
    expect(first.result.current.panelHistory).toEqual(initial)
    first.unmount()

    const second = renderHook(() => useSessionProgression('user-1', 'session-1', bench))
    expect(second.result.current.panelHistory).toEqual(initial)
    act(() => second.result.current.loadProgression(bench))
    await act(async () => { await Promise.resolve() })
    expect(second.result.current.panelHistory).toEqual(refreshed)
    second.unmount()

    const third = renderHook(() => useSessionProgression('user-1', 'session-1', bench))
    expect(third.result.current.panelHistory).toEqual(refreshed)
    act(() => third.result.current.loadProgression(bench))
    await act(async () => { await Promise.resolve() })
    expect(third.result.current.panelHistory).toBeUndefined()
    third.unmount()

    useDashboardStore.getState().patchWorkout('user-1', 'w-1', null)
    const afterEdit = renderHook(() => useSessionProgression('user-1', 'session-1', bench))
    expect(afterEdit.result.current.panelHistory).toBeUndefined()
    afterEdit.unmount()
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores a late %s from an unmounted mount after Resume already refreshed newer data',
    async (outcome) => {
      let resolveOld!: (rows: ProgressionSession[]) => void
      let rejectOld!: (error: Error) => void
      const older: ProgressionSession[] = [{ finishedAt: 1000, sets: [{ weight: 80, reps: 7 }] }]
      const newer: ProgressionSession[] = [{ finishedAt: 2000, sets: [{ weight: 115, reps: 7 }] }]
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      vi.mocked(readProgressionSessions)
        .mockImplementationOnce(() => new Promise((resolve, reject) => {
          resolveOld = resolve
          rejectOld = reject
        }))
        .mockResolvedValueOnce(newer)
        .mockReturnValueOnce(new Promise(() => undefined))

      const first = renderHook(() => useSessionProgression('user-1', 'session-1', bench))
      act(() => first.result.current.loadProgression(bench))
      first.unmount()

      const second = renderHook(() => useSessionProgression('user-1', 'session-1', bench))
      act(() => second.result.current.loadProgression(bench))
      await act(async () => { await Promise.resolve() })
      expect(second.result.current.panelHistory?.[0]?.sets[0]?.weight).toBe(115)

      await act(async () => {
        if (outcome === 'resolve') resolveOld(older)
        else rejectOld(new Error('offline on previous screen'))
      })
      expect(second.result.current.panelHistory?.[0]?.sets[0]?.weight).toBe(115)
      second.unmount()

      const third = renderHook(() => useSessionProgression('user-1', 'session-1', bench))
      expect(third.result.current.panelHistory?.[0]?.sets[0]?.weight).toBe(115)
      third.unmount()
    },
  )

  it('allows effect-driven loadProgression to run cleanly on pass-2 under React StrictMode while ignoring pass-1', async () => {
    let resolvePass1!: (rows: ProgressionSession[]) => void
    const older: ProgressionSession[] = [{ finishedAt: 1000, sets: [{ weight: 80, reps: 7 }] }]
    const newer: ProgressionSession[] = [{ finishedAt: 2000, sets: [{ weight: 115, reps: 7 }] }]
    vi.mocked(readProgressionSessions)
      .mockImplementationOnce(() => new Promise((resolve) => { resolvePass1 = resolve }))
      .mockResolvedValueOnce(newer)

    const view = renderHook(() => {
      const result = useSessionProgression('user-1', 'session-1', bench)
      const { loadProgression } = result
      useEffect(() => { loadProgression(bench) }, [loadProgression])
      return result
    }, { reactStrictMode: true })

    expect(readProgressionSessions).toHaveBeenCalledTimes(2)
    await act(async () => { await Promise.resolve() })
    expect(view.result.current.panelHistory?.[0]?.sets[0]?.weight).toBe(115)

    await act(async () => { resolvePass1(older) })
    expect(view.result.current.panelHistory?.[0]?.sets[0]?.weight).toBe(115)
    view.unmount()

    const resumed = renderHook(() => useSessionProgression('user-1', 'session-1', bench))
    expect(resumed.result.current.panelHistory?.[0]?.sets[0]?.weight).toBe(115)
    resumed.unmount()
  })
})
