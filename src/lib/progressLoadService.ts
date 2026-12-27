import type { ProgressFreshness } from '../shared/progress'
import {
  getProgressSessions,
  getLatestProgressRecord,
  type ProgressRecordsResult,
  type ProgressSessionsResult,
} from './progressService'
import { getFirstWorkoutAt, getRecentWorkoutPage, retryPendingMaterializations, type WorkoutSummary } from './workoutService'

export type ProgressDatasetResult<T> =
  | { status: 'success'; value: T }
  | { status: 'error'; error: unknown }

export interface ProgressLoadResult {
  sessions: ProgressDatasetResult<ProgressSessionsResult>
  records: ProgressDatasetResult<ProgressRecordsResult>
  firstWorkoutAt: number | null
  // The latest workouts, the list Train counts its week from; null when the read failed.
  recentWorkouts: WorkoutSummary[] | null
  freshness: ProgressFreshness
  fetchedAt: number
}

function toDatasetResult<T>(result: PromiseSettledResult<T>): ProgressDatasetResult<T> {
  return result.status === 'fulfilled'
    ? { status: 'success', value: result.value }
    : { status: 'error', error: result.reason }
}

export async function loadProgressData(
  uid: string,
  rangeDays: number,
  signal: AbortSignal,
  now = Date.now(),
): Promise<ProgressLoadResult> {
  signal.throwIfAborted()
  let freshness: ProgressFreshness = 'fresh'
  let recentWorkouts: WorkoutSummary[] | null = null
  let firstWorkoutAt: number | null | undefined

  try {
    const recent = await getRecentWorkoutPage(uid, 50)
    recentWorkouts = recent.workouts
    if (!recent.confirmed) freshness = 'uncertain'
    else if (!signal.aborted) {
      firstWorkoutAt = recent.firstWorkoutAt
      const retry = await retryPendingMaterializations(recentWorkouts)
      if (retry.failed > 0) freshness = 'uncertain'
    }
  } catch {
    freshness = 'uncertain'
  }

  signal.throwIfAborted()
  const [sessionsResult, recordsResult, firstResult] = await Promise.allSettled([
    getProgressSessions(uid, now - 2 * rangeDays * 86_400_000, signal),
    getLatestProgressRecord(uid),
    firstWorkoutAt === undefined ? getFirstWorkoutAt(uid, 'finishedAt') : firstWorkoutAt,
  ])

  signal.throwIfAborted()
  if (freshness === 'fresh' && firstResult.status === 'rejected') freshness = 'missing-start'
  return {
    sessions: toDatasetResult(sessionsResult),
    records: toDatasetResult(recordsResult),
    firstWorkoutAt: firstResult.status === 'fulfilled' ? firstResult.value : null,
    recentWorkouts,
    freshness,
    fetchedAt: now,
  }
}
