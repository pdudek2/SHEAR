import type { ActiveWorkout } from '../store/workoutStore'
import type { ActiveSessionBackupRecord } from './activeSessionBackup'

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
const saves = new Map<string, { entry: SessionSave; promise: Promise<void> }>()

export function pendingSessionSave(uid: string, sessionId: string | undefined) {
  return sessionId ? saves.get(`${uid}:${sessionId}`)?.entry : undefined
}

export function enqueueSessionSave<T>(
  uid: string,
  sessionId: string,
  entry: SessionSave,
  save: () => Promise<T>,
): Promise<T> {
  const key = `${uid}:${sessionId}`
  const queued = (saves.get(key)?.promise ?? Promise.resolve()).then(save)
  const settled = queued.then(() => undefined, () => undefined)
  saves.set(key, { promise: settled, entry })
  void settled.then(() => {
    if (saves.get(key)?.promise === settled) saves.delete(key)
  })
  return queued
}
