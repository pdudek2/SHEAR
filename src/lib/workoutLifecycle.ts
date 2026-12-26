import type { ActiveWorkout } from '../store/workoutStore'
import { clearWorkoutClosureIntent } from './workoutClosureIntent'
import {
  discardWorkoutSession,
  WorkoutClosureError,
  type DiscardWorkoutResult,
  type FinalizeWorkoutResult,
} from './workoutClosureService'
import { canCreateStaleReplacement } from './activeSessionSyncPolicy'

export interface ClosureUnconfirmedResult {
  status: 'closure_unconfirmed'
  error: WorkoutClosureError
}

// The caller has already stored the intent; nothing here may fail between that and the request.
interface ClosureDependencies {
  uid: string
  storage?: Storage
  clearConfirmed(): void | Promise<void>
}

interface FinishWorkoutDependencies extends ClosureDependencies {
  request(): Promise<FinalizeWorkoutResult>
}
interface DiscardWorkoutDependencies extends ClosureDependencies {
  session: ActiveWorkout
  sessionRevision: string | null
  request?(): Promise<DiscardWorkoutResult>
}

interface DiscardStaleSessionDependencies extends DiscardWorkoutDependencies {
  startReplacement(): ActiveWorkout | null
  persistReplacement(workout: ActiveWorkout): Promise<void>
}

export async function finishWorkoutLifecycle(
  dependencies: FinishWorkoutDependencies,
): Promise<FinalizeWorkoutResult | ClosureUnconfirmedResult> {
  return runClosure(dependencies, dependencies.request)
}

export async function discardWorkoutLifecycle(
  dependencies: DiscardWorkoutDependencies,
): Promise<DiscardWorkoutResult | ClosureUnconfirmedResult> {
  return runClosure(
    dependencies,
    dependencies.request ?? (() => discardWorkoutSession(dependencies.session.sessionId, dependencies.sessionRevision)),
  )
}

export async function discardStaleSessionLifecycle(
  dependencies: DiscardStaleSessionDependencies,
): Promise<(DiscardWorkoutResult & { replacement: ActiveWorkout | null }) | (ClosureUnconfirmedResult & { replacement: null })> {
  const result = await discardWorkoutLifecycle(dependencies)
  if (!canCreateStaleReplacement(result)) return { ...result, replacement: null }

  const replacement = dependencies.startReplacement()
  if (replacement) await dependencies.persistReplacement(replacement)
  return { ...result, replacement }
}

async function runClosure<T>(
  dependencies: ClosureDependencies,
  request: () => Promise<T>,
): Promise<T | ClosureUnconfirmedResult> {
  let result: T
  try {
    result = await request()
  } catch (error) {
    if (error instanceof WorkoutClosureError && error.kind === 'ambiguous') {
      return { status: 'closure_unconfirmed', error }
    }
    throw error
  }

  await dependencies.clearConfirmed()
  clearWorkoutClosureIntent(dependencies.uid, dependencies.storage)
  return result
}
