import { isAssistedExercise } from './assistance'

// The finish endpoint rejects a workout outside these limits and Firestore rules cap the active session at
// MAX_SESSION_EXERCISES, so both clients check them before a set counts as done.
export const MAX_SESSION_EXERCISES = 20
export const MAX_DONE_SETS_PER_EXERCISE = 20
export const MAX_SET_WEIGHT_KG = 2_000
export const MAX_SET_REPS = 1_000

export function isValidCompletedSet(set: { weight: string; reps: string }): boolean {
  const weight = Number(set.weight)
  const reps = Number(set.reps)
  return Number.isFinite(weight) && weight >= 0 && weight <= MAX_SET_WEIGHT_KG
    && Number.isInteger(reps) && reps >= 1 && reps <= MAX_SET_REPS
}

export function completedSetError(set: { weight: string; reps: string }, otherDoneSets: number): string | null {
  if (!isValidCompletedSet(set)) {
    return isValidCompletedSet({ ...set, weight: '0' })
      ? 'Weight cannot be negative or above 2000 kg (4409 lbs).'
      : `Enter whole reps from 1 to ${MAX_SET_REPS} before marking this set as complete.`
  }
  return otherDoneSets >= MAX_DONE_SETS_PER_EXERCISE ? `An exercise can hold up to ${MAX_DONE_SETS_PER_EXERCISE} completed sets.` : null
}

const LOADED = new Set(['barbell', 'dumbbell', 'machine', 'cable', 'kettlebell'])

// A loaded exercise logged without weight is asked about, not refused: lunges, step-ups and calf raises are often
// done unloaded, and a custom exercise defaults to barbell. Cardio machines log time, not weight.
export function needsWeightConfirm(
  set: { weight: string },
  exercise: { exerciseId: string; exerciseSource?: 'global' | 'user'; equipment?: string; category?: string },
): boolean {
  if (!exercise.equipment || !LOADED.has(exercise.equipment) || exercise.category === 'cardio' || isAssistedExercise(exercise.exerciseId, exercise.exerciseSource)) return false
  const weight = Number.parseFloat(set.weight)
  return !(weight > 0)
}

// Steppers stop at the limits a set can be logged with.
export const clampSetValue = (value: number, field: 'weight' | 'reps'): number => Math.min(field === 'weight' ? MAX_SET_WEIGHT_KG : MAX_SET_REPS, Math.max(0, value))

type OpenSet = { weight: string; reps: string; done: boolean; completedAt?: number }

// Finish with nothing logged can log the open sets as they stand: no weight carried between them, and the cap holds.
export function logOpenSets<T extends OpenSet>(sets: T[], now: number): T[] {
  let done = sets.filter((set) => set.done).length
  return sets.map((set) => {
    if (set.done || done >= MAX_DONE_SETS_PER_EXERCISE || !isValidCompletedSet(set)) return set
    done += 1
    return { ...set, done: true, completedAt: now }
  })
}

export const loggableSetCount = (exercises: readonly { sets: OpenSet[] }[]): number => exercises.reduce((sum, { sets }) => (
  sum + logOpenSets(sets, 0).filter((set) => set.done).length - sets.filter((set) => set.done).length
), 0)

// Log all asks the single set's weight question once: the first set it would log with no weight on a loaded exercise.
export function firstUnweightedOpenSet<E extends { exerciseId: string; exerciseSource?: 'global' | 'user'; sets: OpenSet[] }>(
  exercises: readonly E[],
  metaOf: (exercise: E) => { equipment?: string; category?: string },
): { exerciseIndex: number; setIndex: number } | null {
  for (const [exerciseIndex, exercise] of exercises.entries()) {
    const logged = logOpenSets(exercise.sets, 0)
    const setIndex = logged.findIndex((set, index) => set.done && !exercise.sets[index]!.done && needsWeightConfirm(set, { exerciseId: exercise.exerciseId, exerciseSource: exercise.exerciseSource, ...metaOf(exercise) }))
    if (setIndex >= 0) return { exerciseIndex, setIndex }
  }
  return null
}
