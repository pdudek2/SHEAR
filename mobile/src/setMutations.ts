import type { ActiveWorkout, WorkoutExercise, WorkoutSet } from './session'
import { createLocalId } from './session'
import { clampSetValue, completedSetError, isValidCompletedSet, logOpenSets as logOpenSetsOf, MAX_DONE_SETS_PER_EXERCISE, MAX_SESSION_EXERCISES } from '../../src/shared/workoutLimits'
import { NEW_EXERCISE_SETS, prefillSets as prefillSetsOf, prefillWeights as prefillWeightsOf } from '../../src/shared/setInput'
import { applyCorrection, applyOverload as applyOverloadToSets, carryLoggedWeight, startCorrection, type WeightCorrection } from '../../src/shared/nextSessionRecommendation'

export { MAX_SESSION_EXERCISES }

export type SetField = 'weight' | 'reps'

function updateTarget(
  session: ActiveWorkout,
  exerciseId: string,
  setId: string,
  update: (set: WorkoutSet) => WorkoutSet,
): ActiveWorkout {
  return {
    ...session,
    exercises: session.exercises.map((exercise) => exercise.clientId === exerciseId
      ? { ...exercise, sets: exercise.sets.map((set) => set.clientId === setId ? update(set) : set) }
      : exercise),
  }
}

// A weight correction of a logged set, started on the session before the edit; the caller keeps it while that set is edited.
export function startWeightCorrection(session: ActiveWorkout, exerciseId: string, setId: string): WeightCorrection | null {
  const exercise = session.exercises.find((candidate) => candidate.clientId === exerciseId)
  const index = exercise?.sets.findIndex((set) => set.clientId === setId) ?? -1
  return exercise && index >= 0 ? startCorrection(exercise.sets, index) : null
}

export function applyWeightCorrection(session: ActiveWorkout, exerciseId: string, setId: string, correction: WeightCorrection): { session: ActiveWorkout; correction: WeightCorrection } {
  let next = correction
  const exercises = session.exercises.map((exercise) => {
    const index = exercise.clientId === exerciseId ? exercise.sets.findIndex((set) => set.clientId === setId) : -1
    if (index < 0) return exercise
    const applied = applyCorrection(exercise.sets, index, correction)
    next = applied.correction
    return applied.sets === exercise.sets ? exercise : { ...exercise, sets: applied.sets }
  })
  return { session: { ...session, exercises }, correction: next }
}

export function updateSetValue(
  session: ActiveWorkout,
  exerciseId: string,
  setId: string,
  field: SetField,
  value: string,
): ActiveWorkout {
  return updateTarget(session, exerciseId, setId, (set) => {
    const edited = { ...set, [field]: value }
    return settleDone(edited, edited.done && isValidCompletedSet(edited))
  })
}

export function applyOverload(session: ActiveWorkout, exerciseId: string, values: { weight?: number; reps?: number }): ActiveWorkout {
  return {
    ...session,
    exercises: session.exercises.map((exercise) => exercise.clientId === exerciseId
      ? { ...exercise, sets: applyOverloadToSets(exercise.sets, values) }
      : exercise),
  }
}

function editSets(session: ActiveWorkout, exerciseId: string, edit: (sets: WorkoutSet[]) => WorkoutSet[]): ActiveWorkout {
  return {
    ...session,
    exercises: session.exercises.map((exercise) => exercise.clientId === exerciseId ? { ...exercise, sets: edit(exercise.sets) } : exercise),
  }
}

export const prefillSets = (session: ActiveWorkout, exerciseId: string, weightKg: number, reps: number): ActiveWorkout => (
  editSets(session, exerciseId, (sets) => prefillSetsOf(sets, weightKg, reps))
)

export const prefillWeights = (session: ActiveWorkout, exerciseId: string, weightKg: number): ActiveWorkout => (
  editSets(session, exerciseId, (sets) => prefillWeightsOf(sets, weightKg))
)

export const logOpenSets = (session: ActiveWorkout, now: number): ActiveWorkout => ({
  ...session,
  exercises: session.exercises.map((exercise) => ({ ...exercise, sets: logOpenSetsOf(exercise.sets, now) })),
})

function adjustedValue(value: string, field: SetField, delta: number): string {
  const parsed = field === 'weight' ? Number.parseFloat(value) : Number.parseInt(value, 10)
  const adjusted = clampSetValue((Number.isFinite(parsed) ? parsed : 0) + delta, field)
  const rounded = field === 'weight' ? Math.round(adjusted * 10_000) / 10_000 : Math.round(adjusted)
  return String(rounded)
}

export function adjustSetValue(
  session: ActiveWorkout,
  exerciseId: string,
  setId: string,
  field: SetField,
  delta: number,
): ActiveWorkout {
  return updateTarget(session, exerciseId, setId, (set) => {
    const adjusted = { ...set, [field]: adjustedValue(set[field], field, delta) }
    return settleDone(adjusted, adjusted.done && isValidCompletedSet(adjusted))
  })
}

