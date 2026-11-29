import assert from 'node:assert/strict'
import test from 'node:test'

import { displayWeightDeltaToKg, displayWeightStringToKg, kgStringToDisplayWeight } from '../../src/shared/weightUnits'
import {
  addExercise, addSet, adjustSetValue, applyOverload, exerciseHasEnteredSets, logOpenSets, MAX_SESSION_EXERCISES, prefillSets, prefillWeights, replaceExercise,
  applyWeightCorrection, removeExercise, removeSet, setDoneError, setLabel, setSetDone, startWeightCorrection, updateSetValue,
} from './setMutations'
import type { ActiveWorkout } from './session'

function workout(): ActiveWorkout {
  return {
    sessionId: 'session-a', sessionRevision: 'revision-a', startedAt: 1, templateId: null,
    exercises: [{
      clientId: 'exercise-a', exerciseId: 'squat', exerciseSource: 'global', name: 'Squat', custom: { keep: true },
      sets: [
        { clientId: 'set-a', weight: '100', reps: '5', done: false, note: 'keep me' },
        { clientId: 'set-b', weight: '', reps: '', done: false },
      ],
    }],
  }
}

test('mutations use stable row identity and preserve unknown metadata', () => {
  const removed = removeSet(workout(), 'exercise-a', 'set-a')
  const edited = updateSetValue(removed, 'exercise-a', 'set-b', 'reps', '8')
  assert.deepEqual(edited.exercises[0]?.custom, { keep: true })
  assert.equal(edited.exercises[0]?.sets[0]?.clientId, 'set-b')
  assert.equal(edited.exercises[0]?.sets[0]?.reps, '8')

  const original = updateSetValue(workout(), 'exercise-a', 'set-a', 'weight', '105')
  assert.equal(original.exercises[0]?.sets[0]?.note, 'keep me')
})

test('a set carries its completion time only while it is done', () => {
  const done = setSetDone(workout(), 'exercise-a', 'set-a', true)
  const stamped = done.exercises[0]?.sets[0]?.completedAt
  assert.equal(typeof stamped, 'number')
  // The open set without a weight takes the logged one, a later set with one takes a changed weight unless it is a
  // warm-up below 80% of it, and a bodyweight log changes nothing.
  assert.equal(done.exercises[0]?.sets[1]?.weight, '100')
  const typed = setSetDone(updateSetValue(updateSetValue(workout(), 'exercise-a', 'set-b', 'weight', '90'), 'exercise-a', 'set-b', 'reps', '8'), 'exercise-a', 'set-a', true)
  assert.equal(typed.exercises[0]?.sets[1]?.weight, '100')
  const warmup = setSetDone(updateSetValue(updateSetValue(workout(), 'exercise-a', 'set-b', 'weight', '130'), 'exercise-a', 'set-b', 'reps', '8'), 'exercise-a', 'set-a', true)
  assert.equal(warmup.exercises[0]?.sets[1]?.weight, '130')
  const bodyweight = setSetDone(updateSetValue(workout(), 'exercise-a', 'set-a', 'weight', ''), 'exercise-a', 'set-a', true)
  assert.deepEqual(bodyweight.exercises[0]?.sets.map((set) => [set.weight, set.done]), [['', true], ['', false]])
  assert.equal(setSetDone(done, 'exercise-a', 'set-a', true).exercises[0]?.sets[0]?.completedAt, stamped)
  assert.equal(adjustSetValue(done, 'exercise-a', 'set-a', 'weight', 2.5).exercises[0]?.sets[0]?.completedAt, stamped)
  assert.equal('completedAt' in setSetDone(done, 'exercise-a', 'set-a', false).exercises[0]!.sets[0]!, false)
  assert.equal('completedAt' in updateSetValue(done, 'exercise-a', 'set-a', 'reps', '').exercises[0]!.sets[0]!, false)
})

test('correcting the weight of a logged set moves the open sets chosen when the correction started', () => {
  const planned = updateSetValue(updateSetValue(workout(), 'exercise-a', 'set-b', 'weight', '80'), 'exercise-a', 'set-b', 'reps', '5')
  const slipped = setSetDone(updateSetValue(planned, 'exercise-a', 'set-a', 'weight', '90'), 'exercise-a', 'set-a', true)
  assert.equal(slipped.exercises[0]?.sets[1]?.weight, '90')
  const correction = startWeightCorrection(slipped, 'exercise-a', 'set-a')!
  assert.deepEqual(correction.followers, ['set-b'])
  const edit = (session: ActiveWorkout, value: string) => applyWeightCorrection(updateSetValue(session, 'exercise-a', 'set-a', 'weight', value), 'exercise-a', 'set-a', correction)
  assert.deepEqual(edit(slipped, '80').session.exercises[0]?.sets.map((set) => [set.weight, set.done]), [['80', true], ['80', false]])
  assert.equal(applyWeightCorrection(adjustSetValue(slipped, 'exercise-a', 'set-a', 'weight', -10), 'exercise-a', 'set-a', correction).session.exercises[0]?.sets[1]?.weight, '80')
  // A cleared weight (a bodyweight set) reaches the follower too.
  assert.deepEqual(edit(slipped, '').session.exercises[0]?.sets.map((set) => set.weight), ['', ''])
  // A follower changed by something else since the last edit leaves the correction.
  const moved = edit(slipped, '85')
  const raised = applyOverload(moved.session, 'exercise-a', { weight: 102.5 })
  const after = applyWeightCorrection(updateSetValue(raised, 'exercise-a', 'set-a', 'weight', '80'), 'exercise-a', 'set-a', moved.correction)
  assert.deepEqual(after.session.exercises[0]?.sets.map((set) => set.weight), ['80', '102.5'])
  // An open set at another weight is not a follower.
  const own = updateSetValue(slipped, 'exercise-a', 'set-b', 'weight', '95')
  assert.deepEqual(startWeightCorrection(own, 'exercise-a', 'set-a')?.followers, [])
})

