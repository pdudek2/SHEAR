import type { WorkoutMutationGuard, WorkoutMutationState } from '../shared/workoutMutation'
import { partialSessionSets } from '../shared/workoutLimits'
import {
  type QueryDocumentSnapshot,
  type DocumentData,
  type QuerySnapshot,
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
} from 'firebase/firestore'
import type { ExerciseSource } from '../store/workoutStore'
import { auth, db } from './firebase'
import { ApiRejectedError, callAuthedApi } from './authedApi'
import { clearWorkoutDeleteRecovery, readWorkoutDeleteRecovery, writeWorkoutDeleteRecovery } from './workoutDeleteRecovery'
import { confirmedQuery } from './confirmedQuery'
import { readOwnedDocument } from './ownedDocument'
import { parseCompressionRecord, parseGroup, type CompressionRecord } from '../shared/compressionRecord'
import { workoutVolume } from '../shared/progress'

interface WorkoutSetSummary {
  weight: number
  reps: number
  completedAt?: number
}

export interface WorkoutExerciseSummary {
  exerciseId?: string
  exerciseSource?: ExerciseSource
  name: string
  sets: WorkoutSetSummary[]
  group?: string
}

export interface WorkoutSummary {
  sessionSetCount?: number
  id: string
  startedAt: number
  finishedAt: number
  materialized: boolean
  templateId?: string | null
  planDayId?: string | null
  label?: string | null
  exercises: WorkoutExerciseSummary[]
  compression?: CompressionRecord | null
}

export interface WorkoutHistoryResult {
  workouts: WorkoutSummary[]
  truncated: boolean
  fromCache: boolean
}

export interface MaterializationRetryResult {
  attempted: number
  failed: number
}

export interface WorkoutUpdateResult {
  status: 'materialized' | 'projection_pending'
}

export interface WorkoutDeleteResult {
  status: 'deleted' | 'cleanup_pending' | 'unknown'
}

function firstWorkoutDate(doc: QueryDocumentSnapshot<DocumentData> | undefined, field: 'startedAt' | 'finishedAt') {
  if (!doc) return null
  const startedAt = doc.get('startedAt')
  if (typeof startedAt !== 'number' || !Number.isFinite(startedAt) || startedAt < 0) return null
  if (field === 'startedAt') return startedAt
  const finishedAt = doc.get('finishedAt')
  return typeof finishedAt === 'number' && Number.isFinite(finishedAt) && finishedAt >= startedAt ? finishedAt : null
}

export async function getRecentWorkouts(uid: string, count = 20): Promise<WorkoutSummary[]> {
  return (await getRecentWorkoutPage(uid, count)).workouts
}

export async function getRecentWorkoutPage(uid: string, count: number) {
  const q = query(
    collection(db, 'workouts'),
    where('userId', '==', uid),
    orderBy('startedAt', 'desc'),
    limit(count)
  )
  const snap = confirmedQuery(await getDocs(q))
  const confirmed = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites
  return {
    workouts: snap.docs.map((docSnap) => normalizeWorkoutSummary(docSnap.id, docSnap.data())),
    confirmed,
    firstWorkoutAt: confirmed && snap.docs.length < count ? firstWorkoutDate(snap.docs.at(-1), 'finishedAt') : undefined,
  }
}

export async function getFirstWorkoutAt(uid: string, field: 'startedAt' | 'finishedAt'): Promise<number | null> {
  const snap = confirmedQuery(await getDocs(query(collection(db, 'workouts'), where('userId', '==', uid), orderBy('startedAt', 'asc'), limit(1))))
  // Offline, the earliest cached workout need not be the first one.
  if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) throw new Error('The first workout could not be confirmed.')
  return firstWorkoutDate(snap.docs[0], field)
}

