import { useEffect } from 'react'

import { subscribeToActiveSession } from '../lib/activeSessionService'
import {
  backupMatchesSession,
  clearClosedSessionBackup,
  confirmVolatileSessionEdit,
  keepDisplacedWorkout,
  pendingSessionSave,
  rememberSessionConfirmation,
  serializeActiveWorkout,
  volatileSessionEdit,
} from '../lib/activeSessionSaveQueue'
import {
  readActiveSessionBackupRecord,
  writeActiveSessionBackup,
} from '../lib/activeSessionBackup'
import {
  decideRemoteSessionSync,
  isAuthoritativeActiveSessionSnapshot,
} from '../lib/activeSessionSyncPolicy'
import { hasStoredClosure } from '../lib/workoutClosureIntent'
import { useWorkoutStore } from '../store/workoutStore'

export function usePassiveActiveSessionSync(uid: string | undefined, enabled = true): void {
  const hydrateFromDoc = useWorkoutStore((state) => state.hydrateFromDoc)
  const clearWorkout = useWorkoutStore((state) => state.clearWorkout)

  useEffect(() => {
    if (!uid || !enabled) return
    const { active, displaced } = useWorkoutStore.getState()
    const owner = displaced?.uid ?? volatileSessionEdit(active)?.uid
    if (owner && owner !== uid) clearWorkout()

    // After a restart the server copy lacks what this device logged offline, and offline there is no server copy.
    const kept = readActiveSessionBackupRecord(uid)
    if (kept?.unsynced && !useWorkoutStore.getState().active && !useWorkoutStore.getState().displaced) {
      if (kept.displaced) keepDisplacedWorkout(uid, kept.session, kept.displaced)
      else hydrateFromDoc(kept.session)
    }

    return subscribeToActiveSession(uid, ({ session, sessionRevision, fromCache, hasPendingWrites }) => {
      if (useWorkoutStore.getState().displaced) return
      const authoritative = isAuthoritativeActiveSessionSnapshot({ fromCache, hasPendingWrites })
      const current = useWorkoutStore.getState().active
      const decision = decideRemoteSessionSync({
        localSession: current,
        remoteSession: session,
        closureIntent: null,
        authoritative,
      })
      const pending = pendingSessionSave(uid, session?.sessionId)
      const held = volatileSessionEdit(current)
      if (current && authoritative && session?.sessionId === current.sessionId && held?.uid === uid) {
        if (serializeActiveWorkout(current) !== serializeActiveWorkout(session)
          || (pending && sessionRevision === held.revision.value)) return
        if (pending?.edit === current) pending.edit = null
        confirmVolatileSessionEdit(uid, current)
      }
      const backup = readActiveSessionBackupRecord(uid)
      if (authoritative && current && current.sessionId !== session?.sessionId
        && (held?.uid === uid || (backup?.unsynced && backupMatchesSession(backup, current)))
        && !hasStoredClosure(uid, intent => (intent.action === 'discard' || !!intent.sessionRevision)
          && serializeActiveWorkout(intent.session) === serializeActiveWorkout(current))) {
        keepDisplacedWorkout(uid, current, session ? 'replaced' : 'closed')
        return
      }
      // An undo can match the old server value while an earlier save is still on its way.
      const confirmed = authoritative && session && backup?.unsynced && !backup.displaced
        && (!pending || sessionRevision !== backup.baseRevision) && backupMatchesSession(backup, session)
      const localEdits = !confirmed && ((backup?.unsynced === true && backup.session.sessionId === session?.sessionId)
        || (current !== null && pending?.edit === current))
      // The workout screen resumes from this copy, so a newer server version of the same session replaces it
      // together with its revision, unless this device still holds edits the server has not saved.
      if (session && (decision === 'accept_remote' || (decision === 'keep_local' && authoritative && !localEdits))) {
        hydrateFromDoc(session)
        if (confirmed || (!localEdits && !backup?.unsynced)) {
          const stored = writeActiveSessionBackup(uid, session, { baseRevision: sessionRevision ?? null, unsynced: false })
          if (!stored && sessionRevision) rememberSessionConfirmation(uid, session, sessionRevision, backup)
        }
      }
      if (decision === 'clear_local') {
        if (current) clearClosedSessionBackup(uid, current)
        clearWorkout()
      }
    })
  }, [clearWorkout, enabled, hydrateFromDoc, uid])
}
