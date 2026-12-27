import { stripWorkoutClientIds, useWorkoutStore, type ActiveWorkout, type DisplacedWorkout } from '../store/workoutStore'
import { clearActiveSessionBackup, markDisplacedBackup, readActiveSessionBackupRecord, type ActiveSessionBackupRecord } from './activeSessionBackup'
import type { SavedActiveSession } from './activeSessionService'
import { hasStoredClosure } from './workoutClosureIntent'

export function serializeActiveWorkout(value: ActiveWorkout | null): string {
  return JSON.stringify(value ? {
    sessionId: value.sessionId,
    startedAt: value.startedAt,
    templateId: value.templateId || null,
    planDayId: value.planDayId || null,
    label: value.label?.trim() || null,
    exercises: stripWorkoutClientIds(value).exercises,
    compression: value.compression ?? null,
    proposals: value.proposals ?? null,
  } : null)
}

export function backupMatchesSession(backup: ActiveSessionBackupRecord | null, session: ActiveWorkout) {
  return backup?.session.sessionId === session.sessionId && serializeActiveWorkout(backup.session) === serializeActiveWorkout(session)
}

export function clearClosedSessionBackup(uid: string, session: ActiveWorkout) {
  const backup = readActiveSessionBackupRecord(uid)
  if (backup?.unsynced && !backupMatchesSession(backup, session)) return
  clearActiveSessionBackup(uid, session.sessionId)
}

export function keepDisplacedWorkout(uid: string, session: ActiveWorkout, reason: DisplacedWorkout['reason']) {
  const backup = readActiveSessionBackupRecord(uid)
  if (backup?.unsynced && !backup.displaced && backupMatchesSession(backup, session)) markDisplacedBackup(backup, reason)
  useWorkoutStore.getState().keepForReview({ uid, session, reason })
}

export function sameBackup(previous: ActiveSessionBackupRecord | null | undefined, backup: ActiveSessionBackupRecord) {
  return previous?.uid === backup.uid && previous.savedAt === backup.savedAt
    && previous.baseRevision === backup.baseRevision && previous.unsynced === backup.unsynced && previous.displaced === backup.displaced
    && JSON.stringify(previous.unanswered) === JSON.stringify(backup.unanswered)
    && JSON.stringify(previous.session) === JSON.stringify(backup.session)
}

export interface RevisionLineage {
  value: string | null
  unanswered?: string[]
  backup?: ActiveSessionBackupRecord | null
}

export interface SessionSave {
  revision: RevisionLineage
  edit: ActiveWorkout | null
}

// The next screen can subscribe before the previous screen's last save has settled.
const saves = new Map<string, { entry: SessionSave; promise: Promise<string | null> }>()

// A failed backup belongs only to the exact edit still held by this tab's workout store.
const volatileEdits = new WeakMap<ActiveWorkout, { uid: string; revision: RevisionLineage }>()

// If storage was full, the acknowledged set is newer than the unchanged copy on disk.
const confirmations = new WeakMap<ActiveWorkout, { uid: string; value: string; backup?: ActiveSessionBackupRecord | null }>()

export function rememberSessionConfirmation(uid: string, session: ActiveWorkout, value: string, backup?: ActiveSessionBackupRecord | null) {
  const active = useWorkoutStore.getState().active
  if (active && (active === session || serializeActiveWorkout(active) === serializeActiveWorkout(session))) {
    confirmations.set(active, { uid, value, backup })
  }
}

export function confirmedSessionRevision(uid: string, session: ActiveWorkout | null, backup: ActiveSessionBackupRecord | null) {
  const known = session && confirmations.get(session)
  if (known?.uid !== uid || (backup && !sameBackup(known.backup, backup))) return null
  return known.value
}

export function volatileSessionEdit(session: ActiveWorkout | null) {
  return session && volatileEdits.get(session)
}

let stopWatchingWorkout: (() => void) | undefined

function currentTabEdit() {
  const { active, displaced } = useWorkoutStore.getState()
  const session = active ?? displaced?.session
  const held = session && volatileEdits.get(session)
  return session && held ? { session, uid: held.uid } : null
}

function warnBeforeUnload(event: BeforeUnloadEvent) {
  const edit = currentTabEdit()
  if (!edit || hasStoredClosure(edit.uid, intent => serializeActiveWorkout(intent.session) === serializeActiveWorkout(edit.session))) return
  event.preventDefault()
  event.returnValue = ''
}

function syncUnloadWarning() {
  if (typeof window === 'undefined') return
  if (currentTabEdit()) {
    if (stopWatchingWorkout) return
    window.addEventListener('beforeunload', warnBeforeUnload)
    stopWatchingWorkout = useWorkoutStore.subscribe(syncUnloadWarning)
  } else if (stopWatchingWorkout) {
    window.removeEventListener('beforeunload', warnBeforeUnload)
    stopWatchingWorkout()
    stopWatchingWorkout = undefined
  }
}

export function setVolatileSessionRevision(uid: string, session: ActiveWorkout, revision: RevisionLineage | null) {
  if (revision) volatileEdits.set(session, { uid, revision })
  else if (volatileEdits.get(session)?.uid === uid) volatileEdits.delete(session)
  else return
  syncUnloadWarning()
}

export function confirmVolatileSessionEdit(uid: string, session: ActiveWorkout) {
  const held = volatileEdits.get(session)
  if (held?.uid !== uid) return
  setVolatileSessionRevision(uid, session, null)
  const backup = readActiveSessionBackupRecord(uid)
  if (backup?.unsynced && sameBackup(held.revision.backup, backup)) clearActiveSessionBackup(uid, session.sessionId)
}

export function pendingSessionSave(uid: string, sessionId: string | undefined) {
  return sessionId ? saves.get(`${uid}:${sessionId}`)?.entry : undefined
}

export function pendingSaveRevision(uid: string, sessionId: string, revision: RevisionLineage) {
  const pending = saves.get(`${uid}:${sessionId}`)
  return pending?.entry.revision === revision ? pending.promise : undefined
}

export function enqueueSessionSave(
  uid: string,
  sessionId: string,
  entry: SessionSave,
  save: () => Promise<SavedActiveSession>,
): Promise<SavedActiveSession> {
  const key = `${uid}:${sessionId}`
  const queued = (saves.get(key)?.promise ?? Promise.resolve()).then(save)
  const settled = queued.then(saved => saved.sessionRevision, () => null)
  saves.set(key, { promise: settled, entry })
  void settled.then(() => {
    if (saves.get(key)?.promise === settled) saves.delete(key)
  })
  return queued
}
