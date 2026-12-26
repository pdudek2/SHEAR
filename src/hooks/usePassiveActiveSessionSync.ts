import { useEffect } from 'react'

import { subscribeToActiveSession } from '../lib/activeSessionService'
import {
  confirmVolatileSessionEdit,
  pendingSessionSave,
  serializeActiveWorkout,
  volatileSessionEdit,
} from '../lib/activeSessionSaveQueue'
import {
  clearActiveSessionBackup,
  readActiveSessionBackupRecord,
  writeActiveSessionBackup,
} from '../lib/activeSessionBackup'
import {
  decideRemoteSessionSync,
  isAuthoritativeActiveSessionSnapshot,
} from '../lib/activeSessionSyncPolicy'
import { useWorkoutStore } from '../store/workoutStore'

export function usePassiveActiveSessionSync(uid: string | undefined, enabled = true): void {
  const hydrateFromDoc = useWorkoutStore((state) => state.hydrateFromDoc)
  const clearWorkout = useWorkoutStore((state) => state.clearWorkout)

  useEffect(() => {
    if (!uid || !enabled) return
    const held = volatileSessionEdit(useWorkoutStore.getState().active)
    if (held && held.uid !== uid) clearWorkout()

    // After a restart the server copy lacks what this device logged offline, and offline there is no server copy.
    const kept = readActiveSessionBackupRecord(uid)
    if (kept?.unsynced && !useWorkoutStore.getState().active) hydrateFromDoc(kept.session)

    return subscribeToActiveSession(uid, ({ session, sessionRevision, fromCache, hasPendingWrites }) => {
      const authoritative = isAuthoritativeActiveSessionSnapshot({ fromCache, hasPendingWrites })
      const current = useWorkoutStore.getState().active
      const decision = decideRemoteSessionSync({
        localSession: current,
        remoteSession: session,
        closureIntent: null,
        authoritative,
      })
      const pending = pendingSessionSave(uid, session?.sessionId)
      if (current && authoritative && session?.sessionId === current.sessionId && volatileSessionEdit(current)?.uid === uid) {
        if (serializeActiveWorkout(current) !== serializeActiveWorkout(session)) return
        if (pending?.edit === current) pending.edit = null
        confirmVolatileSessionEdit(uid, current)
      }
      const backup = readActiveSessionBackupRecord(uid)
      const localEdits = (backup?.unsynced === true && backup.session.sessionId === session?.sessionId)
        || (current !== null && pending?.edit === current)
      // The workout screen resumes from this copy, so a newer server version of the same session replaces it
      // together with its revision, unless this device still holds edits the server has not saved.
      if (session && (decision === 'accept_remote' || (decision === 'keep_local' && authoritative && !localEdits))) {
        hydrateFromDoc(session)
        if (!localEdits && !backup?.unsynced) writeActiveSessionBackup(uid, session, { baseRevision: sessionRevision ?? null, unsynced: false })
      }
      if (decision === 'clear_local') {
        if (current) clearActiveSessionBackup(uid, current.sessionId)
        clearWorkout()
      }
    })
  }, [clearWorkout, enabled, hydrateFromDoc, uid])
}
