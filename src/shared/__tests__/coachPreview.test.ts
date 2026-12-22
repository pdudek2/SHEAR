import { describe, expect, it } from 'vitest'
import { addPicks, adjustLift, fieldValue, move, shelfRows, toggleShelfPick } from '../coachPreview'
import { coachRead } from '../lastWorkoutRead'
import { MAX_SESSION_EXERCISES } from '../workoutLimits'

const row = { exerciseId: 'squat', exerciseSource: 'global' as const, name: 'Squat', sets: 3, targetReps: 6, targetWeight: 82.75 }

describe('Coach proposal', () => {
  it('preserves pick order, source and the day limit', () => {
    const custom = { id: 'squat', name: 'My squat', category: 'legs', equipment: 'barbell', muscles: [] }
    expect(shelfRows([custom], [row], '', '', '').filter(item => item.id === 'squat')).toEqual([{ ...custom, source: 'user' }])
    const [first, second] = shelfRows([custom], [row], '', '', '')
    const lastSlot = toggleShelfPick(first, MAX_SESSION_EXERCISES - 1)
    const overflow = toggleShelfPick(second, MAX_SESSION_EXERCISES - 1)
    const selected = lastSlot([])
    expect(overflow(selected)).toEqual(selected)
    expect(lastSlot(selected)).toEqual([])
    const picks = move([
      { exerciseId: 'squat', name: 'Squat', source: 'global' as const },
      { exerciseId: 'curl', name: 'Curl', source: 'global' as const },
      { exerciseId: 'squat', name: 'My squat', source: 'user' as const },
    ], 2, 1)
    expect(addPicks([row], picks).map(r => r.name)).toEqual(['Squat', 'My squat', 'Curl'])
    expect(addPicks(Array(MAX_SESSION_EXERCISES - 1).fill(row), picks).at(-1)?.exerciseSource).toBe('user')
  })
  it('keeps exact kg for unchanged rounded lbs and supports Auto', () => {
    expect(adjustLift(row, 'targetWeight', fieldValue(row, 'targetWeight', 'lbs'), 'lbs')).toBe(row)
    expect(adjustLift(row, 'targetWeight', '', 'kg')?.targetWeight).toBe(0)
    expect(adjustLift(row, 'targetWeight', '77,5', 'kg')?.targetWeight).toBe(77.5)
    expect(adjustLift(row, 'sets', '1', 'kg', -1)).toBeNull()
  })
  it('compares only earlier performances of the same exercise and source', () => {
    const workout = (weight: number, exerciseSource: 'user' | 'global' = 'global') => ({
      startedAt: 123, exercises: [{ ...row, exerciseSource, sets: [{ weight, reps: 6 }] }],
    })
    const history = [workout(85), workout(35, 'user'), workout(80), workout(90)]
    expect(coachRead(history, 0, 'kg')?.changes[0].change).toBe('5 kg more')
    expect(coachRead(history, 2, 'kg')?.changes[0].change).toBe('10 kg less')
    expect(coachRead(history, 3, 'kg')?.changes).toEqual([])
  })
})
