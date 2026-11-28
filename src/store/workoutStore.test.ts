import { beforeEach, describe, expect, it, vi } from 'vitest'
import { stripWorkoutClientIds, useWorkoutStore } from './workoutStore'

describe('workoutStore set steppers', () => {
  beforeEach(() => {
    useWorkoutStore.setState({ active: null })
  })

  it('keeps a running rest deadline for the same session and clears it when session authority changes', () => {
    const first = {
      sessionId: 'session-1',
      startedAt: 100,
      exercises: [],
    }
    useWorkoutStore.getState().hydrateFromDoc(first)
    useWorkoutStore.getState().startRestTimer(90, 500)

    useWorkoutStore.getState().hydrateFromDoc({ ...first, label: 'Push' })
    expect(useWorkoutStore.getState().restTimer).toEqual({ startedAt: 500, totalSec: 90 })

    useWorkoutStore.getState().hydrateFromDoc({ ...first, sessionId: 'session-2' })
    expect(useWorkoutStore.getState().restTimer).toBeNull()
  })

  it('brings back the rest still running after the newest logged set when the page loads it again', () => {
    useWorkoutStore.setState({ active: null, restTimer: null, restChecked: null })
    const now = Date.now()
    const session = {
      sessionId: 'session-reloaded',
      startedAt: now - 600_000,
      exercises: [{
        exerciseId: 'squat',
        exerciseSource: 'global' as const,
        name: 'Squat',
        sets: [{ weight: '100', reps: '5', done: true, completedAt: now - 10_000 }, { weight: '100', reps: '5', done: false }],
      }],
    }
    useWorkoutStore.getState().hydrateFromDoc(session)
    expect(useWorkoutStore.getState().restTimer).toMatchObject({ startedAt: now - 10_000 })
    expect(useWorkoutStore.getState().restTimer!.totalSec).toBeGreaterThan(10)

    // Skip stays skipped when the same session arrives again.
    useWorkoutStore.getState().clearRestTimer()
    useWorkoutStore.getState().hydrateFromDoc({ ...session, label: 'Legs' })
    expect(useWorkoutStore.getState().restTimer).toBeNull()

    // A Skip also survives a reload of the page, when the store starts empty.
    const stored = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) })
    useWorkoutStore.setState({ active: null, restTimer: null, restChecked: null })
    useWorkoutStore.getState().hydrateFromDoc(session)
    useWorkoutStore.getState().skipRest()
    useWorkoutStore.setState({ active: null, restTimer: null, restChecked: null, restHandled: null })
    useWorkoutStore.getState().hydrateFromDoc(session)
    expect(useWorkoutStore.getState().restTimer).toBeNull()
    // Removing the open set and adding one does not bring the skipped rest back either
    useWorkoutStore.getState().removeSet(0, 1)
    useWorkoutStore.getState().addSet(0)
    expect(useWorkoutStore.getState().restTimer).toBeNull()
    vi.unstubAllGlobals()
  })

  it('keeps a skipped rest skipped after a local log, and when the session arrives again', () => {
    useWorkoutStore.setState({ active: null, restTimer: null, restChecked: null })
    const session = {
      sessionId: 'session-local',
      startedAt: Date.now() - 600_000,
      exercises: [{ exerciseId: 'squat', exerciseSource: 'global' as const, name: 'Squat', sets: [{ weight: '100', reps: '5', done: false }, { weight: '100', reps: '5', done: false }] }],
    }
    const store = () => useWorkoutStore.getState()
    store().hydrateFromDoc(session)
    store().toggleSetDone(0, 0)
    store().startRestTimer(180)
    store().clearRestTimer()
    store().hydrateFromDoc(store().active!)
    expect(store().restTimer).toBeNull()

    store().clearWorkout()
    expect(store().restChecked).toBeNull()
  })

  it('brings back the rest after the last set when a set is added to a finished session', () => {
    useWorkoutStore.setState({ active: null, restTimer: null, restChecked: null })
    const store = () => useWorkoutStore.getState()
    store().startWorkout()
    store().addExercise('squat', 'Squat', 'global')
    store().removeSet(0, 2)
    store().removeSet(0, 1)
    store().updateSet(0, 0, 'weight', '100')
    store().updateSet(0, 0, 'reps', '5')
    store().toggleSetDone(0, 0)
    const loggedAt = store().active!.exercises[0]!.sets[0]!.completedAt!
    expect(store().restTimer).toBeNull()

    store().addSet(0)
    expect(store().restTimer).toMatchObject({ startedAt: loggedAt })
    // With an open set already there, adding another does not start a rest the user skipped.
    store().clearRestTimer()
    store().addSet(0)
    expect(store().restTimer).toBeNull()
  })

  it('does not bring a started or skipped rest back when a set is removed and added again', () => {
    useWorkoutStore.setState({ active: null, restTimer: null, restChecked: null, restHandled: null })
    let now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000))
    const store = () => useWorkoutStore.getState()
    store().startWorkout()
    store().addExercise('squat', 'Squat', 'global')
    store().removeSet(0, 2)
    store().removeSet(0, 1)
    store().updateSet(0, 0, 'weight', '100')
    store().updateSet(0, 0, 'reps', '5')
    store().addSet(0)
    store().toggleSetDone(0, 0)
    store().startRestTimer(180)
    store().skipRest()
    store().removeSet(0, 1)
    store().addSet(0)
    expect(store().restTimer).toBeNull()

    // All sets done, Add set brings the rest; Skip, remove and add again does not.
    store().toggleSetDone(0, 1)
    store().clearRestTimer()
    store().addSet(0)
    expect(store().restTimer).not.toBeNull()
    store().skipRest()
    store().removeSet(0, 2)
    store().addSet(0)
    expect(store().restTimer).toBeNull()
    clock.mockRestore()
  })

  it('accumulates rapid weight adjustments from the latest store value', () => {
    const store = useWorkoutStore.getState()
    store.hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ weight: '80', reps: '5', done: false }],
        },
      ],
    })

    const { adjustSet } = useWorkoutStore.getState()
    adjustSet(0, 0, 'weight', 2.5)
    adjustSet(0, 0, 'weight', 2.5)
    adjustSet(0, 0, 'weight', 2.5)

    expect(useWorkoutStore.getState().active?.exercises[0]?.sets[0]?.weight).toBe('87.5')
  })

  it('keeps lbs steps exact in kg, so +2.5 and -2.5 lbs return to the start', () => {
    const lbsStepKg = 2.5 / 2.2046226218
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: [{ weight: '61.235', reps: '5', done: false }] }],
    })

    const { adjustSet } = useWorkoutStore.getState()
    adjustSet(0, 0, 'weight', lbsStepKg)
    expect(useWorkoutStore.getState().active?.exercises[0]?.sets[0]?.weight).toBe('62.369')
    adjustSet(0, 0, 'weight', -lbsStepKg)
    expect(useWorkoutStore.getState().active?.exercises[0]?.sets[0]?.weight).toBe('61.235')
  })

  it('accumulates rapid rep adjustments and clamps at zero', () => {
    const store = useWorkoutStore.getState()
    store.hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ weight: '80', reps: '1', done: false }],
        },
      ],
    })

    const { adjustSet } = useWorkoutStore.getState()
    adjustSet(0, 0, 'reps', 1)
    adjustSet(0, 0, 'reps', 1)
    adjustSet(0, 0, 'reps', -5)

    expect(useWorkoutStore.getState().active?.exercises[0]?.sets[0]?.reps).toBe('0')
  })

  it('applies a suggestion to open sets without rewriting finished ones', () => {
    useWorkoutStore.setState({ active: {
      sessionId: 'session-1',
      startedAt: 100,
      exercises: [{
        exerciseId: 'bench-press',
        name: 'Bench Press',
        exerciseSource: 'global',
        sets: [
          { weight: '85', reps: '6', done: true },
          { weight: '85', reps: '6', done: false },
          { weight: '85', reps: '6', done: false },
        ],
      }],
    } } as never)
    useWorkoutStore.getState().applyOverload(0, { reps: 7 })
    expect(useWorkoutStore.getState().active?.exercises[0]?.sets.map((set) => [set.weight, set.reps])).toEqual([['85', '6'], ['85', '7'], ['85', '7']])
  })

  it('replaces only the touched exercise object when updating a set', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ weight: '80', reps: '5', done: false }],
        },
        {
          exerciseId: 'squat',
          exerciseSource: 'global',
          name: 'Squat',
          sets: [{ weight: '120', reps: '5', done: false }],
        },
      ],
    })

    const before = useWorkoutStore.getState().active

    useWorkoutStore.getState().updateSet(0, 0, 'weight', '82.5')

    const after = useWorkoutStore.getState().active

    expect(after?.exercises[0]).not.toBe(before?.exercises[0])
    expect(after?.exercises[1]).toBe(before?.exercises[1])
  })

  it('replaces only the touched exercise object when adjusting a set', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ weight: '80', reps: '5', done: false }],
        },
        {
          exerciseId: 'squat',
          exerciseSource: 'global',
          name: 'Squat',
          sets: [{ weight: '120', reps: '5', done: false }],
        },
      ],
    })

    const before = useWorkoutStore.getState().active

    useWorkoutStore.getState().adjustSet(1, 0, 'reps', 1)

    const after = useWorkoutStore.getState().active

    expect(after?.exercises[1]).not.toBe(before?.exercises[1])
    expect(after?.exercises[0]).toBe(before?.exercises[0])
  })
})

