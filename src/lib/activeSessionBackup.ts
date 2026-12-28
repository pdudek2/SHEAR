import type { ActiveWorkout, DisplacedWorkout } from '../store/workoutStore'
import { normalizeSessionId } from './sessionIdentity'

const BACKUP_PREFIX = 'ironlog-active-session-backup:'
const MAX_BACKUP_AGE_MS = 24 * 60 * 60 * 1000

export interface ActiveSessionBackupRecord {
  uid: string
  savedAt: number
  session: ActiveWorkout
  baseRevision: string | null
  unsynced: boolean
  displaced?: DisplacedWorkout['reason']
  // Revisions of saves whose answer was lost: the server may hold one of them, so a later save may overwrite it
  unanswered?: string[]
}

function storageKey(uid: string) {
  return `${BACKUP_PREFIX}${uid}`
}

function parseActiveSessionBackup(uid: string, removeExpired: boolean): ActiveSessionBackupRecord | null {
  if (typeof window === 'undefined') return null

  try {
    const raw = window.localStorage.getItem(storageKey(uid))
    if (!raw) return null

    const parsed = JSON.parse(raw) as Partial<ActiveSessionBackupRecord>
    if (parsed.uid !== uid) return null
    if (typeof parsed.savedAt !== 'number') return null
    if (Date.now() - parsed.savedAt > MAX_BACKUP_AGE_MS) {
      if (removeExpired) window.localStorage.removeItem(storageKey(uid))
      return null
    }

    const session = parsed.session
    if (!session || typeof session !== 'object') return null
    const startedAt = typeof session.startedAt === 'number' ? session.startedAt : Date.now()
    return {
      uid,
      savedAt: parsed.savedAt,
      baseRevision: typeof parsed.baseRevision === 'string' ? parsed.baseRevision : null,
      unsynced: parsed.unsynced === true,
      ...(parsed.unsynced && (parsed.displaced === 'closed' || parsed.displaced === 'replaced' || parsed.displaced === 'pending' || parsed.displaced === 'changed') ? { displaced: parsed.displaced } : {}),
      ...(Array.isArray(parsed.unanswered) && parsed.unanswered.every((item) => typeof item === 'string') && parsed.unanswered.length
        ? { unanswered: parsed.unanswered }
        : {}),
      session: {
        ...session,
        sessionId: normalizeSessionId(session.sessionId, uid, startedAt),
        startedAt,
      } as ActiveWorkout,
    }
  } catch {
    return null
  }
}

export function readActiveSessionBackupRecord(uid: string): ActiveSessionBackupRecord | null {
  return parseActiveSessionBackup(uid, true)
}

export function readActiveSessionBackup(uid: string): ActiveWorkout | null {
  return readActiveSessionBackupRecord(uid)?.session ?? null
}

// Read-only ownership check for mount-time render; never deletes expired records as a side effect.
export function hasActiveSessionBackup(uid: string, sessionId: string): boolean {
  return parseActiveSessionBackup(uid, false)?.session.sessionId === sessionId
}

export function writeActiveSessionBackup(
  uid: string,
  session: ActiveWorkout,
  sync: { baseRevision: string | null; unsynced: boolean; unanswered?: string[] } = { baseRevision: null, unsynced: false },
  mode: 'replace' | 'if-empty' = 'replace',
): ActiveSessionBackupRecord | null {
  if (typeof window === 'undefined') return null

  try {
    if (mode === 'if-empty' && window.localStorage.getItem(storageKey(uid)) !== null) return null
    const payload: ActiveSessionBackupRecord = {
      uid,
      savedAt: Date.now(),
      session,
      ...sync,
    }
    window.localStorage.setItem(storageKey(uid), JSON.stringify(payload))
    return payload
  } catch {
    return null
  }
}

export function markDisplacedBackup(backup: ActiveSessionBackupRecord, reason: DisplacedWorkout['reason']) {
  try {
    window.localStorage.setItem(storageKey(backup.uid), JSON.stringify({ ...backup, displaced: reason }))
  } catch {
    // The original draft remains on disk even if the status no longer fits.
  }
}

export function clearActiveSessionBackup(uid: string, sessionId: string): void {
  if (typeof window === 'undefined') return

  try {
    if (readActiveSessionBackupRecord(uid)?.session.sessionId !== sessionId) return
    window.localStorage.removeItem(storageKey(uid))
  } catch {
    // Ignore localStorage delete failures.
  }
}
