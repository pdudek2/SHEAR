import { sessionDetails, progressDay, progressExtras, type ProgressFreshness, type ProgressRecordsResult, type ProgressSessionLite, type ProgressSessionsResult, type RecordSummary } from '../../src/shared/progress'
import { recallRead, rememberRead } from './scopedRead'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid progress document.')
  return value as Record<string, unknown>
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid progress text.')
  return value
}

function exerciseName(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function source(value: unknown): 'global' | 'user' {
  if (value !== 'global' && value !== 'user') throw new Error('Invalid progress exercise source.')
  return value
}

function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Invalid progress number.')
  return value
}

export function parseProgressSession(id: string, uid: string, raw: unknown): ProgressSessionLite {
  const data = object(raw)
  if (data.userId !== uid) throw new Error('Progress session belongs to another account.')
  if (!Array.isArray(data.muscleGroups) || !data.muscleGroups.every((group) => typeof group === 'string')) throw new Error('Invalid progress muscle groups.')
  const exerciseId = text(data.exerciseId)
  const exerciseSource = source(data.exerciseSource)
  return {
    id, workoutId: text(data.workoutId), exerciseId, exerciseSource,
    finishedAt: number(data.finishedAt), totalVolume: number(data.totalVolume), totalSets: number(data.totalSets),
    bestSetWeight: number(data.bestSetWeight), exerciseName: exerciseName(data.exerciseName), muscleGroups: data.muscleGroups,
    ...sessionDetails(data),
    ...progressExtras(data, exerciseId, exerciseSource),
  }
}

export function parseProgressRecord(id: string, uid: string, raw: unknown): RecordSummary {
  const data = object(raw)
  if (data.userId !== uid) throw new Error('Progress record belongs to another account.')
  return {
    id, exerciseId: text(data.exerciseId), exerciseSource: source(data.exerciseSource), exerciseName: exerciseName(data.exerciseName),
    maxWeight: number(data.maxWeight), maxReps: number(data.maxReps), bestVolume: number(data.bestVolume),
    totalSessions: number(data.totalSessions), lastPerformedAt: number(data.lastPerformedAt),
  }
}

export function compareProgressRecords(a: RecordSummary, b: RecordSummary): number {
  return b.maxWeight - a.maxWeight || b.bestVolume - a.bestVolume || b.maxReps - a.maxReps
    || a.exerciseName.localeCompare(b.exerciseName, 'en-US') || a.id.localeCompare(b.id)
}

export type Dataset<T> = { status: 'success'; value: T } | { status: 'error'; error: unknown }
export type ProgressRead<T> = { data: T; fromCache: boolean }
type RecentWorkout = { id: string; materialized: boolean }
export const RECENT_PROGRESS_LIMIT = 50

export function recentProgressRead<W extends { finishedAt: number }>(page: {
  data: W[]; rawCount: number; metadata: { fromCache: boolean; hasPendingWrites: boolean }
}) {
  const { data, rawCount, metadata } = page
  const fromCache = metadata.fromCache || metadata.hasPendingWrites
  const complete = !fromCache && rawCount < RECENT_PROGRESS_LIMIT && rawCount === data.length
  // The first-workout query uses the same startedAt order in reverse.
  return { data, fromCache, firstWorkoutAt: complete ? data.at(-1)?.finishedAt ?? null : undefined }
}

export interface ProgressLoadResult<W extends RecentWorkout = RecentWorkout> {
  sessions: Dataset<ProgressSessionsResult>
  records: Dataset<ProgressRecordsResult>
  firstWorkoutAt: number | null
  // This week's tiles need both; null when the read failed or the device's copy holds no workouts to show.
  recentWorkouts: W[] | null
  weeklyGoal: number | null
  freshness: ProgressFreshness
  fetchedAt: number
}

export function checkProgressRead(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Progress read cancelled.')
}