export async function getWorkoutHistory(
  uid: string,
  batchSize = 250,
  maxDocs = 2_000,
): Promise<WorkoutHistoryResult> {
  const workouts: WorkoutSummary[] = []
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null
  let fromCache = false
  if (auth.currentUser?.uid !== uid) throw new Error('No active user session.')

  while (workouts.length < maxDocs) {
    const remaining = maxDocs - workouts.length
    // Only the last page needs one more item to distinguish the exact limit from truncation.
    const currentLimit = remaining <= batchSize ? remaining + 1 : batchSize
    const snap: QuerySnapshot<DocumentData> = await getDocs(query(
      collection(db, 'workouts'),
      where('userId', '==', uid),
      orderBy('startedAt', 'desc'),
      ...(lastDoc ? [startAfter(lastDoc)] : []),
      limit(currentLimit),
    ))
    if (auth.currentUser?.uid !== uid) throw new Error('The user account has changed.')
    if (!lastDoc) confirmedQuery(snap)
    fromCache ||= snap.metadata.fromCache
    workouts.push(...snap.docs.slice(0, remaining).map(row => normalizeWorkoutSummary(row.id, row.data())))

    if (snap.docs.length > remaining) return { workouts, truncated: true, fromCache }
    if (snap.docs.length < currentLimit) break
    lastDoc = snap.docs.at(-1) ?? null
    if (!lastDoc) break
  }
  return { workouts, truncated: false, fromCache }
}

export async function getHistoryForCsv(uid: string) {
  const history = await getWorkoutHistory(uid, 250, 20_000)
  if (history.fromCache) throw new Error('Connect to confirm your workout history.')
  return history
}

export async function getWorkout(id: string, serverOnly = false) {
  const stored = await readOwnedDocument('workouts', id, serverOnly)
  return stored ? { ...normalizeWorkoutSummary(stored.id, stored.data), fromCache: stored.fromCache } : null
}

export async function updateWorkout(
  id: string,
  data: Partial<Pick<WorkoutSummary, 'label' | 'exercises'>>,
  guard?: WorkoutMutationGuard
): Promise<WorkoutUpdateResult> {
  const result = await callAuthedApi<unknown>('/api/update-workout', {
    workoutId: id,
    ...guard,
    label: data.label ?? null,
    exercises: data.exercises ?? [],
  }).catch(async (error: unknown) => {
    // A lost answer is not a failed save: the operation receipt says whether the server applied it.
    if (!guard || error instanceof ApiRejectedError) throw error
    const status = (await readWorkoutMutationState(id, guard.operationId).catch(() => null))?.operation?.status
    if (status === 'complete') return { status: 'materialized' }
    if (status === 'committed') return { status: 'projection_pending' }
    throw error
  })
  if (!isWorkoutUpdateResult(result)) throw new Error('Invalid server response.')
  return result
}

export async function deleteWorkout(id: string, guard?: WorkoutMutationGuard): Promise<WorkoutDeleteResult> {
  const user = auth.currentUser
  if (!user) throw new Error('No active user session.')
  const previous = readWorkoutDeleteRecovery(user.uid)
  if (!previous && !guard) throw new ApiRejectedError('Review the workout before deleting it.')
  const frozenGuard = previous?.workoutId === id ? previous.guard : guard
  writeWorkoutDeleteRecovery(user.uid, previous?.workoutId === id
    ? previous
    : { workoutId: id, status: 'unknown', guard: frozenGuard })

  const stillPending = () => {
    const current = readWorkoutDeleteRecovery(user.uid)
    return current?.workoutId === id && current.guard?.operationId === frozenGuard?.operationId
  }
  try {
    if (previous) {
      const state = await readWorkoutMutationState(id, previous.guard?.operationId)
      if (!stillPending()) throw new ApiRejectedError('Deletion status changed. Review the workout again.')
      if (state.status !== 'gone' && (state.status !== 'available' || !state.baseline)) throw new Error('Invalid server response.')
      const receipt = state.operation?.action === 'delete' ? state.operation : null
      if (state.status === 'gone' && receipt?.status === 'complete') {
        clearWorkoutDeleteRecovery(user.uid, id)
        return { status: 'deleted' }
      }
      // A recovery from older clients can only finish cleanup of a confirmed deletion.
      const cleanup = state.status === 'gone' && state.projection === 'deleted'
        && (!previous.guard || receipt?.status === 'committed')
      const unchanged = state.status === 'available' && !state.operation && previous.guard?.baseline === state.baseline
      if (!cleanup && !unchanged) {
        clearWorkoutDeleteRecovery(user.uid, id)
        throw new ApiRejectedError('Workout changed. Review it before deleting.')
      }
    }
    const result = await callAuthedApi<unknown>('/api/delete-workout', { workoutId: id, ...frozenGuard }, user.uid)
    if (!isWorkoutDeleteResult(result)) throw new Error('Invalid server response.')
    if (stillPending()) {
      if (result.status === 'deleted') clearWorkoutDeleteRecovery(user.uid, id)
      else writeWorkoutDeleteRecovery(user.uid, { workoutId: id, status: 'cleanup_pending', guard: frozenGuard })
    }
    return result
  } catch (error) {
    if (error instanceof ApiRejectedError) {
      // A rejected retry cannot disprove an earlier request's unknown outcome.
      if (!previous && stillPending()) clearWorkoutDeleteRecovery(user.uid, id)
      throw error
    }
    const recovery = readWorkoutDeleteRecovery(user.uid)
    return { status: recovery?.workoutId === id && recovery.status !== 'unknown'
      ? 'cleanup_pending'
      : 'unknown' }
  }
}

