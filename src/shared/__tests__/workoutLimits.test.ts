import { describe, expect, it } from 'vitest'
import { clampSetValue, loggableSetCount, logOpenSets, MAX_DONE_SETS_PER_EXERCISE } from '../workoutLimits'
import { acceptSetInput, firstUnweightedOpenSet, lastSessionBest, needsWeightConfirm, prefillSets, prefillWeights, weightSlip } from '../setInput'
import { weightStep } from '../weightUnits'

describe('needsWeightConfirm', () => {
  const squat = { exerciseId: 'squat', equipment: 'barbell', category: 'legs' }

  it('asks before logging a loaded exercise at 0 or with no weight', () => {
    for (const weight of ['0', '', '0.0']) expect(needsWeightConfirm({ weight }, squat)).toBe(true)
    for (const equipment of ['dumbbell', 'machine', 'cable', 'kettlebell']) {
      expect(needsWeightConfirm({ weight: '0' }, { exerciseId: 'x', equipment, category: 'arms' })).toBe(true)
    }
  })

  it('logs straight away with a weight, bodyweight, unknown equipment, cardio machines and the assisted pull-up', () => {
    expect(needsWeightConfirm({ weight: '20' }, squat)).toBe(false)
    expect(needsWeightConfirm({ weight: '0' }, { exerciseId: 'pull-up', equipment: 'bodyweight', category: 'back' })).toBe(false)
    expect(needsWeightConfirm({ weight: '0' }, { exerciseId: 'mine' })).toBe(false)
    expect(needsWeightConfirm({ weight: '' }, { exerciseId: 'treadmill', equipment: 'machine', category: 'cardio' })).toBe(false)
    const machine = { exerciseId: 'assisted-pull-up', equipment: 'machine', category: 'back' }
    expect(needsWeightConfirm({ weight: '0' }, machine)).toBe(false)
    expect(needsWeightConfirm({ weight: '0' }, { ...machine, exerciseSource: 'user' })).toBe(true)
  })
})

describe('weightStep', () => {
  it('steps 2.5 kg or 5 lb', () => {
    expect(weightStep('kg')).toBe(2.5)
    expect(weightStep('lbs')).toBe(5)
  })
})

describe('acceptSetInput', () => {
  it('refuses a keystroke that breaks the rule and keeps a valid one', () => {
    expect(acceptSetInput('8690.25', '86.25', 'weight', 'kg')).toBe(false)
    expect(acceptSetInput('58444', '5844', 'weight', 'kg')).toBe(false)
    expect(acceptSetInput('90', '9', 'weight', 'kg')).toBe(true)
    expect(acceptSetInput('86,25', '86,2', 'weight', 'kg')).toBe(true)
    expect(acceptSetInput('86.255', '86.25', 'weight', 'kg')).toBe(false)
    expect(acceptSetInput('', '', 'weight', 'kg')).toBe(true)
    expect(acceptSetInput('12a', '12', 'weight', 'kg')).toBe(false)
    expect(acceptSetInput('1000', '100', 'reps', 'kg')).toBe(true)
    expect(acceptSetInput('1001', '100', 'reps', 'kg')).toBe(false)
    expect(acceptSetInput('8.', '8', 'reps', 'kg')).toBe(false)
  })

  it('lets characters be deleted from a value the rule already refuses, but not into one it refuses', () => {
    expect(acceptSetInput('90.718', '90.7185', 'weight', 'kg')).toBe(true)
    expect(acceptSetInput('8690.2', '8690.25', 'weight', 'kg')).toBe(true)
    expect(acceptSetInput('', '8690.25', 'weight', 'kg')).toBe(true)
    expect(acceptSetInput('19995', '1999.5', 'weight', 'kg')).toBe(false)
    expect(acceptSetInput('100.', '100.5', 'weight', 'kg')).toBe(true)
  })

  it('checks the limit in kg after converting pounds', () => {
    expect(acceptSetInput('4409.2', '4409.', 'weight', 'lbs')).toBe(true)
    expect(acceptSetInput('4409.3', '4409.', 'weight', 'lbs')).toBe(false)
  })

  it('stops the steppers at the limits', () => {
    expect(clampSetValue(2002.5, 'weight')).toBe(2000)
    expect(clampSetValue(-2.5, 'weight')).toBe(0)
    expect(clampSetValue(1001, 'reps')).toBe(1000)
  })
})