describe('workoutStore completed set validation', () => {
  beforeEach(() => {
    useWorkoutStore.setState({ active: null })
  })

  it('does not complete a set without repetitions', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ weight: '80', reps: '', done: false }],
        },
      ],
    })

    useWorkoutStore.getState().toggleSetDone(0, 0)

    expect(useWorkoutStore.getState().active?.exercises[0]?.sets[0]?.done).toBe(false)
  })

  it('corrects the open sets a mistyped logged weight was carried to, chosen once when the correction starts', () => {
    const load = (weights: string[], done: number[] = []) => useWorkoutStore.getState().hydrateFromDoc({
      sessionId: `session-${weights.join('-')}`,
      startedAt: 1,
      exercises: [{
        exerciseId: 'squat',
        exerciseSource: 'global',
        name: 'Squat',
        sets: weights.map((weight, index) => ({ weight, reps: '5', done: done.includes(index), ...(done.includes(index) ? { completedAt: index + 1 } : {}) })),
      }],
    })
    const store = () => useWorkoutStore.getState()
    const weights = () => store().active?.exercises[0]?.sets.map((set) => set.weight)

    load(['90', '80', '80'])
    store().toggleSetDone(0, 0)
    expect(weights()).toEqual(['90', '90', '90'])
    store().updateSet(0, 0, 'weight', '80')
    expect(weights()).toEqual(['80', '80', '80'])

    // Steps that pass a deliberate value on the way do not pick it up.
    load(['100', '97.5', '95'], [0])
    store().adjustSet(0, 0, 'weight', -2.5)
    store().adjustSet(0, 0, 'weight', -2.5)
    store().adjustSet(0, 0, 'weight', -2.5)
    expect(weights()).toEqual(['92.5', '97.5', '95'])

    // Typing key by key: the followers move with each valid value, a deliberate 12 stays.
    load(['10', '10', '12'], [0])
    for (const typed of ['1', '12', '12.', '12.5']) store().updateSet(0, 0, 'weight', typed)
    expect(weights()).toEqual(['12.5', '12.5', '12'])

    // A logged set in between ends the followers; equal numbers follow whatever their text.
    load(['80', '80.0', '80', '80'], [0, 2])
    store().updateSet(0, 0, 'weight', '82.5')
    expect(weights()).toEqual(['82.5', '82.5', '80', '80'])

    // A weight cleared or stepped to 0 (a bodyweight set) reaches the followers too.
    load(['8', '8', '8'], [0])
    store().updateSet(0, 0, 'weight', '')
    expect(weights()).toEqual(['', '', ''])
    load(['5', '5', '5'], [0])
    store().adjustSet(0, 0, 'weight', -2.5)
    store().adjustSet(0, 0, 'weight', -2.5)
    expect(weights()).toEqual(['0', '0', '0'])

    // A follower something else changed since leaves the correction.
    load(['100', '100', '100'], [0])
    store().updateSet(0, 0, 'weight', '90')
    store().applyOverload(0, { weight: 102.5 })
    store().adjustSet(0, 0, 'weight', 2.5)
    expect(weights()).toEqual(['92.5', '102.5', '102.5'])

    // A stale index changes nothing.
    expect(() => store().updateSet(0, 9, 'weight', '50')).not.toThrow()
  })

  it('allows a bodyweight set with repetitions and no weight', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          exerciseId: 'pull-up',
          exerciseSource: 'global',
          name: 'Pull-up',
          sets: [{ weight: '', reps: '8', done: false }, { weight: '', reps: '8', done: false }],
        },
      ],
    })

    useWorkoutStore.getState().toggleSetDone(0, 0)

    expect(useWorkoutStore.getState().active?.exercises[0]?.sets.map((set) => [set.weight, set.done])).toEqual([['', true], ['', false]])
  })

  it('gives the logged weight to open sets that have none and leaves the others alone', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      label: 'Pull',
      exercises: [
        {
          exerciseId: 'deadlift',
          exerciseSource: 'global',
          name: 'Deadlift',
          sets: [{ weight: '100', reps: '5', done: false }, { weight: '0', reps: '5', done: false }, { weight: '', reps: '5', done: false }, { weight: '60', reps: '5', done: false }],
        },
      ],
    })

    useWorkoutStore.getState().toggleSetDone(0, 0)
    expect(useWorkoutStore.getState().active?.exercises[0]?.sets.map((set) => set.weight)).toEqual(['100', '100', '100', '60'])
    useWorkoutStore.getState().toggleSetDone(0, 0)
    expect(useWorkoutStore.getState().active?.exercises[0]?.sets.map((set) => set.weight)).toEqual(['100', '100', '100', '60'])
  })

  it('clears the completed state when repetitions are removed', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ weight: '80', reps: '5', done: true }],
        },
      ],
    })

    useWorkoutStore.getState().updateSet(0, 0, 'reps', '')

    expect(useWorkoutStore.getState().active?.exercises[0]?.sets[0]?.done).toBe(false)
    expect(useWorkoutStore.getState().active?.exercises[0]?.sets[0]).not.toHaveProperty('completedAt')
  })

  it('stamps a set when it is marked done, keeps the time through edits and drops it when undone', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '80', reps: '5', done: false }, { weight: '80', reps: '5', done: true, completedAt: 42 }],
      }],
    })
    const sets = () => useWorkoutStore.getState().active!.exercises[0]!.sets

    useWorkoutStore.getState().toggleSetDone(0, 0)
    const stamped = sets()[0]!.completedAt
    expect(stamped).toBeGreaterThan(1)
    useWorkoutStore.getState().adjustSet(0, 0, 'weight', 2.5)
    expect(sets()[0]!.completedAt).toBe(stamped)
    expect(sets()[1]!.completedAt).toBe(42)
    expect(stripWorkoutClientIds(useWorkoutStore.getState().active!).exercises[0]!.sets[1]).toEqual({ weight: '80', reps: '5', done: true, completedAt: 42 })
    useWorkoutStore.getState().toggleSetDone(0, 0)
    expect(sets()[0]).not.toHaveProperty('completedAt')
  })

  it('completes only sets the finish endpoint accepts', () => {
    const sets = [['80', '8.5'], ['-20', '8'], ['2500', '5'], ['20', '1500'], ['20', '8']]
      .map(([weight, reps]) => ({ weight, reps, done: false }))
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets }],
    })

    sets.forEach((_, index) => useWorkoutStore.getState().toggleSetDone(0, index))

    expect(useWorkoutStore.getState().active?.exercises[0]?.sets.map((set) => set.done))
      .toEqual([false, false, false, false, true])
  })

  it('caps completed sets per exercise and exercises per session', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: Array.from({ length: 20 }, (_, index) => ({
        exerciseId: `exercise-${index}`,
        exerciseSource: 'global' as const,
        name: `Exercise ${index}`,
        sets: Array.from({ length: 21 }, () => ({ weight: '20', reps: '8', done: false })),
      })),
    })

    for (let index = 0; index < 21; index += 1) useWorkoutStore.getState().toggleSetDone(0, index)
    useWorkoutStore.getState().addExercise('one-more', 'One more', 'global')

    expect(useWorkoutStore.getState().active?.exercises[0]?.sets.filter((set) => set.done)).toHaveLength(20)
    expect(useWorkoutStore.getState().active?.exercises).toHaveLength(20)
  })

  it('normalizes invalid completed sets when restoring a session', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ weight: '80', reps: '0', done: true }],
        },
      ],
    })

    expect(useWorkoutStore.getState().active?.exercises[0]?.sets[0]?.done).toBe(false)
  })
})

