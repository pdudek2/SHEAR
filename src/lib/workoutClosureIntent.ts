import type { ActiveWorkout } from '../store/workoutStore'

export type DiscardDestination = 'train' | 'restart'

export type WorkoutClosureIntent =
  | {
      action: 'finish'
      session: ActiveWorkout
      createdAt: number
      baseRevision?: string | null
      staleBackupRevision?: string | null
      unsynced?: boolean
      sessionRevision?: string
    }
  // Older readers reject a discard intent containing the finish-only sessionRevision field.
  | {
      action: 'discard'
      session: ActiveWorkout
      createdAt: number
      unsynced?: boolean
      discardRevision?: string | null
      afterDiscard?: DiscardDestination
    }

interface StoredWorkoutClosureIntent {
  uid: string
  intent: WorkoutClosureIntent
}

const STORAGE_KEY_PREFIX = 'ironlog:workout-closure:'

const listeners = new Set<() => void>()
let sending: { uid: string; sessionId: string; createdAt: number; label: string } | null = null

// A reload can retry the stored intent. Only this live request knows it is still running.
export function trackFinish(uid: string, intent: Extract<WorkoutClosureIntent, { action: 'finish' }>) {
  const request = {
    uid, sessionId: intent.session.sessionId, createdAt: intent.createdAt,
    label: intent.sessionRevision ? 'Checking save…' : 'Saving workout…',
  }
  sending = request
  listeners.forEach(refresh => refresh())
  return () => {
    if (sending !== request) return
    sending = null
    listeners.forEach(refresh => refresh())
  }
}

export function subscribeWorkoutClosure(refresh: () => void) {
  listeners.add(refresh)
  window.addEventListener('storage', refresh)
  return () => {
    listeners.delete(refresh)
    window.removeEventListener('storage', refresh)
  }
}

export function pendingFinishSnapshot(uid?: string) {
  let previous: string | null = null
  let flight: typeof sending = null
  let current: { session: ActiveWorkout; busy: string | null } | null = null
  return () => {
    if (!uid) return null
    try {
      const raw = getLocalStorage().getItem(storageKey(uid))
      if (raw !== previous || flight !== sending) {
        const intent = parseClosure(uid, raw)
        current = intent?.action === 'finish' ? {
          session: intent.session,
          busy: sending?.uid === uid && sending.sessionId === intent.session.sessionId
            && sending.createdAt === intent.createdAt ? sending.label : null,
        } : null
        flight = sending
        previous = raw
      }
      return current
    } catch {
      return 'unreadable' as const
    }
  }
}

export class ClosureChangedError extends Error {
  constructor() {
    super('Another workout request is pending. Reopen the workout to check it.')
    this.name = 'ClosureChangedError'
  }
}

export function writeWorkoutClosureIntent(
  uid: string,
  intent: WorkoutClosureIntent,
  storage: Storage = getLocalStorage(),
  previous?: WorkoutClosureIntent | null,
): void {
  const key = storageKey(uid)
  const value = serializeClosure(uid, intent)
  const current = storage.getItem(key)
  // A full disk can refuse even an identical value on a retry.
  if (current === value) return
  if (current !== null && (!previous || current !== serializeClosure(uid, previous))) throw new ClosureChangedError()
  storage.setItem(key, value)
  listeners.forEach(refresh => refresh())
}

export class DamagedClosureError extends Error {
  constructor() {
    super('The saved workout request is damaged. Its original copy is still on this device.')
    this.name = 'DamagedClosureError'
  }
}

export function readWorkoutClosureIntent(
  uid: string,
  storage: Storage = getLocalStorage(),
): WorkoutClosureIntent | null {
  return parseClosure(uid, storage.getItem(storageKey(uid)))
}

function parseClosure(uid: string, raw: string | null): WorkoutClosureIntent | null {
  if (raw === null) return null

  let stored: unknown
  try {
    stored = JSON.parse(raw)
  } catch {
    throw new DamagedClosureError()
  }
  if (!isRecord(stored) || stored.uid !== uid || !isWorkoutClosureIntent(stored.intent)) {
    throw new DamagedClosureError()
  }
  return stored.intent
}

// Losing storage access after an edit still leaves the server's revision check.
export function hasStoredClosure(uid: string, matches?: (intent: WorkoutClosureIntent) => boolean): boolean {
  try {
    const intent = readWorkoutClosureIntent(uid)
    return intent !== null && (!matches || matches(intent))
  } catch {
    return false
  }
}

function serializeClosure(uid: string, intent: WorkoutClosureIntent) {
  return JSON.stringify({ uid, intent } satisfies StoredWorkoutClosureIntent)
}

export function clearWorkoutClosureIntent(
  uid: string,
  expected: WorkoutClosureIntent,
  storage?: Storage,
): void {
  try {
    const target = storage ?? getLocalStorage()
    const key = storageKey(uid)
    if (target.getItem(key) !== serializeClosure(uid, expected)) return
    target.removeItem(key)
    listeners.forEach(refresh => refresh())
  } catch (error) {
    // The server recognizes a repeat of a settled request, so a leftover must not undo a confirmed outcome.
    console.error('[workout closure storage error]', error)
  }
}

function storageKey(uid: string): string {
  return `${STORAGE_KEY_PREFIX}${uid}`
}

function getLocalStorage(): Storage {
  if (typeof localStorage === 'undefined') {
    throw new Error('Local storage is unavailable.')
  }
  return localStorage
}

function isWorkoutClosureIntent(value: unknown): value is WorkoutClosureIntent {
  if (!isRecord(value)) return false
  if (value.action !== 'finish' && value.action !== 'discard') return false
  if (value.unsynced !== undefined && typeof value.unsynced !== 'boolean') return false
  if (value.action === 'finish') {
    for (const revision of [value.baseRevision, value.staleBackupRevision]) {
      if (revision != null && (typeof revision !== 'string' || !revision.trim())) return false
    }
    if (value.sessionRevision !== undefined
      && (typeof value.sessionRevision !== 'string' || !value.sessionRevision)) return false
  } else {
    if ('sessionRevision' in value) return false
    if (value.afterDiscard !== undefined && value.afterDiscard !== 'train' && value.afterDiscard !== 'restart') return false
    if (value.discardRevision != null
      && (typeof value.discardRevision !== 'string' || !value.discardRevision.trim())) return false
  }
  return typeof value.createdAt === 'number'
    && Number.isFinite(value.createdAt)
    && isActiveWorkout(value.session)
}

function isActiveWorkout(value: unknown): value is ActiveWorkout {
  if (!isRecord(value)) return false
  if (typeof value.sessionId !== 'string' || !value.sessionId) return false
  if (typeof value.startedAt !== 'number' || !Number.isFinite(value.startedAt)) return false
  if (value.label !== undefined && typeof value.label !== 'string') return false
  if (value.templateId !== undefined && value.templateId !== null && typeof value.templateId !== 'string') return false
  if (!Array.isArray(value.exercises)) return false

  return value.exercises.every((exercise) => {
    if (!isRecord(exercise)) return false
    if (typeof exercise.exerciseId !== 'string' || !exercise.exerciseId) return false
    if (exercise.exerciseSource !== 'global' && exercise.exerciseSource !== 'user') return false
    if (typeof exercise.name !== 'string' || !Array.isArray(exercise.sets)) return false
    return exercise.sets.every((set) => isRecord(set)
      && typeof set.weight === 'string'
      && typeof set.reps === 'string'
      && typeof set.done === 'boolean')
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
