import { isAssistedExercise, leastAssistedSet } from './assistance'

interface MomentSet {
  weight: number
  reps: number
}

interface MomentExercise {
  exerciseId?: string
  exerciseSource?: 'global' | 'user'
  name: string
  sets: MomentSet[]
}

interface MomentWorkout {
  id: string
  startedAt: number
  finishedAt: number
  exercises: MomentExercise[]
}

interface WorkoutRecord extends MomentSet {
  exerciseName: string
  finishedAt: number
  assisted?: true
}

export interface StepSession {
  workoutId: string
  startedAt: number
  bestSetWeight: number
}

const DAY_MS = 86_400_000
const MAX_STEPS = 12
export const STEP_SESSION_LIMIT = 40

export function topSet(exercise: MomentExercise): MomentSet {
  return exercise.sets.reduce((top, set) => (
    set.weight > top.weight || (set.weight === top.weight && set.reps > top.reps) ? set : top
  ))
}

const sameExercise = (a: MomentExercise, b: MomentExercise) => (
  a.exerciseId === b.exerciseId && (a.exerciseSource ?? 'global') === (b.exerciseSource ?? 'global')
)

// Train only compares the last 50 workouts it already loaded, so an older best can be missed.
export function latestRecord(workouts: MomentWorkout[], now: number): WorkoutRecord | null {
  const newestFirst = [...workouts].sort((a, b) => b.startedAt - a.startedAt)
  for (const [index, workout] of newestFirst.entries()) {
    if (now - workout.finishedAt >= DAY_MS) continue
    for (const exercise of workout.exercises) {
      if (!exercise.exerciseId) continue
      const matches = (candidate: MomentExercise) => sameExercise(candidate, exercise)
      const earlier = newestFirst.slice(index + 1).flatMap((other) => other.exercises.filter(matches))
      if (!earlier.length) continue
      if (isAssistedExercise(exercise.exerciseId, exercise.exerciseSource)) {
        const top = leastAssistedSet(workout.exercises.filter(matches).flatMap(({ sets }) => sets))
        const previous = leastAssistedSet(earlier.flatMap(({ sets }) => sets))
        if (top && previous && top.weight < previous.weight) {
          return { exerciseName: exercise.name, ...top, assisted: true, finishedAt: workout.finishedAt }
        }
        continue
      }
      const top = topSet(exercise)
      if (top.weight > Math.max(...earlier.map((candidate) => topSet(candidate).weight))) {
        return { exerciseName: exercise.name, ...top, finishedAt: workout.finishedAt }
      }
    }
  }
  return null
}

export function recordLine(
  record: WorkoutRecord,
  now: Date,
  formatWeight: (kg: number) => string,
) {
  const day = new Date(record.finishedAt).toDateString() === now.toDateString() ? 'today' : 'yesterday'
  const weight = formatWeight(record.weight) + (record.assisted ? ' assist' : '')
  return `New record ${day}: ${record.exerciseName} ${weight} × ${record.reps}`
}

export function mainExercise<T extends MomentExercise>(workout: { exercises: T[] }): T | null {
  return workout.exercises.find((exercise) => (
    exercise.exerciseId && !isAssistedExercise(exercise.exerciseId, exercise.exerciseSource) && topSet(exercise).weight > 0
  )) ?? null
}

export function workoutSteps(workout: MomentWorkout, sessions: StepSession[], { fromCache = false } = {}) {
  if (fromCache) return null
  const exercise = mainExercise(workout)
  if (!exercise) return null
  const top = topSet(exercise)
  const earlier = sessions
    .filter((session) => session.workoutId !== workout.id && session.startedAt < workout.startedAt && session.bestSetWeight > 0)
    .sort((a, b) => a.startedAt - b.startedAt)
  const previous = earlier.at(-1)
  if (!previous) return null

  const shown = earlier.slice(1 - MAX_STEPS).map((session) => ({ key: session.workoutId, weight: session.bestSetWeight }))
  const weights = [...shown.map((step) => step.weight), top.weight]
  const lowest = Math.min(...weights)
  const span = Math.max(...weights) - lowest
  // The floor keeps a small change readable as a step instead of a flat line.
  const height = (weight: number) => (span === 0 ? 0.6 : 0.3 + 0.7 * (weight - lowest) / span)
  const previousBest = Math.max(...earlier.map((session) => session.bestSetWeight))
  // A full page can hide an older, heavier lift.
  const best = sessions.length < STEP_SESSION_LIMIT && top.weight > previousBest

  return {
    exerciseName: exercise.name,
    top,
    best,
    // Stored weights carry up to 4 decimals (lbs converted to kg); subtraction must not print float noise.
    delta: Math.round((top.weight - (best ? previousBest : previous.bestSetWeight)) * 10_000) / 10_000,
    bars: [
      ...shown.map((step) => ({ ...step, height: height(step.weight), current: false })),
      { key: workout.id, weight: top.weight, height: height(top.weight), current: true },
    ],
  }
}

export function stepsNote(steps: { best: boolean, delta: number }, formatWeight: (kg: number) => string) {
  if (steps.best) return `New best, ${formatWeight(steps.delta)} above your previous best`
  if (steps.delta === 0) return 'Same weight as last time'
  return `${formatWeight(Math.abs(steps.delta))} ${steps.delta > 0 ? 'above' : 'below'} last time`
}