describe('workoutStore client IDs', () => {
  beforeEach(() => {
    useWorkoutStore.setState({ active: null })
  })

  it('keeps row ids when the same session is refreshed from the server, so inputs keep focus', () => {
    const doc = (reps: string, sessionId = 'session-1') => ({
      sessionId,
      startedAt: 1,
      exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global' as const, name: 'Bench Press', sets: [{ weight: '80', reps, done: false }] }],
    })
    useWorkoutStore.getState().hydrateFromDoc(doc('5'))
    const first = useWorkoutStore.getState().active!.exercises[0]
    useWorkoutStore.getState().hydrateFromDoc(doc('6'))
    const refreshed = useWorkoutStore.getState().active!.exercises[0]
    expect(refreshed.clientId).toBe(first.clientId)
    expect(refreshed.sets[0].clientId).toBe(first.sets[0].clientId)
    expect(refreshed.sets[0].reps).toBe('6')

    useWorkoutStore.getState().hydrateFromDoc(doc('6', 'session-2'))
    expect(useWorkoutStore.getState().active!.exercises[0].clientId).not.toBe(first.clientId)
  })

  it('creates client IDs for new exercises and sets', () => {
    const store = useWorkoutStore.getState()
    store.startWorkout()
    useWorkoutStore.getState().addExercise('bench-press', 'Bench Press', 'global')

    const exercise = useWorkoutStore.getState().active?.exercises[0]

    expect(exercise?.clientId).toMatch(/^exercise-/)
    expect(exercise?.sets).toHaveLength(3)
    expect(new Set(exercise?.sets.map((set) => set.clientId)).size).toBe(3)
    expect(exercise?.sets[0]?.clientId).toMatch(/^set-/)
  })

  it('replaces an exercise in its slot and pair with the planned reps, never once a set is logged', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        { exerciseId: 'squat', exerciseSource: 'global', name: 'Squat', sets: [{ weight: '100', reps: '5', done: false }] },
        { exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', group: 'a', sets: [{ weight: '80', reps: '6', done: false }, { weight: '80', reps: '8', done: false }] },
        { exerciseId: 'barbell-row', exerciseSource: 'global', name: 'Barbell Row', group: 'a', sets: [{ weight: '60', reps: '8', done: false }] },
      ],
    })
    const before = useWorkoutStore.getState().active!.exercises[1]!
    useWorkoutStore.getState().replaceExercise(1, 'u1', 'My Press', 'user')
    const replaced = useWorkoutStore.getState().active!.exercises
    expect(replaced.map((exercise) => exercise.exerciseId)).toEqual(['squat', 'u1', 'barbell-row'])
    expect(replaced[1]).toMatchObject({ exerciseSource: 'user', name: 'My Press', group: 'a' })
    expect(replaced[1]!.clientId).not.toBe(before.clientId)
    expect(replaced[1]!.sets.map(({ weight, reps, done }) => [weight, reps, done])).toEqual([['', '6', false], ['', '8', false]])

    useWorkoutStore.getState().toggleSetDone(0, 0)
    const logged = useWorkoutStore.getState().active
    useWorkoutStore.getState().replaceExercise(0, 'front-squat', 'Front Squat', 'global')
    expect(useWorkoutStore.getState().active).toBe(logged)
  })

  it('logs every open set as it stands in one step and leaves no rest to bring back', () => {
    useWorkoutStore.setState({ restTimer: null })
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        { exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: [{ weight: '60', reps: '8', done: false }, { weight: '65', reps: '6', done: false }, { weight: '', reps: '', done: false }] },
      ],
    })
    useWorkoutStore.getState().logOpenSets()
    const { active, restTimer } = useWorkoutStore.getState()
    expect(active!.exercises[0]!.sets.map(({ weight, reps, done }) => [weight, reps, done])).toEqual([['60', '8', true], ['65', '6', true], ['', '', false]])
    expect(restTimer).toBeNull()
  })

  it('assigns one stable session ID when starting and editing a workout', () => {
    const store = useWorkoutStore.getState()
    store.startWorkout()
    const sessionId = useWorkoutStore.getState().active?.sessionId

    expect(sessionId).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/)

    useWorkoutStore.getState().setLabel('Push')
    useWorkoutStore.getState().addExercise('bench-press', 'Bench Press', 'global')
    useWorkoutStore.getState().updateSet(0, 0, 'weight', '80')

    expect(useWorkoutStore.getState().active?.sessionId).toBe(sessionId)
  })

  it('adds missing client IDs when hydrating an active session', () => {
    useWorkoutStore.getState().hydrateFromDoc({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ weight: '80', reps: '5', done: false }],
        },
      ],
    })

    const exercise = useWorkoutStore.getState().active?.exercises[0]

    expect(exercise?.clientId).toMatch(/^exercise-/)
    expect(exercise?.sets[0]?.clientId).toMatch(/^set-/)
  })

  it('keeps remaining set client IDs stable when removing a set', () => {
    const store = useWorkoutStore.getState()
    store.startWorkout()
    useWorkoutStore.getState().addExercise('bench-press', 'Bench Press', 'global')
    useWorkoutStore.getState().addSet(0)

    const secondSetId = useWorkoutStore.getState().active?.exercises[0]?.sets[1]?.clientId

    useWorkoutStore.getState().removeSet(0, 0)

    expect(useWorkoutStore.getState().active?.exercises[0]?.sets[0]?.clientId).toBe(secondSetId)
  })

  it('strips client IDs before persistence', () => {
    const clean = stripWorkoutClientIds({
      sessionId: 'session-1',
      startedAt: 1,
      exercises: [
        {
          clientId: 'exercise-local',
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ clientId: 'set-local', weight: '80', reps: '5', done: true }],
        },
      ],
    })

    expect(clean.exercises[0]).not.toHaveProperty('clientId')
    expect(clean.exercises[0]?.sets[0]).not.toHaveProperty('clientId')
  })
})
