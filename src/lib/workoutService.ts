import type { WorkoutMutationGuard, WorkoutMutationState } from '../shared/workoutMutation'
import {
  type QueryDocumentSnapshot,
  type DocumentData,
  type QuerySnapshot,
  collection,
  doc,
  getDoc,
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
import { parseCompressionRecord, parseGroup, type CompressionRecord } from '../shared/compressionRecord'
import { workoutVolume } from '../shared/progress'
import { startOfWeek } from '../shared/week'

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

export async function getRecentWorkouts(uid: string, count = 20): Promise<WorkoutSummary[]> {
  const q = query(
    collection(db, 'workouts'),
    where('userId', '==', uid),
    orderBy('startedAt', 'desc'),
    limit(count)
  )
  const snap = confirmedQuery(await getDocs(q))
  return snap.docs.map((docSnap) => normalizeWorkoutSummary(docSnap.id, docSnap.data()))
}

export async function getFirstWorkoutStartedAt(uid: string): Promise<number | null> {
  const snap = confirmedQuery(await getDocs(query(collection(db, 'workouts'), where('userId', '==', uid), orderBy('startedAt', 'asc'), limit(1))))
  // Offline, the earliest cached workout need not be the first one.
  if (snap.metadata?.fromCache) throw new Error('The first workout could not be confirmed.')
  return snap.docs[0] ? normalizeWorkoutSummary(snap.docs[0].id, snap.docs[0].data()).startedAt : null
}

export async function getWorkoutHistory(
  uid: string,
  batchSize = 250,
  maxDocs = 2_000,
): Promise<WorkoutHistoryResult> {
  const workouts: WorkoutSummary[] = []
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null
  let truncated = false

  while (workouts.length < maxDocs) {
    const remaining = maxDocs - workouts.length
    const currentLimit = Math.min(batchSize, remaining)
    let snap: QuerySnapshot<DocumentData>
    if (lastDoc) {
      snap = await getDocs(
        query(
          collection(db, 'workouts'),
          where('userId', '==', uid),
          orderBy('startedAt', 'desc'),
          startAfter(lastDoc),
          limit(currentLimit),
        ),
      )
    } else {
      snap = confirmedQuery(await getDocs(
        query(
          collection(db, 'workouts'),
          where('userId', '==', uid),
          orderBy('startedAt', 'desc'),
          limit(currentLimit),
        ),
      ))
    }

    workouts.push(...snap.docs.map((docSnap) => normalizeWorkoutSummary(docSnap.id, docSnap.data())))

    if (snap.docs.length < currentLimit) {
      return { workouts, truncated: false }
    }

    lastDoc = snap.docs[snap.docs.length - 1] ?? null
    if (!lastDoc) {
      return { workouts, truncated: false }
    }
  }

  truncated = true
  return { workouts, truncated }
}

export async function getWorkout(id: string): Promise<WorkoutSummary | null> {
  const snap = await getDoc(doc(db, 'workouts', id))
  return snap.exists() ? normalizeWorkoutSummary(snap.id, snap.data()) : null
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
  const frozenGuard = previous?.workoutId === id ? previous.guard : guard
  writeWorkoutDeleteRecovery(user.uid, previous?.workoutId === id
    ? previous
    : { workoutId: id, status: 'unknown', ...(frozenGuard ? { guard: frozenGuard } : {}) })

  try {
    if (previous?.guard) {
      const state = await readWorkoutMutationState(id, previous.guard.operationId)
      if (state.operation?.status === 'complete') {
        clearWorkoutDeleteRecovery(user.uid, id)
        return { status: 'deleted' }
      }
      if (state.operation?.status === 'superseded' || (!state.operation && state.baseline !== previous.guard.baseline)) {
        clearWorkoutDeleteRecovery(user.uid, id)
        throw new ApiRejectedError('Workout changed. Review it before deleting.')
      }
    }
    const result = await callAuthedApi<unknown>('/api/delete-workout', { workoutId: id, ...frozenGuard }, user.uid)
    if (!isWorkoutDeleteResult(result)) throw new Error('Invalid server response.')
    if (result.status === 'deleted') {
      clearWorkoutDeleteRecovery(user.uid, id)
    } else if (readWorkoutDeleteRecovery(user.uid)?.workoutId === id) {
      writeWorkoutDeleteRecovery(user.uid, { workoutId: id, status: 'cleanup_pending', ...(frozenGuard ? { guard: frozenGuard } : {}) })
    }
    return result
  } catch (error) {
    if (error instanceof ApiRejectedError) {
      // A rejected retry cannot disprove an earlier request's unknown outcome.
      if (!previous) clearWorkoutDeleteRecovery(user.uid, id)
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

export function countWeeklyWorkouts(workouts: WorkoutSummary[]): number {
  const weekStart = startOfWeek(new Date()).getTime()
  return workouts.filter((workout) => workout.startedAt >= weekStart).length
}

export { calcStreak } from '../shared/streak'

export function calcVolume(workout: WorkoutSummary): number {
  return workoutVolume(workout.exercises)
}

function normalizeWorkoutSummary(id: string, raw: unknown): WorkoutSummary {
  const record = asRecord(raw)

  return {
    id,
    startedAt: toFiniteNumber(record.startedAt),
    finishedAt: toFiniteNumber(record.finishedAt),
    materialized: record.materialized === true,
    templateId: typeof record.templateId === 'string' && record.templateId ? record.templateId : null,
    planDayId: typeof record.planDayId === 'string' && record.planDayId ? record.planDayId : null,
    label: typeof record.label === 'string' && record.label.trim() ? record.label : null,
    exercises: sanitizeWorkoutExercises(record.exercises),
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

export async function materializeWorkout(workoutId: string): Promise<void> {
  await callAuthedApi<{ ok: true }>('/api/materialize-workout', { workoutId })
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