test('completion enforces finalizer bounds and invalid reps unmark a set', () => {
  assert.equal(setSetDone(workout(), 'exercise-a', 'set-a', true).exercises[0]?.sets[0]?.done, true)
  const tooHeavy = updateSetValue(workout(), 'exercise-a', 'set-a', 'weight', '2000.1')
  assert.equal(setSetDone(tooHeavy, 'exercise-a', 'set-a', true).exercises[0]?.sets[0]?.done, false)
  const tooManyReps = updateSetValue(workout(), 'exercise-a', 'set-a', 'reps', '1001')
  assert.equal(setSetDone(tooManyReps, 'exercise-a', 'set-a', true).exercises[0]?.sets[0]?.done, false)
  const done = setSetDone(workout(), 'exercise-a', 'set-a', true)
  assert.equal(updateSetValue(done, 'exercise-a', 'set-a', 'reps', '').exercises[0]?.sets[0]?.done, false)
  assert.equal(updateSetValue(done, 'exercise-a', 'set-a', 'weight', '2001').exercises[0]?.sets[0]?.done, false)

  const full = workout()
  full.exercises[0]!.sets = Array.from({ length: 21 }, (_, index) => ({
    clientId: `set-${index}`, weight: '10', reps: '1', done: index < 20,
  }))
  assert.equal(setSetDone(full, 'exercise-a', 'set-20', true).exercises[0]?.sets[20]?.done, false)

  assert.equal(setDoneError(workout(), 'exercise-a', 'set-a'), null)
  const noReps = updateSetValue(workout(), 'exercise-a', 'set-a', 'reps', '')
  assert.match(setDoneError(noReps, 'exercise-a', 'set-a') ?? '', /^Enter whole reps/)
  assert.match(setDoneError(tooHeavy, 'exercise-a', 'set-a') ?? '', /^Weight cannot/)
  assert.match(setDoneError(full, 'exercise-a', 'set-20') ?? '', /up to 20 completed sets/)
})

test('append copies the last nonblank values, remove may leave zero sets, and adjustments clamp at zero', () => {
  const appended = addSet(workout(), 'exercise-a')
  assert.deepEqual(appended.exercises[0]?.sets.at(-1), {
    clientId: appended.exercises[0]?.sets.at(-1)?.clientId,
    weight: '', reps: '', done: false,
  })
  const one = removeSet(removeSet(workout(), 'exercise-a', 'set-b'), 'exercise-a', 'set-a')
  assert.equal(one.exercises[0]?.sets.length, 0)
  assert.equal(adjustSetValue(workout(), 'exercise-a', 'set-a', 'weight', -102.5).exercises[0]?.sets[0]?.weight, '0')
  assert.equal(adjustSetValue(workout(), 'exercise-a', 'set-a', 'reps', 1).exercises[0]?.sets[0]?.reps, '6')
})

test('lbs input and quick adjustments round-trip through canonical kg', () => {
  const kg = displayWeightStringToKg('143.3', 'lbs')
  assert.equal(kgStringToDisplayWeight(kg, 'lbs'), '143.3')
  const changed = adjustSetValue(workout(), 'exercise-a', 'set-a', 'weight', displayWeightDeltaToKg(2.5, 'lbs'))
  assert.equal(kgStringToDisplayWeight(changed.exercises[0]!.sets[0]!.weight, 'lbs'), '223')
})