export async function retryPendingMaterializations(
  workouts: WorkoutSummary[],
): Promise<MaterializationRetryResult> {
  const pending = workouts.filter((workout) => !workout.materialized)
  const results = await Promise.allSettled(
    pending.map((workout) => retryWorkoutMaterialization(workout.id)),
  )

  return {
    attempted: pending.length,
    failed: results.filter((result) => result.status === 'rejected').length,
  }
}

export { calcStreak } from '../shared/streak'

export function calcVolume(workout: WorkoutSummary): number {
  return workoutVolume(workout.exercises)
}

function normalizeWorkoutSummary(id: string, raw: unknown): WorkoutSummary {
  const record = asRecord(raw)
  const exercises = sanitizeWorkoutExercises(record.exercises)

  return {
    id,
    startedAt: toFiniteNumber(record.startedAt),
    finishedAt: toFiniteNumber(record.finishedAt),
    materialized: record.materialized === true,
    templateId: typeof record.templateId === 'string' && record.templateId ? record.templateId : null,
    planDayId: typeof record.planDayId === 'string' && record.planDayId ? record.planDayId : null,
    label: typeof record.label === 'string' && record.label.trim() ? record.label : null,
    exercises,
    ...partialSessionSets(record.sessionSetCount, exercises),
    compression: parseCompressionRecord(record.compression),
  }
}

function sanitizeWorkoutExercises(raw: unknown): WorkoutExerciseSummary[] {
  if (!Array.isArray(raw)) return []

  return raw.flatMap((exercise) => {
    const record = asNullableRecord(exercise)
    if (!record) return []

    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const exerciseId = typeof record.exerciseId === 'string' ? record.exerciseId : undefined
    const sets = sanitizeWorkoutSets(record.sets)

    if (!name || sets.length === 0) return []

    const exerciseSource: ExerciseSource = record.exerciseSource === 'user' ? 'user' : 'global'

    return [{
      ...(exerciseId ? { exerciseId } : {}),
      exerciseSource,
      name,
      sets,
      ...(parseGroup(record.group) ? { group: parseGroup(record.group)! } : {}),
    }]
  })
}

function sanitizeWorkoutSets(raw: unknown): WorkoutSetSummary[] {
  if (!Array.isArray(raw)) return []

  return raw.flatMap((set) => {
    const record = asNullableRecord(set)
    if (!record) return []

    const weight = toFiniteNumber(record.weight ?? record.weightKg)
    const reps = toFiniteNumber(record.reps)

    if (reps <= 0 || weight < 0) return []

    return [Number.isSafeInteger(record.completedAt) ? { weight, reps, completedAt: record.completedAt as number } : { weight, reps }]
  })
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function asNullableRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function toFiniteNumber(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numeric) ? numeric : 0
}

export async function materializeWorkout(workoutId: string, uid?: string): Promise<void> {
  await callAuthedApi<{ ok: true }>('/api/materialize-workout', { workoutId }, uid)
}

export async function retryWorkoutMaterialization(workoutId: string): Promise<void> {
  await materializeWorkout(workoutId)
}

function isWorkoutUpdateResult(value: unknown): value is WorkoutUpdateResult {
  return isRecord(value)
    && (value.status === 'materialized' || value.status === 'projection_pending')
}

function isWorkoutDeleteResult(value: unknown): value is WorkoutDeleteResult {
  return isRecord(value)
    && (value.status === 'deleted' || value.status === 'cleanup_pending')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function readWorkoutMutationState(workoutId: string, operationId?: string): Promise<WorkoutMutationState> {
  return callAuthedApi<WorkoutMutationState>('/api/workout-mutation-state', { workoutId, ...(operationId ? { operationId } : {}) })
}
