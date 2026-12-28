import { doc, getDocFromServer, onSnapshot, runTransaction, type Unsubscribe } from 'firebase/firestore'
import { db } from './firebase'
import { stripWorkoutClientIds, type ActiveWorkout, type ExerciseSource } from '../store/workoutStore'
import type { CompressionProposal, CompressionRecord } from '../shared/compressionRecord'
import { normalizeSessionId } from './sessionIdentity'
import { registerUserCacheReset } from './userCacheReset'

export interface ActiveSessionSnapshot {
  session: ActiveWorkout | null
  sessionRevision: string | null
  fromCache: boolean
  hasPendingWrites: boolean
}

export interface SavedActiveSession {
  sessionRevision: string
}

export interface LoadedActiveSession {
  session: ActiveWorkout | null
  sessionRevision: string | null
}

export interface ClaimedActiveSession {
  session: ActiveWorkout
  sessionRevision: string | null
}

export class ActiveSessionConflictError extends Error {
  constructor() {
    super('The active session changed on the server.')
    this.name = 'ActiveSessionConflictError'
  }
}

export function activeSessionRef(uid: string) {
  return doc(db, 'activeSessions', uid)
}

// Transactions bypass the listener: it can still deliver, as server-confirmed, the state our own save has just replaced.
// Every write gets a new revision, so a replaced one, or its absence in an old document, never becomes current again.
let replaced: { uid: string; sessionId: string; revisions: Set<string | null> } | null = null

registerUserCacheReset(() => { replaced = null })

export function subscribeToActiveSession(
  uid: string,
  onChange: (snapshot: ActiveSessionSnapshot) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    activeSessionRef(uid),
    { includeMetadataChanges: true },
    (snap) => {
      const data = snap.exists() ? snap.data() : null
      const session = data ? parseSessionDoc(uid, data) : null
      const sessionRevision = readSessionRevision(data)
      const outdated = session !== null && replaced?.uid === uid && replaced.sessionId === session.sessionId
        && replaced.revisions.has(sessionRevision)
      onChange({
        session,
        sessionRevision,
        fromCache: snap.metadata.fromCache || outdated,
        hasPendingWrites: snap.metadata.hasPendingWrites,
      })
    },
    (error) => onError?.(error),
  )
}

const attemptedRevisions = new WeakMap<object, string>()

// The revision a failed save tried to write; the write may still have landed when only the answer was lost.
export function attemptedRevisionOf(error: unknown): string | null {
  return error && typeof error === 'object' ? attemptedRevisions.get(error) ?? null : null
}

// `ownRevisions` are revisions of this client's earlier saves whose answer never came: the server may hold one of them,
// and overwriting our own write is not a conflict.
export async function saveActiveSession(
  uid: string,
  workout: ActiveWorkout,
  expectedRevision: string | null,
  ownRevisions: readonly string[] = [],
): Promise<SavedActiveSession> {
  const ref = activeSessionRef(uid)
  const sessionRevision = crypto.randomUUID()
  if (replaced?.uid !== uid || replaced.sessionId !== workout.sessionId) {
    replaced = { uid, sessionId: workout.sessionId, revisions: new Set() }
  }
  // Held from the start, so an answer that outlives its session or account writes to a set nobody reads.
  const { revisions } = replaced
  let wrote = false
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref)
    const data = snapshot.exists() ? snapshot.data() : null
    const storedSessionId = data && typeof data.sessionId === 'string' ? data.sessionId : null
    const storedRevision = readSessionRevision(data)
    // The SDK re-runs the function after a lost commit answer; finding this call's own write means it landed
    if (storedSessionId === workout.sessionId && storedRevision === sessionRevision) return
    if (
      (snapshot.exists() && storedSessionId !== workout.sessionId)
      || (storedRevision !== expectedRevision && !(storedRevision && ownRevisions.includes(storedRevision)))
    ) throw new ActiveSessionConflictError()

    transaction.set(ref, activeSessionDocument(uid, workout, sessionRevision))
    wrote = true
  }).catch((error: unknown) => {
    // Only a commit that was attempted can have landed; a save that never reached the write is not remembered
    if (wrote && error && typeof error === 'object' && !(error instanceof ActiveSessionConflictError)) attemptedRevisions.set(error, sessionRevision)
    throw error
  })
  for (const revision of [expectedRevision, ...ownRevisions]) revisions.add(revision)
  return { sessionRevision }
}

