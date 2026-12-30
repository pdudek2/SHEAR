import { beforeEach, describe, expect, it } from 'vitest'
import { useAuthStore } from './authStore'
import { useDashboardStore } from './dashboardStore'
import type { WorkoutSummary } from '../lib/workoutService'

const workout = (id: string, sets: number) => ({ id, startedAt: 1, exercises: [{ sets: Array.from({ length: sets }, () => ({ weight: 60, reps: 8 })) }] }) as unknown as WorkoutSummary

describe('dashboard snapshot after an edit or delete elsewhere', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { uid: 'u1' } } as never)
    useDashboardStore.getState().clearSnapshot()
    useDashboardStore.getState().setSnapshot('u1', { workouts: [workout('a', 3), workout('b', 2)], streak: 1 })
  })

  it('replaces an edited workout and drops a deleted one, only for the snapshot owner', () => {
    useDashboardStore.getState().patchWorkout('u1', 'a', workout('a', 1))
    expect(useDashboardStore.getState().workouts.map((item) => [item.id, item.exercises[0]!.sets.length])).toEqual([['a', 1], ['b', 2]])
    useDashboardStore.getState().patchWorkout('u2', 'b', null)
    expect(useDashboardStore.getState().workouts).toHaveLength(2)
    useDashboardStore.getState().patchWorkout('u1', 'a', null)
    expect(useDashboardStore.getState().workouts.map((item) => item.id)).toEqual(['b'])

    // A workout finished since the last read joins on top; an older one the snapshot never held stays out.
    useDashboardStore.getState().patchWorkout('u1', 'old', { ...workout('old', 1), startedAt: 0 })
    useDashboardStore.getState().patchWorkout('u1', 'new', { ...workout('new', 1), startedAt: 2 })
    expect(useDashboardStore.getState().workouts.map((item) => item.id)).toEqual(['new', 'b'])
  })

  it('scopes warm caches to the active account and invalidates workout-derived caches on patch or clear', () => {
    const store = useDashboardStore.getState()
    store.setDayHistory('u1', 'day-0', new Map([['global:bench', { bestSetWeight: 80, bestSetReps: 8 }]]))
    store.setHistory('u1', { workouts: [workout('a', 3)], truncated: false })
    store.setProgress('u1', {
      day: '2026-12-27',
      snapshot: { rangeDays: 90, sessions: [], omittedAt: null, firstWorkoutAt: null, records: [], fetchedAt: 10 },
      recent: null,
    })
    store.setLibraryState({ uid: 'u1', key: 'k1', query: 'hip', category: 'all', equipment: 'all', tab: 'All', y: 2651 })

    store.setDayHistory('u2', 'day-0', new Map())
    store.setHistory('u2', { workouts: [], truncated: false })
    expect(useDashboardStore.getState().dayHistory?.uid).toBe('u1')
    expect(useDashboardStore.getState().history?.uid).toBe('u1')

    store.patchWorkout('u1', 'a', null)
    expect(useDashboardStore.getState().history?.workouts).toEqual([])
    expect(useDashboardStore.getState().dayHistory).toBeNull()
    expect(useDashboardStore.getState().progress).toBeNull()
    expect(useDashboardStore.getState().libraryState?.y).toBe(2651)

    store.clearSnapshot()
    expect(useDashboardStore.getState().history).toBeNull()
    expect(useDashboardStore.getState().libraryState).toBeNull()
  })

  it('rejects stale in-flight cache writes whose epoch was invalidated during the read', () => {
    const startResultsEpoch = useDashboardStore.getState().resultsEpoch
    const startPlansEpoch = useDashboardStore.getState().plansEpoch

    useDashboardStore.getState().invalidateWorkoutResults('u1')
    useDashboardStore.getState().clearPlans('u1')

    useDashboardStore.getState().setHistory('u1', { workouts: [workout('stale', 2)], truncated: false }, startResultsEpoch)
    useDashboardStore.getState().setDayHistory('u1', 'day-0', new Map([['global:bench', { bestSetWeight: 60, bestSetReps: 8 }]]), startResultsEpoch)
    useDashboardStore.getState().setProgress('u1', {
      day: '2026-12-27',
      snapshot: { rangeDays: 90, sessions: [], omittedAt: null, firstWorkoutAt: null, records: [], fetchedAt: 1 },
      recent: null,
    }, startResultsEpoch)
    useDashboardStore.getState().setPlans('u1', [{ id: 'stale-plan' } as never], startPlansEpoch)

    expect(useDashboardStore.getState().history).toBeNull()
    expect(useDashboardStore.getState().dayHistory).toBeNull()
    expect(useDashboardStore.getState().progress).toBeNull()
    expect(useDashboardStore.getState().plans).toBeNull()
  })

  it('preserves confirmed Progress on a confirmed identical read of a materialized workout in progress.recent, and invalidates on any difference or unsafe case', () => {
    const fullWorkout = (overrides: Partial<WorkoutSummary> = {}): WorkoutSummary => ({
      id: 'orbit-17',
      startedAt: 1000,
      finishedAt: 3600,
      materialized: true,
      templateId: 'tpl-1',
      planDayId: 'day-1',
      label: 'Orbit 17',
      exercises: [{
        exerciseId: 'squat',
        exerciseSource: 'global',
        name: 'Squat',
        group: 'A',
        sets: [{ weight: 100, reps: 5, completedAt: 1500 }],
      }],
      compression: {
        v: 1,
        budgetMin: 45,
        mode: 'compressed',
        shortRest: false,
        estimateMin: 42,
        fullEstimateMin: 60,
        factor: 1,
        samples: 3,
        calibration: 'user',
        readiness: 'mid',
        exercises: [{ dayExerciseIndex: 0, exerciseId: 'squat', exerciseSource: 'global', plannedSets: 4, sets: 3 }],
      },
      ...overrides,
    })

    const seed = (known: WorkoutSummary, recentWorkouts: WorkoutSummary[] | null = [known]) => {
      useAuthStore.setState({ user: { uid: 'u1' } } as never)
      useDashboardStore.getState().clearSnapshot()
      const store = useDashboardStore.getState()
      store.setSnapshot('u1', { workouts: [known], streak: 1 })
      store.setHistory('u1', { workouts: [known], truncated: false })
      store.setDayHistory('u1', 'day-0', new Map([['global:squat', { bestSetWeight: 100, bestSetReps: 5 }]]))
      store.setProgress('u1', {
        day: '2026-12-27',
        snapshot: { rangeDays: 90, sessions: [], omittedAt: null, firstWorkoutAt: 1000, records: [], fetchedAt: 4000 },
        recent: recentWorkouts ? { workouts: recentWorkouts, at: 4000, firstWorkoutAt: 1000 } : null,
      })
      return useDashboardStore.getState().resultsEpoch
    }

    const baseline = fullWorkout()
    seed(baseline)
    useDashboardStore.setState({ progress: null, history: null })
    useDashboardStore.getState().patchWorkout('u1', 'orbit-17', fullWorkout(), { confirmedRead: true })
    expect(useDashboardStore.getState().dayHistory).not.toBeNull()
    useDashboardStore.getState().patchWorkout('u1', 'orbit-17', fullWorkout({ label: 'Updated' }), { confirmedRead: true })
    expect(useDashboardStore.getState().dayHistory).toBeNull()

    const epochBefore = seed(baseline)
    useDashboardStore.getState().patchWorkout('u1', 'orbit-17', fullWorkout(), { confirmedRead: true })
    expect(useDashboardStore.getState().progress).not.toBeNull()
    expect(useDashboardStore.getState().dayHistory).not.toBeNull()
    expect(useDashboardStore.getState().resultsEpoch).toBe(epochBefore)

    useDashboardStore.getState().patchWorkout('u1', 'orbit-17', fullWorkout())
    expect(useDashboardStore.getState().progress).toBeNull()

    const invalidatingCases: Array<{ name: string; known?: WorkoutSummary; recent?: WorkoutSummary[] | null; next: WorkoutSummary | null }> = [
      { name: 'weight changed', next: fullWorkout({ exercises: [{ ...baseline.exercises[0]!, sets: [{ weight: 102.5, reps: 5, completedAt: 1500 }] }] }) },
      { name: 'reps changed', next: fullWorkout({ exercises: [{ ...baseline.exercises[0]!, sets: [{ weight: 100, reps: 6, completedAt: 1500 }] }] }) },
      { name: 'completedAt changed', next: fullWorkout({ exercises: [{ ...baseline.exercises[0]!, sets: [{ weight: 100, reps: 5, completedAt: 1600 }] }] }) },
      { name: 'exercise group changed', next: fullWorkout({ exercises: [{ ...baseline.exercises[0]!, group: 'B' }] }) },
      { name: 'exerciseSource changed', next: fullWorkout({ exercises: [{ ...baseline.exercises[0]!, exerciseSource: 'user' }] }) },
      { name: 'label changed', next: fullWorkout({ label: 'Orbit 17 edited' }) },
      { name: 'finishedAt changed', next: fullWorkout({ finishedAt: 3700 }) },
      { name: 'compression changed', next: fullWorkout({ compression: { ...baseline.compression!, budgetMin: 30 } }) },
      { name: 'next unmaterialized', next: fullWorkout({ materialized: false }) },
      { name: 'known unmaterialized', known: fullWorkout({ materialized: false }), next: fullWorkout({ materialized: true }) },
      { name: 'not in progress.recent (older workout)', recent: [fullWorkout({ id: 'newer-1', startedAt: 2000 })], next: fullWorkout() },
      { name: 'progress.recent is null', recent: null, next: fullWorkout() },
      { name: 'deleted workout', next: null },
      { name: 'unconfirmed cached read', next: Object.assign(fullWorkout(), { fromCache: true }) },
    ]

    for (const testCase of invalidatingCases) {
      const known = testCase.known ?? baseline
      const startEpoch = seed(known, testCase.recent === undefined ? [known] : testCase.recent)
      useDashboardStore.getState().patchWorkout('u1', 'orbit-17', testCase.next, { confirmedRead: true })
      expect(useDashboardStore.getState().progress, testCase.name).toBeNull()
      expect(useDashboardStore.getState().resultsEpoch, testCase.name).toBe(startEpoch + 1)
    }

    seed(baseline)
    useDashboardStore.getState().setHistory('u1', { workouts: [fullWorkout({ label: 'Stale label' })], truncated: false })
    useDashboardStore.getState().patchWorkout('u1', 'orbit-17', fullWorkout(), { confirmedRead: true })
    expect(useDashboardStore.getState().progress).toBeNull()
    expect(useDashboardStore.getState().history?.workouts[0]?.label).toBe('Orbit 17')

    // Today's copy counts too, but its shorter list may simply not reach back to this workout.
    seed(baseline)
    useDashboardStore.getState().setSnapshot('u1', { workouts: [fullWorkout({ label: 'Stale label' })], streak: 1 })
    useDashboardStore.getState().patchWorkout('u1', 'orbit-17', fullWorkout(), { confirmedRead: true })
    expect(useDashboardStore.getState().progress).toBeNull()
    expect(useDashboardStore.getState().workouts[0]?.label).toBe('Orbit 17')

    for (const [startedAt, kept] of [[2000, true], [500, false]] as const) {
      seed(baseline)
      useDashboardStore.getState().setSnapshot('u1', { workouts: [fullWorkout({ id: 'other', startedAt })], streak: 1 })
      useDashboardStore.getState().patchWorkout('u1', 'orbit-17', fullWorkout(), { confirmedRead: true })
      expect(useDashboardStore.getState().progress !== null).toBe(kept)
    }

    seed(baseline)
    useAuthStore.setState({ user: { uid: 'u2' } } as never)
    useDashboardStore.getState().patchWorkout('u1', 'orbit-17', fullWorkout(), { confirmedRead: true })
    expect(useDashboardStore.getState().progress).toBeNull()
  })
})
