import { describe, expect, it } from 'vitest'

import { latestRecord, mainExercise, recordLine, stepsNote, topSet, workoutSteps } from '../../shared/workoutMoments'

const HOUR = 3_600_000
const NOW = new Date(2026, 10, 2, 18).getTime()
const kg = (value: number) => `${value} kg`

function workout(id: string, hoursAgo: number, weight: number, reps = 5, exerciseId = 'bench-press') {
  const startedAt = NOW - hoursAgo * HOUR
  return {
    id,
    startedAt,
    finishedAt: startedAt + HOUR,
    exercises: [{ exerciseId, exerciseSource: 'global' as const, name: 'Bench Press', sets: [{ weight, reps }] }],
  }
}

function pullUp(id: string, hoursAgo: number, weight: number, exerciseSource?: 'global' | 'user') {
  const session = workout(id, hoursAgo, weight, 5, 'assisted-pull-up')
  return {
    ...session,
    exercises: [{ ...session.exercises[0], exerciseSource, name: 'Assisted Pull-up' }],
  }
}

describe('topSet', () => {
  it('prefers the heavier set, then more reps', () => {
    expect(topSet({ name: 'x', sets: [{ weight: 80, reps: 8 }, { weight: 90, reps: 2 }, { weight: 90, reps: 3 }] }))
      .toEqual({ weight: 90, reps: 3 })
  })
})

describe('latestRecord', () => {
  it('finds a heavier top set in the last day', () => {
    expect(latestRecord([workout('new', 20, 90), workout('old', 72, 85)], NOW))
      .toMatchObject({ exerciseName: 'Bench Press', weight: 90, reps: 5 })
  })

  it('ignores a first session, an equal weight and anything older than a day', () => {
    expect(latestRecord([workout('new', 20, 90)], NOW)).toBeNull()
    expect(latestRecord([workout('new', 20, 85, 8), workout('old', 72, 85)], NOW)).toBeNull()
    expect(latestRecord([workout('new', 30, 90), workout('old', 72, 85)], NOW)).toBeNull()
  })

  it('does not compare different exercises', () => {
    expect(latestRecord([workout('new', 20, 90), workout('old', 72, 85, 5, 'squat')], NOW)).toBeNull()
  })

  it('records zero assistance and shows the most reps at the lowest valid assistance', () => {
    const current = pullUp('new', 2, 0, 'global')
    current.exercises[0].sets.push({ weight: -1, reps: 9 }, { weight: 0, reps: 7 })
    const record = latestRecord([current, pullUp('old', 72, 25)], NOW)!
    expect(record).toMatchObject({ weight: 0, reps: 7 })
    expect(recordLine(record, new Date(NOW), kg)).toBe('New record today: Assisted Pull-up 0 kg assist × 7')
  })

  it('uses the least assistance across repeated rows and sets in one workout', () => {
    const current = pullUp('new', 2, 20)
    current.exercises.push(pullUp('new', 2, 15, 'global').exercises[0])
    current.exercises[1].sets.push({ weight: 30, reps: 10 })
    expect(latestRecord([current, pullUp('old', 72, 25)], NOW)).toMatchObject({ weight: 15, reps: 5 })
  })

  it('requires less assistance than every previous session, even with more reps', () => {
    const previous = pullUp('old', 72, 25, 'global')
    expect(latestRecord([pullUp('new', 2, 30), previous], NOW)).toBeNull()
    const current = pullUp('new', 2, 25)
    current.exercises[0].sets[0].reps = 8
    expect(latestRecord([current, pullUp('recent', 48, 30), previous], NOW)).toBeNull()
    expect(latestRecord([current, pullUp('recent', 48, 30), pullUp('old', 72, 0)], NOW)).toBeNull()
  })

  it('needs valid assisted sets on both sides of the comparison', () => {
    const previous = pullUp('old', 72, 25)
    const current = pullUp('new', 2, 10)
    previous.exercises[0].sets[0].reps = 0
    expect(latestRecord([current, previous], NOW)).toBeNull()
    expect(latestRecord([current, previous, pullUp('older', 96, 15)], NOW)).toMatchObject({ weight: 10 })
    current.exercises[0].sets = []
    expect(latestRecord([current, pullUp('older', 96, 15)], NOW)).toBeNull()
  })

  it('keeps a custom exercise with the same id separate and treats its weight as load', () => {
    const current = pullUp('new', 2, 30, 'user')
    const global = pullUp('old', 72, 40)
    expect(latestRecord([current, global], NOW)).toBeNull()
    const record = latestRecord([current, global, pullUp('custom', 96, 25, 'user')], NOW)!
    expect(record).toEqual({ exerciseName: 'Assisted Pull-up', weight: 30, reps: 5, finishedAt: current.finishedAt })
    expect(recordLine(record, new Date(NOW), kg)).toBe('New record today: Assisted Pull-up 30 kg × 5')
  })

  it('names the day of the record', () => {
    const record = latestRecord([workout('new', 20, 90), workout('old', 72, 85)], NOW)!
    expect(recordLine(record, new Date(NOW), kg)).toBe('New record yesterday: Bench Press 90 kg × 5')
    expect(recordLine({ ...record, finishedAt: NOW - HOUR }, new Date(NOW), kg)).toBe('New record today: Bench Press 90 kg × 5')
  })
})