export async function claimActiveSession(
  uid: string,
  candidate: ActiveWorkout,
  // Undefined starts a read on every retry. Null means the read found no session.
  isCurrent?: (observedSessionId?: string | null) => boolean,
): Promise<ClaimedActiveSession> {
  const ref = activeSessionRef(uid)
  const checkClaim = (observedSessionId?: string | null) => {
    if (isCurrent && !isCurrent(observedSessionId)) throw new ActiveSessionConflictError()
  }
  return runTransaction(db, async (transaction) => {
    checkClaim()
    const snapshot = await transaction.get(ref)
    if (snapshot.exists()) {
      const data = snapshot.data()
      const session = parseSessionDoc(uid, data)
      checkClaim(session.sessionId)
      return { session, sessionRevision: readSessionRevision(data) }
    }
    checkClaim(null)
    const sessionRevision = crypto.randomUUID()
    transaction.set(ref, activeSessionDocument(uid, candidate, sessionRevision))
    return { session: candidate, sessionRevision }
  })
}

export async function loadActiveSessionFromServer(uid: string): Promise<LoadedActiveSession> {
  const snapshot = await getDocFromServer(activeSessionRef(uid))
  if (!snapshot.exists()) return { session: null, sessionRevision: null }
  const data = snapshot.data()
  return {
    session: parseSessionDoc(uid, data),
    sessionRevision: readSessionRevision(data),
  }
}

function activeSessionDocument(
  uid: string,
  workout: ActiveWorkout,
  sessionRevision = crypto.randomUUID(),
) {
  const persistableWorkout = stripWorkoutClientIds(workout)
  return {
    userId: uid,
    sessionId: persistableWorkout.sessionId,
    sessionRevision,
    startedAt: persistableWorkout.startedAt,
    templateId: typeof persistableWorkout.templateId === 'string' ? persistableWorkout.templateId : null,
    planDayId: typeof persistableWorkout.planDayId === 'string' ? persistableWorkout.planDayId : null,
    label: persistableWorkout.label?.trim() || null,
    exercises: persistableWorkout.exercises,
    ...(persistableWorkout.compression ? { compression: persistableWorkout.compression } : {}),
    ...(persistableWorkout.proposals ? { proposals: persistableWorkout.proposals } : {}),
    updatedAt: Date.now(),
  }
}

function readSessionRevision(data: Record<string, unknown> | null): string | null {
  return data && typeof data.sessionRevision === 'string' && data.sessionRevision
    ? data.sessionRevision
    : null
}

function parseSessionDoc(uid: string, data: Record<string, unknown>): ActiveWorkout {
  const startedAt = typeof data.startedAt === 'number' ? data.startedAt : Date.now()
  return {
    sessionId: normalizeSessionId(data.sessionId, uid, startedAt),
    startedAt,
    templateId: typeof data.templateId === 'string' && data.templateId ? data.templateId : null,
    planDayId: typeof data.planDayId === 'string' && data.planDayId ? data.planDayId : null,
    label: typeof data.label === 'string' && data.label ? data.label : undefined,
    // Kept as stored, so a session from another client keeps them through the next save; the server validates on finish.
    ...(data.compression && typeof data.compression === 'object' && !Array.isArray(data.compression) ? { compression: data.compression as CompressionRecord } : {}),
    ...(Array.isArray(data.proposals) ? { proposals: data.proposals as CompressionProposal[] } : {}),
    exercises: Array.isArray(data.exercises)
      ? data.exercises.map((ex) => {
          const record = ex as Record<string, unknown>
          return {
            exerciseId: String(record.exerciseId ?? ''),
            exerciseSource: (record.exerciseSource === 'user' ? 'user' : 'global') as ExerciseSource,
            name: String(record.name ?? ''),
            ...(typeof record.group === 'string' && record.group ? { group: record.group } : {}),
            sets: Array.isArray(record.sets)
              ? record.sets.map((s) => {
                  const set = s as Record<string, unknown>
                  return {
                    weight: String(set.weight ?? ''),
                    reps: String(set.reps ?? ''),
                    done: set.done === true,
                    ...(set.done === true && Number.isSafeInteger(set.completedAt) ? { completedAt: set.completedAt as number } : {}),
                  }
                })
              : [],
          }
        })
      : [],
  }
}
