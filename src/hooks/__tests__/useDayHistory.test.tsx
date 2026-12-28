import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDayHistory } from '../useDayHistory'
import { loadTemplateExerciseHistory } from '../../lib/templateLaunchService'
import type { TemplateExerciseHistoryMap, WorkoutTemplate } from '../../lib/templateService'
import { useAuthStore } from '../../store/authStore'
import { useDashboardStore } from '../../store/dashboardStore'

vi.mock('../../lib/templateLaunchService', () => ({ loadTemplateExerciseHistory: vi.fn() }))

describe('useDayHistory', () => {
  beforeEach(() => {
    vi.mocked(loadTemplateExerciseHistory).mockReset()
    useAuthStore.setState({ user: { uid: 'user-1' } } as never)
    useDashboardStore.getState().clearSnapshot()
  })

  it('never shows one day\'s weights on another: null from the switch until that day\'s read lands, a late read ignored', async () => {
    const template = { id: 'plan', days: [{ name: 'Push', exercises: [] }, { name: 'Pull', exercises: [] }] } as unknown as WorkoutTemplate
    const reads: ((history: TemplateExerciseHistoryMap) => void)[] = []
    vi.mocked(loadTemplateExerciseHistory).mockImplementation(() => new Promise((resolve) => { reads.push(resolve) }))
    const push: TemplateExerciseHistoryMap = new Map([['global:bench-press', { bestSetWeight: 85, bestSetReps: 6 }]])
    const pull: TemplateExerciseHistoryMap = new Map([['global:deadlift', { bestSetWeight: 150, bestSetReps: 5 }]])

    const hook = renderHook(({ dayIndex, plan }) => useDayHistory('user-1', plan, dayIndex), { initialProps: { dayIndex: 0, plan: template } })
    expect(hook.result.current).toBeNull()
    // The plans read again while the first read is in flight do not start a second one.
    hook.rerender({ dayIndex: 0, plan: { ...template } })
    expect(loadTemplateExerciseHistory).toHaveBeenCalledTimes(1)
    hook.rerender({ dayIndex: 1, plan: template })
    await act(async () => { reads[0]!(push) })
    expect(hook.result.current).toBeNull()
    await act(async () => { reads[1]!(pull) })
    expect(hook.result.current).toBe(pull)

    // The same day read again from the server is a new object: its weights stay and nothing is read twice.
    hook.rerender({ dayIndex: 1, plan: { ...template } })
    expect(hook.result.current).toBe(pull)
    expect(loadTemplateExerciseHistory).toHaveBeenCalledTimes(2)

    hook.rerender({ dayIndex: 0, plan: template })
    expect(hook.result.current).toBeNull()
    expect(loadTemplateExerciseHistory).toHaveBeenLastCalledWith('user-1', template, 0)
  })

  it('keeps the day\'s weights warm across remounts, refreshes in background, isolates accounts, and clears on workout patch', async () => {
    const template = {
      id: 'plan',
      days: [{ name: 'Push', exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global' }] }],
    } as unknown as WorkoutTemplate
    const initial: TemplateExerciseHistoryMap = new Map([['global:bench-press', { bestSetWeight: 85, bestSetReps: 6 }]])
    const refreshed: TemplateExerciseHistoryMap = new Map([['global:bench-press', { bestSetWeight: 90, bestSetReps: 6 }]])
    const reads: ((history: TemplateExerciseHistoryMap) => void)[] = []
    vi.mocked(loadTemplateExerciseHistory).mockImplementation(() => new Promise((resolve) => { reads.push(resolve) }))

    const first = renderHook(() => useDayHistory('user-1', template, 0))
    await act(async () => { reads[0]!(initial) })
    expect(first.result.current).toBe(initial)
    first.unmount()

    const second = renderHook(() => useDayHistory('user-1', template, 0))
    expect(second.result.current).toBe(initial)
    expect(loadTemplateExerciseHistory).toHaveBeenCalledTimes(2)
    await act(async () => { reads[1]!(refreshed) })
    expect(second.result.current).toBe(refreshed)
    second.unmount()

    useAuthStore.setState({ user: { uid: 'user-2' } } as never)
    const other = renderHook(() => useDayHistory('user-2', template, 0))
    expect(other.result.current).toBeNull()
    other.unmount()

    useAuthStore.setState({ user: { uid: 'user-1' } } as never)
    useDashboardStore.getState().patchWorkout('user-1', 'w1', null)
    const afterPatch = renderHook(() => useDayHistory('user-1', template, 0))
    expect(afterPatch.result.current).toBeNull()
  })

  it('drops stale cached weights when a background refresh fails and ignores reads invalidated in flight', async () => {
    const template = {
      id: 'plan',
      days: [{ name: 'Push', exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global' }] }],
    } as unknown as WorkoutTemplate
    const initial: TemplateExerciseHistoryMap = new Map([['global:bench-press', { bestSetWeight: 85, bestSetReps: 6 }]])
    const staleInFlight: TemplateExerciseHistoryMap = new Map([['global:bench-press', { bestSetWeight: 80, bestSetReps: 6 }]])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    let rejectRefresh!: (err: Error) => void
    vi.mocked(loadTemplateExerciseHistory)
      .mockResolvedValueOnce(initial)
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectRefresh = reject }))

    const first = renderHook(() => useDayHistory('user-1', template, 0))
    await act(async () => { await Promise.resolve() })
    expect(first.result.current).toBe(initial)
    first.unmount()

    const second = renderHook(() => useDayHistory('user-1', template, 0))
    expect(second.result.current).toBe(initial)
    await act(async () => {
      rejectRefresh(new Error('offline'))
      await Promise.resolve()
    })
    expect(second.result.current).toBeNull()
    expect(useDashboardStore.getState().dayHistory).toBeNull()
    second.unmount()

    let resolveInFlight!: (history: TemplateExerciseHistoryMap) => void
    let resolveNext!: (history: TemplateExerciseHistoryMap) => void
    vi.mocked(loadTemplateExerciseHistory)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveInFlight = resolve }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveNext = resolve }))
    const third = renderHook(() => useDayHistory('user-1', template, 0))
    act(() => { useDashboardStore.getState().invalidateWorkoutResults('user-1') })
    await act(async () => { resolveInFlight(staleInFlight) })
    expect(useDashboardStore.getState().dayHistory).toBeNull()
    expect(third.result.current).toBeNull()
    await act(async () => { resolveNext(initial) })
    expect(third.result.current).toBe(initial)
    third.unmount()
  })
})