describe('weightSlip', () => {
  const last = [{ sets: [{ weight: 80 }, { weight: 88.75 }] }, { sets: [{ weight: 500 }] }]

  it('asks only above twice the heaviest set of the last session', () => {
    expect(lastSessionBest(last)).toBe(88.75)
    expect(weightSlip('881.75', lastSessionBest(last), 'kg')).toEqual({ title: '881.75 kg?', message: 'Last time 88.75 kg' })
    expect(weightSlip('177.5', lastSessionBest(last), 'kg')).toBeNull()
    expect(weightSlip('100', lastSessionBest(last), 'kg')).toBeNull()
  })

  it('does not ask without history, with a 0 kg reference, or before history loads', () => {
    expect(weightSlip('881.75', lastSessionBest([]), 'kg')).toBeNull()
    expect(weightSlip('881.75', lastSessionBest([{ sets: [{ weight: 0 }] }]), 'kg')).toBeNull()
    expect(weightSlip('881.75', undefined, 'kg')).toBeNull()
  })

  it('compares an edited set with its weight before the edit', () => {
    expect(weightSlip(181, 88.75, 'kg', 'Before')).toEqual({ title: '181 kg?', message: 'Before 88.75 kg' })
    expect(weightSlip(177, 88.75, 'kg', 'Before')).toBeNull()
    expect(weightSlip(181, 88.75, 'lbs')).toEqual({ title: '399 lbs?', message: 'Last time 195.7 lbs' })
  })
})

describe('logOpenSets', () => {
  const open = (weight: string, reps: string) => ({ weight, reps, done: false })

  it('logs every open set that would log as it stands, with its own numbers, and counts them the same way', () => {
    const sets = [open('60', '8'), open('65', '8'), open('', '8'), open('70', '')]
    expect(logOpenSets(sets, 5)).toEqual([
      { weight: '60', reps: '8', done: true, completedAt: 5 },
      { weight: '65', reps: '8', done: true, completedAt: 5 },
      { weight: '', reps: '8', done: true, completedAt: 5 },
      open('70', ''),
    ])
    expect(loggableSetCount([{ sets }, { sets: [open('', '')] }])).toBe(3)
    expect(loggableSetCount([{ sets: [open('', '')] }])).toBe(0)
  })

  it('asks about the first set it would log with no weight on a loaded exercise, once for the whole log', () => {
    const meta = (exercise: { exerciseId: string }) => (exercise.exerciseId === 'bench-press' ? { equipment: 'barbell' } : { equipment: 'bodyweight' })
    const pullUp = { exerciseId: 'pull-up', sets: [open('', '8')] }
    const bench = { exerciseId: 'bench-press', sets: [{ weight: '', reps: '8', done: true }, open('60', '8'), open('', '8'), open('', '')] }
    const assisted = { exerciseId: 'assisted-pull-up', sets: [open('0', '8')] }
    const machines = [{ ...assisted, exerciseSource: 'global' as const }, { ...assisted, exerciseSource: 'user' as const }]
    expect(firstUnweightedOpenSet(machines, () => ({ equipment: 'machine' }))).toEqual({ exerciseIndex: 1, setIndex: 0 })
    expect(firstUnweightedOpenSet([pullUp, bench], meta)).toEqual({ exerciseIndex: 1, setIndex: 2 })
    expect(firstUnweightedOpenSet([pullUp, { ...bench, sets: bench.sets.slice(0, 2) }], meta)).toBeNull()
  })

  it('stops at the per-exercise cap', () => {
    const sets = Array.from({ length: MAX_DONE_SETS_PER_EXERCISE + 2 }, () => open('50', '5'))
    expect(loggableSetCount([{ sets }])).toBe(MAX_DONE_SETS_PER_EXERCISE)
  })
})

describe('prefill from last time', () => {
  const open = (weight: string, reps: string) => ({ weight, reps, done: false })

  it('fills every set of an untouched added exercise and nothing once a set was touched', () => {
    expect(prefillSets([open('', ''), open('', ''), open('', '')], 82.5, 6)).toEqual([open('82.5', '6'), open('82.5', '6'), open('82.5', '6')])
    expect(prefillSets([open('', ''), open('', '')], 82.5, 0)).toEqual([open('82.5', ''), open('82.5', '')])
    const typed = [open('', ''), open('', '8')]
    expect(prefillSets(typed, 82.5, 6)).toBe(typed)
  })

  it('gives a swapped-in exercise its weight and keeps the planned reps and anything typed', () => {
    expect(prefillWeights([open('', '8'), open('40', '8'), { weight: '', reps: '8', done: true }], 30))
      .toEqual([open('30', '8'), open('40', '8'), { weight: '', reps: '8', done: true }])
  })
})
