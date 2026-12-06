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

    const hook = renderHook(({ dayIndex }) => useDayHistory('user-1', template, dayIndex), { initialProps: { dayIndex: 0 } })
    expect(hook.result.current).toBeNull()
    hook.rerender({ dayIndex: 1 })
    await act(async () => { reads[0]!(push) })
    expect(hook.result.current).toBeNull()
    await act(async () => { reads[1]!(pull) })
    expect(hook.result.current).toBe(pull)
    hook.rerender({ dayIndex: 0 })
    expect(hook.result.current).toBeNull()
    expect(loadTemplateExerciseHistory).toHaveBeenLastCalledWith('user-1', template, 0)
  })
})