export async function loadProgressData<W extends RecentWorkout>(uid: string, rangeDays: number, dependencies: {
  signal?: AbortSignal
  recent: (uid: string) => Promise<ProgressRead<W[]> & { firstWorkoutAt?: number | null }>
  retryMaterialization: (uid: string, workoutId: string) => Promise<void>
  sessions: (uid: string, fromMs: number, signal?: AbortSignal) => Promise<ProgressRead<ProgressSessionsResult>>
  records: (uid: string) => Promise<ProgressRead<ProgressRecordsResult>>
  firstWorkout: (uid: string) => Promise<number | null>
  weeklyGoal: (uid: string) => Promise<number>
}, now = Date.now()): Promise<ProgressLoadResult<W>> {
  const { signal } = dependencies
  checkProgressRead(signal)
  let freshness: ProgressFreshness = 'fresh'
  let recentWorkouts: W[] | null = null
  let firstWorkoutAt: number | null | undefined
  try {
    const recent = await dependencies.recent(uid)
    if (!recent.fromCache || recent.data.length > 0) recentWorkouts = recent.data
    if (recent.fromCache) freshness = 'uncertain'
    else if (!signal?.aborted) {
      firstWorkoutAt = recent.firstWorkoutAt
      const attempts = await Promise.allSettled(recent.data.filter((workout) => !workout.materialized)
        .map((workout) => dependencies.retryMaterialization(uid, workout.id)))
      if (attempts.some((attempt) => attempt.status === 'rejected')) freshness = 'uncertain'
    }
  } catch { freshness = 'uncertain' }
  checkProgressRead(signal)
  const [sessionResult, recordResult, firstResult, goalResult] = await Promise.allSettled([
    dependencies.sessions(uid, now - 2 * rangeDays * 86_400_000, signal), dependencies.records(uid),
    firstWorkoutAt === undefined ? dependencies.firstWorkout(uid) : firstWorkoutAt, dependencies.weeklyGoal(uid),
  ])
  if (goalResult.status === 'rejected') freshness = 'uncertain'
  if (freshness === 'fresh' && firstResult.status === 'rejected') freshness = 'missing-start'
  const dataset = <T>(result: PromiseSettledResult<ProgressRead<T>>): Dataset<T> => result.status === 'rejected'
    ? { status: 'error', error: result.reason }
    : result.value.fromCache ? { status: 'error', error: new Error('Only cached data was available.') }
      : { status: 'success', value: result.value.data }
  return {
    sessions: dataset(sessionResult), records: dataset(recordResult), firstWorkoutAt: firstResult.status === 'fulfilled' ? firstResult.value : null,
    recentWorkouts, weeklyGoal: goalResult.status === 'fulfilled' ? goalResult.value : null,
    freshness, fetchedAt: now,
  }
}

export interface ProgressSnapshot {
  sessions: (ProgressSessionsResult & { rangeDays: number; fetchedAt: number; firstWorkoutAt: number | null }) | null
  records: ProgressRecordsResult | null
  sessionsError: boolean
  recordsError: boolean
  freshness: ProgressFreshness
}

export function mergeProgressSnapshot(previous: ProgressSnapshot | null, result: ProgressLoadResult, rangeDays: number): ProgressSnapshot {
  return {
    sessions: result.sessions.status === 'success' ? { ...result.sessions.value, rangeDays, fetchedAt: result.fetchedAt, firstWorkoutAt: result.firstWorkoutAt } : previous?.sessions ?? null,
    records: result.records.status === 'success' ? result.records.value : previous?.records ?? null,
    sessionsError: result.sessions.status === 'error', recordsError: result.records.status === 'error',
    freshness: result.freshness,
  }
}

export interface ProgressRecent<W = unknown> {
  workouts: W[]
  goal: number
  at: number
  firstWorkoutAt: number | null
}

// The last snapshot per account, so Progress opened again shows it at once; forgotten with the other reads.
export const recallProgress = (uid: string) => recallRead<ProgressSnapshot>(`progress:${uid}`)?.data ?? null
export const rememberProgress = (uid: string, snapshot: ProgressSnapshot, since: number) => rememberRead(`progress:${uid}`, { data: snapshot, fromCache: false }, since)
export function recallProgressRecent<W>(uid: string, now = Date.now()): ProgressRecent<W> | null {
  const saved = recallRead<ProgressRecent<W> | null>(`progress-recent:${uid}`)?.data ?? null
  return saved && progressDay(saved.at) === progressDay(now) ? saved : null
}
export const rememberProgressRecent = <W>(uid: string, recent: ProgressRecent<W> | null, since: number) => rememberRead(`progress-recent:${uid}`, { data: recent, fromCache: false }, since)

export function canReuseProgress(uid: string, snapshot: ProgressSnapshot | null, days: number, now = Date.now()) {
  if (!snapshot?.sessions || snapshot.sessions.rangeDays < days || snapshot.sessionsError || snapshot.recordsError || snapshot.freshness !== 'fresh') return false
  return recallProgress(uid) === snapshot && progressDay(snapshot.sessions.fetchedAt) === progressDay(now)
}

export function startProgressRead<R extends ProgressLoadResult>(load: (signal: AbortSignal) => Promise<R>, publish: (result: R) => void,
  fail: () => void, finish: () => void): () => void {
  const controller = new AbortController()
  const { signal } = controller
  void Promise.resolve().then(() => load(signal))
    .then((result) => { if (!signal.aborted) publish(result) }, () => { if (!signal.aborted) fail() })
    .finally(() => { if (!signal.aborted) finish() })
  return () => controller.abort()
}
