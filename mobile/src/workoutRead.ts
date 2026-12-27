import type { WorkoutMutationState } from '../../src/shared/workoutMutation'
import { parseSavedWorkout, type SavedWorkout } from './history'
import { forgetReads, readGeneration } from './scopedRead'

// The API can confirm edits while the native Firestore client is still serving an older local copy.
const changes = new Map<string, { uid: string; generation: number; revision: number; workout: SavedWorkout | null }>()

export function forgetWorkoutChanges() {
  changes.clear()
}

export function confirmWorkoutChange(uid: string, id: string, state: WorkoutMutationState) {
  const operation = state.operation
  if (!operation || operation.status === 'superseded') return
  const previous = changes.get(id)
  if (previous?.uid === uid && previous.revision > operation.revision) return
  forgetReads()
  changes.set(id, { uid, generation: readGeneration(), revision: operation.revision, workout: state.workout })
}

export function workoutReader(uid: string) {
  const since = readGeneration()
  return (id: string, raw: unknown, fromCache: boolean): SavedWorkout | null => {
    const saved = raw === undefined ? null : parseSavedWorkout(id, uid, raw)
    const change = changes.get(id)
    if (!change || change.uid !== uid) return saved
    if (!fromCache && since >= change.generation) {
      changes.delete(id)
      return saved
    }
    return change.workout && { ...saved, ...change.workout }
  }
}