test('exercise add appends three blank sets, stops at the rules limit, and removal is by client id', () => {
  const added = addExercise(workout(), { clientId: 'exercise-b', exerciseId: 'custom-1', exerciseSource: 'user', name: 'Mine' })
  const exercise = added.exercises[1]!
  assert.equal(exercise.exerciseSource, 'user')
  assert.deepEqual(exercise.sets.map(({ weight, reps, done }) => ({ weight, reps, done })), Array.from({ length: 3 }, () => ({ weight: '', reps: '', done: false })))
  assert.equal(new Set(exercise.sets.map(({ clientId }) => clientId)).size, 3)
  assert.equal(exerciseHasEnteredSets(exercise), false)
  assert.equal(exerciseHasEnteredSets(workout().exercises[0]!), true)

  const removed = removeExercise(added, 'exercise-a')
  assert.deepEqual(removed.exercises.map(({ clientId }) => clientId), ['exercise-b'])

  const full = workout()
  full.exercises = Array.from({ length: MAX_SESSION_EXERCISES }, (_, index) => ({ ...workout().exercises[0]!, clientId: `e-${index}` }))
  assert.equal(addExercise(full, { clientId: 'x', exerciseId: 'squat', exerciseSource: 'global', name: 'Squat' }), full)
})

test('label is trimmed and a blank label clears the field', () => {
  const labelled = setLabel(workout(), ' Push ')
  assert.equal(labelled.label, 'Push')
  assert.equal('label' in setLabel(labelled, ''), false)
})

test('an applied suggestion changes every open set and leaves finished sets as logged', () => {
  const session = {
    exercises: [{ clientId: 'bench', sets: [
      { clientId: 'a', weight: '85', reps: '6', done: true },
      { clientId: 'b', weight: '85', reps: '6', done: false },
      { clientId: 'c', weight: '', reps: '', done: false },
    ] }, { clientId: 'row', sets: [{ clientId: 'd', weight: '60', reps: '8', done: false }] }],
  } as unknown as ActiveWorkout
  const next = applyOverload(session, 'bench', { weight: 87.5, reps: 7 })
  assert.deepEqual(next.exercises[0]!.sets.map((set) => [set.weight, set.reps]), [['85', '6'], ['87.5', '7'], ['87.5', '7']])
  assert.equal(next.exercises[1]!.sets[0]!.weight, '60')
})

test('prefill fills every set of an untouched added exercise, and a swapped-in one only gets its weight', () => {
  const session = {
    exercises: [
      { clientId: 'new', sets: [{ clientId: 'a', weight: '', reps: '', done: false }, { clientId: 'a2', weight: '', reps: '', done: false }] },
      { clientId: 'typed', sets: [{ clientId: 'b', weight: '', reps: '8', done: false }, { clientId: 'b2', weight: '', reps: '', done: false }] },
    ],
  } as unknown as ActiveWorkout
  const next = prefillSets(session, 'new', 82.5, 6)
  assert.deepEqual(next.exercises[0]!.sets, [{ clientId: 'a', weight: '82.5', reps: '6', done: false }, { clientId: 'a2', weight: '82.5', reps: '6', done: false }])
  assert.equal(next.exercises[1]!.sets[0]!.weight, '')
  assert.equal(prefillSets(session, 'typed', 82.5, 6).exercises[1]!.sets[1]!.weight, '')
  assert.equal(prefillSets(session, 'new', 82.5, 0).exercises[0]!.sets[0]!.reps, '')
  assert.deepEqual(prefillWeights(session, 'typed', 40).exercises[1]!.sets.map(({ weight, reps }) => [weight, reps]), [['40', '8'], ['40', '']])
})

test('replace keeps the slot, pair, set count and reps, drops the weights, and never touches a logged exercise', () => {
  const session = {
    exercises: [
      { clientId: 'bench', exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', group: 'a', sets: [{ clientId: 'a', weight: '80', reps: '6', done: false }, { clientId: 'b', weight: '80', reps: '8', done: false }] },
      { clientId: 'row', exerciseId: 'barbell-row', exerciseSource: 'global', name: 'Barbell Row', group: 'a', sets: [{ clientId: 'c', weight: '60', reps: '8', done: true }] },
    ],
  } as unknown as ActiveWorkout
  const next = replaceExercise(session, 'bench', { clientId: 'mine', exerciseId: 'u1', exerciseSource: 'user', name: 'My Press' })
  assert.deepEqual(next.exercises.map(({ clientId }) => clientId), ['mine', 'row'])
  assert.equal(next.exercises[0]!.group, 'a')
  assert.equal(next.exercises[0]!.exerciseSource, 'user')
  assert.deepEqual(next.exercises[0]!.sets.map(({ weight, reps, done }) => [weight, reps, done]), [['', '6', false], ['', '8', false]])
  assert.equal(replaceExercise(session, 'row', { clientId: 'x', exerciseId: 'machine-row', exerciseSource: 'global', name: 'Machine Row' }), session)
})

test('log all marks every open set that would log, as it stands', () => {
  const session = {
    exercises: [{ clientId: 'bench', sets: [
      { clientId: 'a', weight: '60', reps: '8', done: false },
      { clientId: 'b', weight: '65', reps: '6', done: false },
      { clientId: 'c', weight: '', reps: '', done: false },
    ] }],
  } as unknown as ActiveWorkout
  const next = logOpenSets(session, 7)
  assert.deepEqual(next.exercises[0]!.sets.map(({ weight, done, completedAt }) => [weight, done, completedAt]), [['60', true, 7], ['65', true, 7], ['', false, undefined]])
})