export function setDoneError(session: ActiveWorkout, exerciseId: string, setId: string): string | null {
  const exercise = session.exercises.find((candidate) => candidate.clientId === exerciseId)
  const set = exercise?.sets.find((candidate) => candidate.clientId === setId)
  if (!exercise || !set || set.done) return null
  return completedSetError(set, exercise.sets.filter((candidate) => candidate.done).length)
}

export function setSetDone(
  session: ActiveWorkout,
  exerciseId: string,
  setId: string,
  done: boolean,
): ActiveWorkout {
  const exercise = session.exercises.find((candidate) => candidate.clientId === exerciseId)
  const completed = exercise?.sets.filter((set) => set.done && set.clientId !== setId).length ?? 0
  const wasDone = exercise?.sets.find((set) => set.clientId === setId)?.done
  const next = updateTarget(session, exerciseId, setId, (set) => {
    const settled = settleDone(set, done && completed < MAX_DONE_SETS_PER_EXERCISE && isValidCompletedSet(set))
    return settled.done && !set.done ? { ...settled, completedAt: Date.now() } : settled
  })
  if (!done || wasDone) return next
  return {
    ...next,
    exercises: next.exercises.map((candidate) => {
      const logged = candidate.clientId === exerciseId ? candidate.sets.find((set) => set.clientId === setId) : undefined
      return logged ? { ...candidate, sets: carryLoggedWeight(candidate.sets, logged, candidate) } : candidate
    }),
  }
}

// Device time the set was marked done; present only while it is done.
function settleDone(set: WorkoutSet, done: boolean): WorkoutSet {
  if (done) return { ...set, done }
  const rest = { ...set }
  delete rest.completedAt
  return { ...rest, done }
}

export function addSet(session: ActiveWorkout, exerciseId: string): ActiveWorkout {
  return {
    ...session,
    exercises: session.exercises.map((exercise): WorkoutExercise => {
      if (exercise.clientId !== exerciseId) return exercise
      const last = exercise.sets.at(-1)
      return {
        ...exercise,
        sets: [...exercise.sets, {
          clientId: createLocalId('set'),
          weight: last && (last.weight || last.reps) ? last.weight : '',
          reps: last && (last.weight || last.reps) ? last.reps : '',
          done: false,
        }],
      }
    }),
  }
}

export function addExercise(
  session: ActiveWorkout,
  exercise: Pick<WorkoutExercise, 'clientId' | 'exerciseId' | 'exerciseSource' | 'name'>,
): ActiveWorkout {
  if (session.exercises.length >= MAX_SESSION_EXERCISES) return session
  return {
    ...session,
    exercises: [...session.exercises, {
      ...exercise,
      sets: Array.from({ length: NEW_EXERCISE_SETS }, () => ({ clientId: createLocalId('set'), weight: '', reps: '', done: false })),
    }],
  }
}

// Same slot, pair and set count with the planned reps; weights belonged to the old exercise. Logged sets block it.
export function replaceExercise(
  session: ActiveWorkout,
  exerciseId: string,
  replacement: Pick<WorkoutExercise, 'clientId' | 'exerciseId' | 'exerciseSource' | 'name'>,
): ActiveWorkout {
  const old = session.exercises.find((exercise) => exercise.clientId === exerciseId)
  if (!old || old.sets.some((set) => set.done)) return session
  return {
    ...session,
    exercises: session.exercises.map((exercise): WorkoutExercise => exercise !== old ? exercise : {
      ...(old.group ? { group: old.group } : {}),
      ...replacement,
      sets: old.sets.map((set) => ({ clientId: createLocalId('set'), weight: '', reps: set.reps, done: false })),
    }),
  }
}

export function removeExercise(session: ActiveWorkout, exerciseId: string): ActiveWorkout {
  return { ...session, exercises: session.exercises.filter((exercise) => exercise.clientId !== exerciseId) }
}

export { cutRest } from '../../src/shared/sessionCut'

export function setLabel(session: ActiveWorkout, label: string): ActiveWorkout {
  const next: ActiveWorkout = { ...session, label: label.trim() }
  if (!next.label) delete next.label
  return next
}

export function exerciseHasEnteredSets(exercise: WorkoutExercise): boolean {
  return exercise.sets.some((set) => set.done || set.weight.trim() !== '' || set.reps.trim() !== '')
}

export function removeSet(session: ActiveWorkout, exerciseId: string, setId: string): ActiveWorkout {
  return {
    ...session,
    exercises: session.exercises.map((exercise) => exercise.clientId === exerciseId
      ? { ...exercise, sets: exercise.sets.filter((set) => set.clientId !== setId) }
      : exercise),
  }
}