describe('workoutSteps', () => {
  const session = (workoutId: string, hoursAgo: number, bestSetWeight: number) => (
    { workoutId, startedAt: NOW - hoursAgo * HOUR, bestSetWeight }
  )

  it('needs an earlier session', () => {
    expect(workoutSteps(workout('w', 1, 90), [session('w', 1, 90)])).toBeNull()
  })

  it('skips assistance and uses the next weighted exercise for the chart', () => {
    const current = pullUp('w', 1, 30)
    const history = [session('a', 48, 85)]
    expect(workoutSteps(current, history)).toBeNull()
    const bench = workout('w', 1, 90).exercises[0]
    current.exercises.push(bench)
    expect(mainExercise(current)).toBe(bench)
    expect(workoutSteps(current, history)).toMatchObject({ exerciseName: 'Bench Press', best: true, delta: 5 })
    const custom = pullUp('custom', 1, 30, 'user')
    expect(mainExercise(custom)).toBe(custom.exercises[0])
  })

  it('ends on this workout and flags a new best against every earlier session', () => {
    const steps = workoutSteps(workout('w', 1, 90), [session('w', 1, 90), session('b', 48, 80), session('a', 96, 85)])!

    expect(steps.bars.map((bar) => bar.weight)).toEqual([85, 80, 90])
    expect(steps.bars.at(-1)).toMatchObject({ current: true, height: 1 })
    expect(steps).toMatchObject({ best: true, delta: 5 })
    expect(stepsNote(steps, kg)).toBe('New best, 5 kg above your previous best')
    expect(workoutSteps(workout('w', 1, 90), [session('b', 48, 80)], { fromCache: true })).toBeNull()
  })

  it('compares with the last session when it is no best, and ignores later sessions', () => {
    const steps = workoutSteps(workout('w', 100, 80), [session('later', 1, 200), session('a', 200, 85)])!

    expect(steps).toMatchObject({ best: false, delta: -5 })
    expect(stepsNote(steps, kg)).toBe('5 kg below last time')
    expect(stepsNote({ best: false, delta: 0 }, kg)).toBe('Same weight as last time')
  })

  it('keeps the difference to stored precision instead of floating point noise', () => {
    const steps = workoutSteps(workout('w', 1, 83.7575), [session('w', 1, 83.7575), session('a', 48, 86.25)])!

    expect(stepsNote(steps, kg)).toBe('2.4925 kg below last time')
  })

  it('caps the bars and still judges the best on all sessions', () => {
    const sessions = Array.from({ length: 20 }, (_, index) => session(`s${index}`, 200 - index, index === 0 ? 120 : 80))
    const steps = workoutSteps(workout('w', 1, 100), sessions)!

    expect(steps.bars).toHaveLength(12)
    expect(steps.best).toBe(false)

    const recent = Array.from({ length: 40 }, (_, i) => session(`s${i}`, i + 2, i === 0 ? 80 : 90))
    expect(workoutSteps(workout('w', 1, 100), recent)).toMatchObject({ best: false, delta: 20 })
    expect(workoutSteps(workout('w', 1, 100), recent.slice(0, -1))).toMatchObject({ best: true, delta: 10 })
  })
})
