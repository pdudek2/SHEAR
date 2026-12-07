import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useDayHistory } from '../useDayHistory'
import { loadTemplateExerciseHistory } from '../../lib/templateLaunchService'
import type { TemplateExerciseHistoryMap, WorkoutTemplate } from '../../lib/templateService'

vi.mock('../../lib/templateLaunchService', () => ({ loadTemplateExerciseHistory: vi.fn() }))

describe('useDayHistory', () => {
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
})
