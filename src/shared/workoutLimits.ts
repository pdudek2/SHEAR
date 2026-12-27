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
