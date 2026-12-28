import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useWorkoutStore, type ActiveWorkout } from '../store/workoutStore'
import {
  ActiveSessionConflictError,
  attemptedRevisionOf,
  claimActiveSession,
  loadActiveSessionFromServer,
  saveActiveSession,
  subscribeToActiveSession,
  type LoadedActiveSession,
} from '../lib/activeSessionService'
import {
  clearActiveSessionBackup,
  readActiveSessionBackup,
  readActiveSessionBackupRecord,
  writeActiveSessionBackup,
  type ActiveSessionBackupRecord,
} from '../lib/activeSessionBackup'
import {
  backupMatchesSession,
  clearClosedSessionBackup,
  confirmedSessionRevision,
  confirmVolatileSessionEdit,
  enqueueSessionSave,
  keepDisplacedWorkout,
  pendingSaveRevision,
  pendingSessionSave,
  rememberSessionConfirmation,
  sameBackup,
  serializeActiveWorkout,
  setVolatileSessionRevision,
  volatileSessionEdit,
  type RevisionLineage,
  type SessionSave,
} from '../lib/activeSessionSaveQueue'
import {
  getStaleSessionAgeLabel,
  isActiveSessionStale,
  refreshStaleActiveSession,
  sessionVisit,
  type SessionVisit,
} from '../lib/sessionDuration'
import { discardStaleSessionLifecycle } from '../lib/workoutLifecycle'
import {
  clearWorkoutClosureIntent,
  ClosureChangedError,
  DamagedClosureError,
  hasStoredClosure,
  readWorkoutClosureIntent,
  writeWorkoutClosureIntent,
  type DiscardDestination,
  type WorkoutClosureIntent,
} from '../lib/workoutClosureIntent'
import {
  canCreateStaleReplacement,
  classifyClosureFailure,
  decideConfirmedClosure,
  decideRemoteSessionSync,
  isAuthoritativeActiveSessionSnapshot,
  shouldPersistActiveSession,
  shouldResolveActiveSessionSyncFailure,
  type ClosureFailureState,
} from '../lib/activeSessionSyncPolicy'
import { WorkoutClosureError } from '../lib/workoutClosureService'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'
import { clearPreviousSessionsCache } from './usePreviousSessions'
import { clearSessionProgressionCache } from './useSessionProgression'
import type { ActiveSessionSyncStatusValue } from '../components/workout/ActiveSessionSyncStatus'

export type ClosureUiState =
  | 'idle'
  | 'submitting'
  | 'storage_unreadable'
  | 'storage_damaged'
  | ClosureFailureState

export type StaleSessionOperationResult =
  | { status: 'completed' }
  | { status: 'ignored' }
  | { status: 'sync_failed' }

export type PrepareFinishClosureResult =
  | { status: 'ready'; sessionRevision: string }
  | { status: 'failed' }

const COMPLETED_STALE_SESSION_OPERATION = { status: 'completed' } as const
const IGNORED_STALE_SESSION_OPERATION = { status: 'ignored' } as const
const FAILED_STALE_SESSION_SYNC_OPERATION = { status: 'sync_failed' } as const
const ACTIVE_SESSION_READY_TIMEOUT_MS = 8_000

// A remounted workout can confirm the start without replacing the identical workout in the store.
const pendingStarts = new Map<string, () => void>()

function canFlushEdit(edit: ActiveWorkout, revision: RevisionLineage, backup: ActiveSessionBackupRecord | null) {
  if (!backup || sameBackup(revision.backup, backup)) return true
  // Another tab can cache our first commit before the queued edit gets its turn.
  return !backup.unsynced && !backup.displaced && backup.session.sessionId === edit.sessionId
    && backup.baseRevision !== null
    && (backup.baseRevision === revision.value || revision.unanswered?.includes(backup.baseRevision) === true)
}

function isPendingNavigationEdit(save: SessionSave | undefined, backup: ActiveSessionBackupRecord | null) {
  return Boolean(save?.edit && canFlushEdit(save.edit, save.revision, backup)
    && serializeActiveWorkout(useWorkoutStore.getState().active) === serializeActiveWorkout(save.edit))
}

interface SessionWriteContext {
  generation: number
  operation: number
  sessionId: string
}

function captureSessionWrite(
  sessionId: string,
  generation: number,
  operation: number,
): SessionWriteContext {
  return { generation, operation, sessionId }
}

function isConfirmedClosedSessionId(
  sessionId: string | undefined,
  closedSessionIds: ReadonlySet<string>,
): boolean {
  return sessionId !== undefined && closedSessionIds.has(sessionId)
}

function isSessionWriteCurrent(
  write: SessionWriteContext,
  currentGeneration: number,
  currentOperation: number,
  closedSessionIds: ReadonlySet<string>,
): boolean {
  return write.generation === currentGeneration
    && write.operation === currentOperation
    && !isConfirmedClosedSessionId(write.sessionId, closedSessionIds)
}

function isSessionWriteGenerationCurrent(
  generation: number,
  currentGeneration: number,
): boolean {
  return generation === currentGeneration
}

function recoverClosureIntent(uid: string, backup: ActiveSessionBackupRecord | null, inMemory: ActiveWorkout | null) {
  const intent = readWorkoutClosureIntent(uid)
  if (!intent) return null
  const review = useWorkoutStore.getState().displaced?.session ?? (backup?.displaced ? backup.session : null)
  const edit = review ?? inMemory ?? (backup?.unsynced ? backup.session : null)
  if (edit && edit.sessionId !== intent.session.sessionId) return null
  const changed = edit && serializeActiveWorkout(edit) !== serializeActiveWorkout(intent.session)
  // Only a Finish without a revision is certain never to have reached the server.
  if (intent.action === 'finish' && !intent.sessionRevision) {
    // A refresh updates savedAt even when it reads the same revision. Only older clients omitted the base.
    const superseded = backup?.session.sessionId === intent.session.sessionId
      && !backupMatchesSession(backup, intent.session)
      && (intent.baseRevision === undefined
        ? backup.savedAt >= intent.createdAt
        : backup.unsynced || backup.baseRevision !== intent.baseRevision)
    const replaceable = !intent.unsynced && (superseded || (inMemory && changed))
    if (replaceable || (review && !changed)) {
      clearWorkoutClosureIntent(uid, intent)
      return null
    }
  }
  if (review) return null
  if (!changed) return intent
  keepDisplacedWorkout(uid, edit, 'pending')
  return null
}

function storeClosureIntent(uid: string, intent: WorkoutClosureIntent, previous: WorkoutClosureIntent | null): boolean {
  try {
    writeWorkoutClosureIntent(uid, intent, undefined, previous)
    return true
  } catch (error) {
    if (error instanceof ClosureChangedError) {
      toast.error(error.message, { id: 'closure-not-stored' })
      return false
    }
    console.error('[workout closure storage error]', error)
    toast.error(intent === previous
      ? 'This browser could not store the retry, so it was not sent. The earlier request may still go through.'
      : 'This browser could not store the request, so nothing was sent. Your workout is still open.', { id: 'closure-not-stored' })
    return false
  }
}

export function useActiveSession(uid: string | null) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeSessionRevisionRef = useRef<RevisionLineage>({ value: null })
  const activeRef = useRef(useWorkoutStore.getState().active)
  const visitRef = useRef<SessionVisit | null>(null)
  const staleSessionRef = useRef<ActiveWorkout | null>(null)
  const closureIntentRef = useRef<WorkoutClosureIntent | null>(null)
  const remoteSessionRef = useRef<(LoadedActiveSession & { deferredFor?: WorkoutClosureIntent }) | null>(null)
  const applyingRemoteRef = useRef(false)
  const hasUnsyncedLocalChangesRef = useRef(false)
  const confirmedClosedSessionIdsRef = useRef<Set<string>>(new Set())
  const sessionWriteGenerationRef = useRef(0)
  const sessionWriteOperationRef = useRef(0)
  const startingSessionRef = useRef<ActiveWorkout | null>(null)
  const [ready, setReady] = useState(uid === null)
  const [closureReadAttempt, setClosureReadAttempt] = useState(0)
  const [staleSession, setStaleSession] = useState<{ ageLabel: string } | null>(null)
  const [closureIntent, setClosureIntent] = useState<WorkoutClosureIntent | null>(null)
  const [closureState, setClosureState] = useState<ClosureUiState>('idle')
  // Snapshot callbacks outlive renders, so they read the current closure state from here.
  const closureStateRef = useRef<ClosureUiState>('idle')
  useEffect(() => { closureStateRef.current = closureState }, [closureState])
  const [activeSessionSyncStatus, setActiveSessionSyncStatus] = useState<ActiveSessionSyncStatusValue>('idle')
  const [memoryOnly, setMemoryOnly] = useState(false)

  function reviewSession(session: ActiveWorkout | null, returning = false) {
    const visit = sessionVisit(returning ? null : visitRef.current, session)
    const review = visit?.stale && session?.sessionId !== closureIntentRef.current?.session.sessionId ? session : null
    if (visitRef.current !== visit || !!staleSessionRef.current !== !!review) {
      setStaleSession(review ? { ageLabel: getStaleSessionAgeLabel(review.startedAt) } : null)
    }
    visitRef.current = visit
    staleSessionRef.current = review
    return !!review
  }

  function writeSessionBackup(
    currentUid: string,
    snapshot: ActiveWorkout,
    unsynced = hasUnsyncedLocalChangesRef.current,
    mode: 'replace' | 'if-empty' = 'replace',
  ) {
    const { value, unanswered, backup } = activeSessionRevisionRef.current
    const current = readActiveSessionBackupRecord(currentUid)
    const otherDraft = current && ((current.unsynced && !sameBackup(backup, current))
      || (current.session.sessionId !== snapshot.sessionId && closureIntentRef.current?.session.sessionId === snapshot.sessionId))
    const stored = !otherDraft && writeActiveSessionBackup(currentUid, snapshot, {
      baseRevision: value, unsynced, ...(unanswered?.length ? { unanswered } : {}),
    }, mode)
    if (stored) activeSessionRevisionRef.current.backup = stored
    else if (!unsynced && !otherDraft && value) rememberSessionConfirmation(currentUid, snapshot, value, current)
    if (unsynced && !stored) setVolatileSessionRevision(currentUid, snapshot, activeSessionRevisionRef.current)
    else if (stored && value) setVolatileSessionRevision(currentUid, snapshot, null)
    setMemoryOnly(unsynced && !stored)
  }

  // Whether this device holds exactly this edit; a refused write leaves the copy of an earlier one here.
  const isBackedUp = useCallback((session: ActiveWorkout | null) => (
    session !== null && activeSessionRevisionRef.current.backup?.session === session
  ), [])

  function saveSessionWithRevision(
    currentUid: string,
    snapshot: ActiveWorkout,
    generation: number,
    finalWrite = false,
  ) {
    const revision = activeSessionRevisionRef.current
    const entry = { revision, edit: finalWrite ? snapshot : null }
    return enqueueSessionSave(currentUid, snapshot.sessionId, entry, async () => {
      const valid = finalWrite
        ? useAuthStore.getState().user?.uid === currentUid && !closureIntentRef.current
          && !hasStoredClosure(currentUid) && isPendingNavigationEdit(entry, readActiveSessionBackupRecord(currentUid))
        : isSessionWriteGenerationCurrent(generation, sessionWriteGenerationRef.current)
      if (!valid || useWorkoutStore.getState().displaced || isConfirmedClosedSessionId(snapshot.sessionId, confirmedClosedSessionIdsRef.current)) {
        throw new Error('Active session write superseded.')
      }
      const expectedRevision = revision.value
      // The write we queued behind may already have confirmed this exact edit.
      if (finalWrite && !hasUnsyncedLocalChangesRef.current && expectedRevision) return { sessionRevision: expectedRevision }
      // A null expectation also permits creating a missing document.
      if (expectedRevision === null && volatileSessionEdit(snapshot)) throw new ActiveSessionConflictError()
      const own = revision.unanswered ?? []
      const stillActive = () => useAuthStore.getState().user?.uid === currentUid
        && useWorkoutStore.getState().active?.sessionId === snapshot.sessionId
        && !isConfirmedClosedSessionId(snapshot.sessionId, confirmedClosedSessionIdsRef.current)

      function recordReply(savedRevision?: string) {
        const latest = readActiveSessionBackupRecord(currentUid)
        if (latest?.session.sessionId !== snapshot.sessionId || !sameBackup(revision.backup, latest)) return
        const active = useWorkoutStore.getState().active
        if (latest.baseRevision === expectedRevision && serializeActiveWorkout(latest.session) === serializeActiveWorkout(active)) {
          const sync = savedRevision
            ? { baseRevision: savedRevision, unsynced: serializeActiveWorkout(latest.session) !== serializeActiveWorkout(snapshot) }
            : { baseRevision: expectedRevision, unsynced: latest.unsynced, unanswered: revision.unanswered }
          const stored = writeActiveSessionBackup(currentUid, latest.session, sync)
          if (stored) {
            revision.backup = stored
            return
          }
        }
        if (savedRevision && latest.unsynced && active === snapshot) {
          // A smaller, unsent draft left by a full disk would win over the confirmed set on restart.
          clearActiveSessionBackup(currentUid, snapshot.sessionId)
        }
      }

      let saved: Awaited<ReturnType<typeof saveActiveSession>>
      try {
        saved = await saveActiveSession(currentUid, snapshot, expectedRevision, ...(own.length ? [own] : []))
      } catch (error) {
        const attempted = attemptedRevisionOf(error)
        if (attempted && stillActive()) {
          revision.unanswered = [...own, attempted]
          recordReply()
        }
        if (entry.edit && stillActive() && useWorkoutStore.getState().active === snapshot) {
          const backup = readActiveSessionBackupRecord(currentUid)
          const confirmed = backup?.unsynced === false && backupMatchesSession(backup, snapshot)
          if (!confirmed && (!backup || !sameBackup(revision.backup, backup))) setVolatileSessionRevision(currentUid, snapshot, revision)
          if (volatileSessionEdit(snapshot)?.uid === currentUid) {
            toast.error('Could not confirm your changes. Keep this tab open and return to the workout to retry.', { id: 'workout-not-synced' })
          }
        }
        throw error
      }
      if (!stillActive()) return saved
      revision.unanswered = undefined
      recordReply(saved.sessionRevision)
      setVolatileSessionRevision(currentUid, snapshot, null)
      if (useWorkoutStore.getState().active === snapshot && activeSessionRevisionRef.current === revision) {
        hasUnsyncedLocalChangesRef.current = false
        setMemoryOnly(false)
      }
      // Advance only this runtime's lineage; another tab's backup cannot authorize a write.
      // The listener may already have moved the base to our own landed write; that is not someone else's
      if (revision.value === expectedRevision || (revision.value !== null && own.includes(revision.value))) {
        revision.value = saved.sessionRevision
      }
      if (revision.value === saved.sessionRevision && revision.backup?.baseRevision !== saved.sessionRevision
        && useWorkoutStore.getState().active === snapshot) {
        rememberSessionConfirmation(currentUid, snapshot, saved.sessionRevision, revision.backup)
      }
      return saved
    })
  }

  function reportSessionSaveFailure(error: unknown, context: string) {
    if (error instanceof ActiveSessionConflictError) {
      setActiveSessionSyncStatus('conflict')
      return
    }
    setActiveSessionSyncStatus('failed')
    console.error(context, error)
  }

  function cancelPendingPersistence() {
    if (!timerRef.current) return
    clearTimeout(timerRef.current)
    timerRef.current = null
  }

  function setPendingIntent(intent: WorkoutClosureIntent | null) {
    closureIntentRef.current = intent
    setClosureIntent(intent)
  }

  function clearConfirmedClosure(confirmed = closureIntentRef.current) {
    if (!uid || !confirmed) return
    clearWorkoutClosureIntent(uid, confirmed)
    const current = closureIntentRef.current
    const confirmedSessionId = confirmed.session.sessionId
    if (useAuthStore.getState().user?.uid !== uid || useWorkoutStore.getState().displaced
      || current?.session.sessionId !== confirmedSessionId
      || current.action !== confirmed.action || current.createdAt !== confirmed.createdAt) return
    cancelPendingPersistence()
    const currentSession = useWorkoutStore.getState().active
    const decision = decideConfirmedClosure({
      confirmedSessionId,
      currentSessionId: currentSession?.sessionId,
      remoteSessionId: remoteSessionRef.current?.session?.sessionId,
    })
    hasUnsyncedLocalChangesRef.current = false
    setPendingIntent(null)
    setClosureState('idle')
    if (confirmed.action === 'finish') {
      useDashboardStore.getState().invalidateWorkoutResults(uid)
    }
    clearPreviousSessionsCache()
    clearSessionProgressionCache()
    if (decision === 'preserve_authoritative') {
      const remote = remoteSessionRef.current
      const authoritative = remote?.session?.sessionId !== confirmedSessionId ? remote?.session : currentSession
      if (authoritative) {
        if (remote?.session === authoritative) {
          clearClosedSessionBackup(uid, confirmed.session)
          activeSessionRevisionRef.current = { value: remote.sessionRevision }
        }
        reviewSession(authoritative, true)
        applyingRemoteRef.current = true
        activeRef.current = authoritative
        useWorkoutStore.getState().hydrateFromDoc(authoritative)
        writeSessionBackup(uid, authoritative)
      }
      return
    }
    confirmedClosedSessionIdsRef.current.add(confirmedSessionId)
    reviewSession(null)
    applyingRemoteRef.current = true
    activeRef.current = null
    clearClosedSessionBackup(uid, confirmed.session)
    useWorkoutStore.getState().clearWorkout()
  }

  function beginClosure(
    action: WorkoutClosureIntent['action'],
    session = activeRef.current,
    afterDiscard: DiscardDestination = 'train',
    waitingForSave = false,
  ): WorkoutClosureIntent | null {
    if (!uid || !session || useWorkoutStore.getState().displaced) return null
    const existing = closureIntentRef.current
    const { value, backup } = activeSessionRevisionRef.current
    const unsynced = hasUnsyncedLocalChangesRef.current
    const intent = existing
      && existing.action === action
      && existing.session.sessionId === session.sessionId
      ? existing
      : action === 'discard'
        ? {
            action, session, createdAt: Date.now(), discardRevision: value, afterDiscard, unsynced,
          }
        : {
            action, session, createdAt: Date.now(), baseRevision: value, unsynced,
            // An undo can match a clean backup that predates the save we are waiting for.
            ...(unsynced && backup && !backup.unsynced && backupMatchesSession(backup, session)
              ? { staleBackupRevision: backup.baseRevision } : {}),
          }
    // Another screen must never retry a Discard whose revision we are still waiting for.
    if (!waitingForSave && !storeClosureIntent(uid, intent, existing)) return null
    cancelPendingPersistence()
    setPendingIntent(intent)
    setClosureState('submitting')
    const wasReviewing = !!staleSessionRef.current
    reviewSession(intent.session)
    if (activeRef.current?.sessionId !== intent.session.sessionId
      || (wasReviewing && serializeActiveWorkout(activeRef.current) !== serializeActiveWorkout(intent.session))) {
      applyingRemoteRef.current = true
      activeRef.current = intent.session
      useWorkoutStore.getState().hydrateFromDoc(intent.session)
      writeSessionBackup(uid, intent.session)
    }
    return intent
  }

  function markClosureUnconfirmed() {
    cancelPendingPersistence()
    setClosureState('closure_unconfirmed')
  }

  function resumeEditing(state: 'idle' | 'closure_rejected' = 'idle') {
    if (uid && closureIntentRef.current) clearWorkoutClosureIntent(uid, closureIntentRef.current)
    setPendingIntent(null)
    setClosureState(state)
    reviewSession(useWorkoutStore.getState().active)
  }

  function deferredDiscardUpdate() {
    const latest = remoteSessionRef.current
    return latest?.deferredFor === closureIntentRef.current ? latest : null
  }

  function reviewDiscardConflict(latest: LoadedActiveSession | null) {
    const intent = closureIntentRef.current
    const current = useWorkoutStore.getState().active
    if (!uid || !latest || intent?.action !== 'discard' || current?.sessionId !== intent.session.sessionId
      || !hasUnsyncedLocalChangesRef.current) return false
    const { session } = latest
    const reason = !session ? 'closed' : session.sessionId !== current.sessionId ? 'replaced' : 'changed'
    if (reason === 'changed' && serializeActiveWorkout(current) === serializeActiveWorkout(session)) return false
    writeSessionBackup(uid, current)
    resumeEditing()
    keepDisplacedWorkout(uid, current, reason)
    setActiveSessionSyncStatus('conflict')
    setReady(true)
    return true
  }

  async function beginDiscardClosure(session: ActiveWorkout, afterDiscard: DiscardDestination = 'train') {
    if (!uid || useAuthStore.getState().user?.uid !== uid) return null
    const generation = sessionWriteGenerationRef.current
    const pending = !closureIntentRef.current && pendingSaveRevision(uid, session.sessionId, activeSessionRevisionRef.current)
    const intent = beginClosure('discard', session, afterDiscard, !!pending)
    if (intent?.action !== 'discard') return null
    if (!pending) return intent

    const revision = await pending
    if (closureIntentRef.current !== intent || useAuthStore.getState().user?.uid !== uid
      || generation !== sessionWriteGenerationRef.current) return null
    const latest = deferredDiscardUpdate()
    if (latest) {
      if (!reviewDiscardConflict(latest)) adoptServerSession(uid, latest)
      return null
    }
    const prepared = { ...intent, discardRevision: revision ?? intent.discardRevision, unsynced: hasUnsyncedLocalChangesRef.current }
    if (!storeClosureIntent(uid, prepared, null)) {
      resumeEditing()
      return null
    }
    setPendingIntent(prepared)
    return prepared
  }

  async function prepareFinishClosure(
    intent: WorkoutClosureIntent,
  ): Promise<PrepareFinishClosureResult> {
    if (!uid || closureIntentRef.current !== intent || intent.action !== 'finish') {
      return { status: 'failed' }
    }

    // The SDK keeps retrying an offline transaction for about 20 s before it fails.
    if (!navigator.onLine) {
      resumeEditing()
      setActiveSessionSyncStatus('failed')
      return { status: 'failed' }
    }

    const write = captureSessionWrite(
      intent.session.sessionId,
      sessionWriteGenerationRef.current,
      ++sessionWriteOperationRef.current,
    )
    try {
      const saved = await saveSessionWithRevision(uid, intent.session, write.generation)
      if (
        closureIntentRef.current !== intent
        || !isSessionWriteCurrent(
          write,
          sessionWriteGenerationRef.current,
          sessionWriteOperationRef.current,
          confirmedClosedSessionIdsRef.current,
        )
      ) return { status: 'failed' }
      const preparedIntent = { ...intent, sessionRevision: saved.sessionRevision }
      hasUnsyncedLocalChangesRef.current = false
      setActiveSessionSyncStatus('idle')
      if (!storeClosureIntent(uid, preparedIntent, intent)) {
        resumeEditing()
        return { status: 'failed' }
      }
      setPendingIntent(preparedIntent)
      return { status: 'ready', sessionRevision: saved.sessionRevision }
    } catch (error) {
      if (
        closureIntentRef.current !== intent
        || !isSessionWriteCurrent(
          write,
          sessionWriteGenerationRef.current,
          sessionWriteOperationRef.current,
          confirmedClosedSessionIdsRef.current,
        )
      ) return { status: 'failed' }
      resumeEditing()
      reportSessionSaveFailure(error, '[prepare workout closure error]')
      return { status: 'failed' }
    }
  }

  function markSessionMismatch() {
    cancelPendingPersistence()
    setClosureState('session_mismatch')
  }

  async function markClosureError(error: WorkoutClosureError): Promise<ClosureFailureState | null> {
    cancelPendingPersistence()
    const failure = classifyClosureFailure(error)
    if (failure === 'closure_rejected') {
      if (!reviewDiscardConflict(deferredDiscardUpdate())) resumeEditing(failure)
      return failure
    }
    setClosureState(failure)
    if (
      failure === 'session_mismatch'
      || failure === 'closure_conflict'
      || failure === 'active_session_changed'
    ) {
      const reloaded = await reloadCurrentSession()
      if (!reloaded && failure === 'active_session_changed') {
        return null
      }
    }
    return failure
  }

  function reloadAuthentication() {
    cancelPendingPersistence()
    window.location.reload()
  }

  function adoptServerSession(currentUid: string, authoritative: LoadedActiveSession) {
    const { displaced } = useWorkoutStore.getState()
    const authoritativeSession = authoritative.session
    const backup = readActiveSessionBackupRecord(currentUid)
    const known = displaced
      ? volatileSessionEdit(displaced.session)?.revision.backup
      : activeSessionRevisionRef.current.backup
    const owned = (backup && sameBackup(known, backup)) || (displaced && backupMatchesSession(backup, displaced.session))
    activeSessionRevisionRef.current = { value: authoritative.sessionRevision }
    const previousSession = displaced?.session ?? closureIntentRef.current?.session ?? activeRef.current
    if (closureIntentRef.current) clearWorkoutClosureIntent(currentUid, closureIntentRef.current)
    if (previousSession && (!backup?.unsynced || owned)) clearActiveSessionBackup(currentUid, previousSession.sessionId)
    setPendingIntent(null)
    setClosureState('idle')
    reviewSession(authoritativeSession)
    remoteSessionRef.current = authoritative
    hasUnsyncedLocalChangesRef.current = false
    setMemoryOnly(false)
    applyingRemoteRef.current = true
    activeRef.current = authoritativeSession
    if (authoritativeSession) {
      useWorkoutStore.getState().hydrateFromDoc(authoritativeSession)
      writeSessionBackup(currentUid, authoritativeSession)
    } else {
      useWorkoutStore.getState().clearWorkout()
    }
    setActiveSessionSyncStatus('idle')
    setReady(true)
    if (displaced && hasStoredClosure(currentUid)) setClosureReadAttempt(attempt => attempt + 1)
  }

  async function reloadCurrentSession(): Promise<boolean> {
    if (!uid) return false
    const { displaced } = useWorkoutStore.getState()
    cancelPendingPersistence()
    const generation = sessionWriteGenerationRef.current
    setActiveSessionSyncStatus('retrying')
    setReady(false)
    try {
      const authoritative = await loadActiveSessionFromServer(uid)
      if (!isSessionWriteGenerationCurrent(generation, sessionWriteGenerationRef.current)
        || useAuthStore.getState().user?.uid !== uid || displaced !== useWorkoutStore.getState().displaced) return false
      if (!reviewDiscardConflict(authoritative)) adoptServerSession(uid, authoritative)
      return true
    } catch (error) {
      if (!isSessionWriteGenerationCurrent(generation, sessionWriteGenerationRef.current)) return false
      setActiveSessionSyncStatus('failed')
      setReady(true)
      console.error('[active session reload error]', error)
      return false
    }
  }

  function retryClosureRead() {
    setReady(false)
    setClosureReadAttempt((attempt) => attempt + 1)
  }

  const startNewSession = useCallback(async (): Promise<void> => {
    if (!uid || closureIntentRef.current || startingSessionRef.current || useWorkoutStore.getState().displaced) return
    if (useWorkoutStore.getState().active) {
      setReady(true)
      return
    }

    const generation = sessionWriteGenerationRef.current
    applyingRemoteRef.current = true
    useWorkoutStore.getState().startWorkout()
    const candidate = useWorkoutStore.getState().active
    activeRef.current = candidate
    if (!candidate) return
    startingSessionRef.current = candidate
    const isPending = () => startingSessionRef.current === candidate
    const ownsClaim = () => isPending() && isSessionWriteGenerationCurrent(generation, sessionWriteGenerationRef.current)
    const releaseClaim = () => {
      if (isPending()) startingSessionRef.current = null
      if (pendingStarts.get(uid) === releaseClaim) pendingStarts.delete(uid)
      stopWatchingSession()
      stopWatchingAccount()
    }
    const stopWatchingSession = useWorkoutStore.subscribe(({ active }) => {
      if (active && active !== candidate) releaseClaim()
    })
    const stopWatchingAccount = useAuthStore.subscribe(({ user }) => {
      if (user?.uid !== uid) releaseClaim()
    })
    pendingStarts.set(uid, releaseClaim)

    setReady(false)
    setActiveSessionSyncStatus('retrying')
    try {
      const claimed = await claimActiveSession(uid, candidate, isPending)
      if (!ownsClaim()) return
      activeSessionRevisionRef.current.value = claimed.sessionRevision
      reviewSession(claimed.session, true)
      remoteSessionRef.current = claimed
      hasUnsyncedLocalChangesRef.current = false
      applyingRemoteRef.current = true
      activeRef.current = claimed.session
      useWorkoutStore.getState().hydrateFromDoc(claimed.session)
      writeSessionBackup(uid, claimed.session)
      setActiveSessionSyncStatus('idle')
      setReady(true)
    } catch (error) {
      if (!ownsClaim()) return
      applyingRemoteRef.current = true
      activeRef.current = null
      useWorkoutStore.getState().clearWorkout()
      clearActiveSessionBackup(uid, candidate.sessionId)
      setActiveSessionSyncStatus('failed')
      setReady(true)
      console.error('[active session claim error]', error)
    } finally {
      releaseClaim()
    }
  }, [uid])

  useEffect(() => {
    if (!uid || ready) return
    const timeout = window.setTimeout(() => {
      setActiveSessionSyncStatus('failed')
    }, ACTIVE_SESSION_READY_TIMEOUT_MS)
    return () => window.clearTimeout(timeout)
  }, [ready, uid])

  useEffect(() => {
    const sessionWriteGeneration = sessionWriteGenerationRef.current + 1
    sessionWriteGenerationRef.current = sessionWriteGeneration
    startingSessionRef.current = null
    activeSessionRevisionRef.current = { value: null }
    confirmedClosedSessionIdsRef.current = new Set()
    if (!uid) {
      setReady(true)
      return () => {
        if (sessionWriteGenerationRef.current === sessionWriteGeneration) {
          sessionWriteGenerationRef.current += 1
        }
      }
    }

    const currentUid = uid
    const { hydrateFromDoc, clearWorkout, active, displaced } = useWorkoutStore.getState()
    const held = volatileSessionEdit(active)
    if ((held && held.uid !== currentUid) || (displaced && displaced.uid !== currentUid)) clearWorkout()
    const currentAtMount = useWorkoutStore.getState().active
    activeRef.current = currentAtMount
    const backupAtMount = readActiveSessionBackupRecord(currentUid)
    let intentAtMount: WorkoutClosureIntent | null
    try {
      intentAtMount = recoverClosureIntent(currentUid, backupAtMount, held?.uid === currentUid ? currentAtMount : null)
    } catch (error) {
      console.error('[workout closure storage error]', error)
      closureIntentRef.current = null
      setClosureIntent(null)
      setClosureState(error instanceof DamagedClosureError ? 'storage_damaged' : 'storage_unreadable')
      setReady(true)
      return
    }
    closureIntentRef.current = intentAtMount
    setClosureIntent(intentAtMount)
    setClosureState(intentAtMount ? 'closure_unconfirmed' : 'idle')
    const mountedSessionId = currentAtMount?.sessionId ?? backupAtMount?.session.sessionId
    const queue = pendingSessionSave(currentUid, mountedSessionId)
    const heldRevision = held?.uid === currentUid ? held.revision : undefined
    setMemoryOnly(!intentAtMount && Boolean(heldRevision))
    const pendingEdit = Boolean(heldRevision) || isPendingNavigationEdit(queue, backupAtMount)
    const matchingBackup = backupAtMount?.session.sessionId === mountedSessionId ? backupAtMount : null
    hasUnsyncedLocalChangesRef.current = pendingEdit || matchingBackup?.unsynced === true
    const queuedRevision = queue && (!queue.edit || pendingEdit) ? queue.revision : undefined
    const confirmed = intentAtMount || matchingBackup?.unsynced
      ? null
      : confirmedSessionRevision(currentUid, currentAtMount, backupAtMount)
    activeSessionRevisionRef.current = heldRevision ?? queuedRevision ?? {
      value: confirmed ?? matchingBackup?.baseRevision ?? null,
      unanswered: confirmed ? undefined : matchingBackup?.unanswered,
      backup: backupAtMount,
    }
    setReady(false)
    reviewSession(intentAtMount?.session ?? null, true)
    remoteSessionRef.current = null

    // A launch retry or another tab can confirm a newer revision before this tab's listener.
    const useBackupRevision = !confirmed && !queuedRevision && currentAtMount && matchingBackup?.baseRevision
      && !backupMatchesSession(matchingBackup, currentAtMount)
    if (!intentAtMount && !useWorkoutStore.getState().displaced && !pendingEdit && matchingBackup
      && (matchingBackup.unsynced || useBackupRevision)) {
      if (matchingBackup.displaced) keepDisplacedWorkout(currentUid, matchingBackup.session, matchingBackup.displaced)
      else hydrateFromDoc(matchingBackup.session)
      activeRef.current = useWorkoutStore.getState().active
    }
    if (!intentAtMount && useWorkoutStore.getState().displaced) {
      hasUnsyncedLocalChangesRef.current = false
      setActiveSessionSyncStatus('conflict')
      setReady(true)
    }
    if (intentAtMount) {
      const stale = intentAtMount.action === 'finish' && intentAtMount.staleBackupRevision !== undefined
        && intentAtMount.staleBackupRevision === backupAtMount?.baseRevision
      const matches = !stale && backupMatchesSession(backupAtMount, intentAtMount.session)
      const revision = intentAtMount.action === 'finish' ? intentAtMount.sessionRevision : intentAtMount.discardRevision
      if (revision !== undefined) activeSessionRevisionRef.current.value = revision
      else if (intentAtMount.action === 'finish' && !matches && !heldRevision) {
        activeSessionRevisionRef.current = { value: intentAtMount.baseRevision ?? null, backup: backupAtMount }
      }
      const pendingChanges = Boolean(heldRevision) || (matches && backupAtMount?.unsynced === true)
      hasUnsyncedLocalChangesRef.current = intentAtMount.action === 'finish'
        ? !intentAtMount.sessionRevision && (pendingChanges || !matches)
        : intentAtMount.unsynced === true || pendingChanges
      hydrateFromDoc(intentAtMount.session)
      // Hydration assigns client IDs. Keep any volatile edit on the object the next screen will read.
      activeRef.current = useWorkoutStore.getState().active!
      if (!matchingBackup || matches || hasUnsyncedLocalChangesRef.current) writeSessionBackup(currentUid, activeRef.current)
    }

    function persistSession(snapshot: ActiveWorkout, finalWrite = false) {
      if (!isSessionWriteGenerationCurrent(
        sessionWriteGeneration,
        sessionWriteGenerationRef.current,
      ) || isConfirmedClosedSessionId(
        snapshot.sessionId,
        confirmedClosedSessionIdsRef.current,
      )) return
      if (!shouldPersistActiveSession(snapshot, closureIntentRef.current)) return
      const write = captureSessionWrite(
        snapshot.sessionId,
        sessionWriteGeneration,
        ++sessionWriteOperationRef.current,
      )
      void saveSessionWithRevision(currentUid, snapshot, sessionWriteGeneration, finalWrite)
        .then(() => {
          if (!isSessionWriteCurrent(
            write,
            sessionWriteGenerationRef.current,
            sessionWriteOperationRef.current,
            confirmedClosedSessionIdsRef.current,
          )) return
          if (shouldResolveActiveSessionSyncFailure({
            writeSucceeded: true,
            authoritative: false,
            reconciliationResolved: false,
          })) setActiveSessionSyncStatus('idle')
        })
        .catch((error: unknown) => {
          if (!isSessionWriteCurrent(
            write,
            sessionWriteGenerationRef.current,
            sessionWriteOperationRef.current,
            confirmedClosedSessionIdsRef.current,
          )) return
          reportSessionSaveFailure(error, '[active session save error]')
        })
    }

    let deferredReturn: SessionVisit | null = null
    function reviewAfterOtherTab() {
      if (!deferredReturn || hasStoredClosure(currentUid)) return
      const visit = deferredReturn
      deferredReturn = null
      const { active, displaced } = useWorkoutStore.getState()
      if (displaced || closureIntentRef.current || staleSessionRef.current
        || startingSessionRef.current || useAuthStore.getState().user?.uid !== currentUid
        || sessionVisit(visit, active) !== visit) return
      visitRef.current = visit
      reviewSession(active)
    }

    let retriedEdit: ActiveWorkout | undefined
    const unsubscribeRemote = subscribeToActiveSession(
      currentUid,
      ({ session, sessionRevision, fromCache, hasPendingWrites }) => {
        if (useWorkoutStore.getState().displaced) return
        reviewAfterOtherTab()
        const authoritative = isAuthoritativeActiveSessionSnapshot({ fromCache, hasPendingWrites })
        const confirmedRemoteSessionId = authoritative && !session
          ? remoteSessionRef.current?.session?.sessionId
          : undefined
        const observesConfirmedSessionDeletion = Boolean(
          confirmedRemoteSessionId
          && confirmedClosedSessionIdsRef.current.has(confirmedRemoteSessionId),
        )
        if (authoritative && isConfirmedClosedSessionId(
          session?.sessionId,
          confirmedClosedSessionIdsRef.current,
        )) {
          setReady(true)
          return
        }
        if (authoritative) {
          // Listen can confirm a start before its transaction answers. Edits from then on belong to the listener.
          if (startingSessionRef.current && !session) return
          if (session) pendingStarts.get(currentUid)?.()
          remoteSessionRef.current = { session, sessionRevision }
        }
        const current = useWorkoutStore.getState().active
        if (observesConfirmedSessionDeletion
          && current
          && current.sessionId !== confirmedRemoteSessionId) {
          setReady(true)
          return
        }
        const intent = closureIntentRef.current
        const preparedFinish = intent?.action === 'finish' && intent.sessionRevision
        if (authoritative && current && session?.sessionId !== current.sessionId
          && hasUnsyncedLocalChangesRef.current && !preparedFinish) {
          // A deletion or replacement can precede either a successful Discard or a rejection.
          if (intent?.action === 'discard') {
            remoteSessionRef.current = { session, sessionRevision, deferredFor: intent }
            setReady(true)
            return
          }
          if (intent) {
            clearWorkoutClosureIntent(currentUid, intent)
            setPendingIntent(null)
            setClosureState('idle')
          }
          cancelPendingPersistence()
          sessionWriteOperationRef.current += 1
          reviewSession(null)
          keepDisplacedWorkout(currentUid, current, session ? 'replaced' : 'closed')
          setActiveSessionSyncStatus('conflict')
          setReady(true)
          return
        }
        const currentSerialized = serializeActiveWorkout(current)
        const nextSerialized = serializeActiveWorkout(session)
        // A later edit cannot authorize an earlier closure to overwrite it.
        if (authoritative && intent && session?.sessionId === intent.session.sessionId && currentSerialized !== nextSerialized) {
          setReady(true)
          return
        }
        // The pre-save snapshot still matches an undo until the first write lands.
        if (authoritative && current && hasUnsyncedLocalChangesRef.current && currentSerialized === nextSerialized
          && sessionRevision === activeSessionRevisionRef.current.value
          && pendingSaveRevision(currentUid, current.sessionId, activeSessionRevisionRef.current)) {
          setReady(true)
          return
        }
        const preserveLocalBaseRevision = Boolean(
          authoritative
          && current?.sessionId === session?.sessionId
          && hasUnsyncedLocalChangesRef.current
          && currentSerialized !== nextSerialized,
        )
        if (authoritative && !preserveLocalBaseRevision) {
          if (current && currentSerialized === nextSerialized) confirmVolatileSessionEdit(currentUid, current)
          setMemoryOnly(false)
          if (queue && pendingEdit) queue.edit = null
          if (current?.sessionId !== session?.sessionId) {
            activeSessionRevisionRef.current = { value: sessionRevision ?? null, backup: activeSessionRevisionRef.current.backup }
          } else {
            activeSessionRevisionRef.current.value = sessionRevision ?? null
          }
        }
        const decision = decideRemoteSessionSync({
          localSession: current,
          remoteSession: session,
          closureIntent: closureIntentRef.current,
          remoteSessionIsStale: session ? isActiveSessionStale(session) : false,
          authoritative,
        })
        if (!authoritative) {
          // A cached copy becomes editable only with a known base revision. Otherwise its first edit would be saved
          // against a revision the server never had and report a false conflict.
          const revisionKnown = activeSessionRevisionRef.current.value !== null
          if (!startingSessionRef.current && (closureIntentRef.current || (current && revisionKnown))) {
            if (!closureIntentRef.current && !staleSessionRef.current) reviewSession(current)
            setReady(true)
          }
          return
        }

        if (session && decision === 'review_stale_remote') {
          reviewSession(session)
          writeSessionBackup(currentUid, session, false)
          setReady(true)
          return
        } else if (session && decision === 'accept_remote') {
          reviewSession(session)
          applyingRemoteRef.current = true
          hasUnsyncedLocalChangesRef.current = false
          activeRef.current = session
          hydrateFromDoc(session)
          writeSessionBackup(currentUid, session, false)
          if (closureIntentRef.current) {
            clearWorkoutClosureIntent(currentUid, closureIntentRef.current)
            setPendingIntent(null)
            setClosureState('idle')
          }
        } else if (session) {
          const matchingIntent = intent?.session.sessionId === session.sessionId
          const retained = current && hasUnsyncedLocalChangesRef.current ? current : session
          if (!matchingIntent && reviewSession(retained)) {
            writeSessionBackup(currentUid, retained, hasUnsyncedLocalChangesRef.current)
            setReady(true)
            return
          }

          if (!matchingIntent && current && hasUnsyncedLocalChangesRef.current && currentSerialized !== nextSerialized) {
            writeSessionBackup(currentUid, current)
            // Metadata updates can repeat the same snapshot after a failed transaction.
            const refreshingStart = current.startedAt !== session.startedAt
              && pendingSaveRevision(currentUid, current.sessionId, activeSessionRevisionRef.current)
            if (!timerRef.current && !refreshingStart && retriedEdit !== current) {
              retriedEdit = current
              persistSession(current)
            }
            setReady(true)
            return
          }
          if (!matchingIntent && currentSerialized !== nextSerialized) {
            applyingRemoteRef.current = true
            hasUnsyncedLocalChangesRef.current = false
            activeRef.current = session
            hydrateFromDoc(session)
          } else {
            hasUnsyncedLocalChangesRef.current = false
          }
          writeSessionBackup(currentUid, matchingIntent ? closureIntentRef.current!.session : session, false)
        } else if (decision === 'retain_closure_snapshot') {
          hasUnsyncedLocalChangesRef.current = false
          const pendingSnapshot = closureIntentRef.current?.session
          if (pendingSnapshot) {
            applyingRemoteRef.current = true
            activeRef.current = pendingSnapshot
            hydrateFromDoc(pendingSnapshot)
            writeSessionBackup(currentUid, pendingSnapshot)
            // The finish request deletes the session before it answers; only a closure without a request in
            // flight is unconfirmed.
            if (closureStateRef.current !== 'submitting') setClosureState('closure_unconfirmed')
          }
        } else if (decision === 'clear_local') {
          hasUnsyncedLocalChangesRef.current = false
          reviewSession(null)
          if (current) {
            clearClosedSessionBackup(currentUid, current)
            applyingRemoteRef.current = true
            activeRef.current = null
            clearWorkout()
          }
        } else if (current && !closureIntentRef.current) {
          writeSessionBackup(currentUid, current)
          persistSession(current)
        }
        const reconciliationResolved = authoritative && (
          decision === 'clear_local'
          || decision === 'accept_remote'
          || (decision === 'keep_local' && currentSerialized === nextSerialized)
        )
        if (shouldResolveActiveSessionSyncFailure({
          writeSucceeded: false,
          authoritative,
          reconciliationResolved,
        })) setActiveSessionSyncStatus('idle')
        setReady(true)
      },
      (error) => {
        console.error('[activeSession subscribe error]', error)
        setActiveSessionSyncStatus('failed')
        if (closureIntentRef.current) {
          setReady(true)
          return
        }
        if (useWorkoutStore.getState().displaced) return
        const current = useWorkoutStore.getState().active
        const backup = readActiveSessionBackup(currentUid)
        if (!current && backup) {
          activeRef.current = backup
          hydrateFromDoc(backup)
        }
        if (!staleSessionRef.current) reviewSession(useWorkoutStore.getState().active)
        setReady(true)
      },
    )

    const unsubscribe = useWorkoutStore.subscribe((state, previousState) => {
      if (state.active === previousState.active) return
      activeRef.current = state.active
      cancelPendingPersistence()
      if (applyingRemoteRef.current) {
        applyingRemoteRef.current = false
        return
      }
      deferredReturn = null
      if (!state.active) {
        hasUnsyncedLocalChangesRef.current = false
        return
      }
      const snapshot = state.active
      if (isConfirmedClosedSessionId(
        snapshot.sessionId,
        confirmedClosedSessionIdsRef.current,
      )) return
      if (!shouldPersistActiveSession(snapshot, closureIntentRef.current)) return
      hasUnsyncedLocalChangesRef.current = true
      writeSessionBackup(currentUid, snapshot)
      timerRef.current = setTimeout(() => { timerRef.current = null; persistSession(snapshot) }, 400)
    })

    function flushPendingSession(finalWrite = false) {
      const snapshot = activeRef.current
      if (!snapshot || !hasUnsyncedLocalChangesRef.current || isConfirmedClosedSessionId(snapshot.sessionId, confirmedClosedSessionIdsRef.current)) return
      if (!finalWrite && !timerRef.current && pendingSaveRevision(currentUid, snapshot.sessionId, activeSessionRevisionRef.current)) return
      cancelPendingPersistence()
      if (!shouldPersistActiveSession(snapshot, closureIntentRef.current) || hasStoredClosure(currentUid)) return
      if (finalWrite && useAuthStore.getState().user?.uid !== currentUid) return
      const known = activeSessionRevisionRef.current.backup
      const backup = readActiveSessionBackupRecord(currentUid)
      if (!canFlushEdit(snapshot, activeSessionRevisionRef.current, backup)) return
      if (known?.session !== snapshot && (backup || !known)) {
        writeSessionBackup(currentUid, snapshot, hasUnsyncedLocalChangesRef.current, backup ? 'replace' : 'if-empty')
      }
      persistSession(snapshot, finalWrite)
    }

    function handleVisibilityChange() {
      if (document.visibilityState === 'hidden') return flushPendingSession()
      deferredReturn = null
      const { active, displaced } = useWorkoutStore.getState()
      if (displaced || startingSessionRef.current || useAuthStore.getState().user?.uid !== currentUid) return
      if (closureIntentRef.current) {
        reviewSession(closureIntentRef.current.session, true)
        return
      }
      if (!active || !isActiveSessionStale(active) || staleSessionRef.current
        || isConfirmedClosedSessionId(active.sessionId, confirmedClosedSessionIdsRef.current)) return
      if (hasStoredClosure(currentUid)) deferredReturn = sessionVisit(null, active)
      else reviewSession(active, true)
    }

    const handlePageHide = () => flushPendingSession()
    // A save that failed offline is otherwise only sent again with the next change or a reload.
    // Only this tab's own unsent edits: the backup flag is shared by every open tab.
    const handleOnline = () => {
      if (hasUnsyncedLocalChangesRef.current && (volatileSessionEdit(activeRef.current)?.uid === currentUid
        || readActiveSessionBackupRecord(currentUid)?.unsynced !== false)) flushPendingSession()
    }
    window.addEventListener('storage', reviewAfterOtherTab)
    window.addEventListener('pagehide', handlePageHide)
    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      if (hasUnsyncedLocalChangesRef.current) flushPendingSession(true)
      unsubscribeRemote()
      unsubscribe()
      window.removeEventListener('storage', reviewAfterOtherTab)
      window.removeEventListener('pagehide', handlePageHide)
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (sessionWriteGenerationRef.current === sessionWriteGeneration) {
        sessionWriteGenerationRef.current += 1
      }
    }
  }, [uid, closureReadAttempt])

  async function continueStaleSession(): Promise<StaleSessionOperationResult> {
    if (!uid || !staleSessionRef.current || closureIntentRef.current) {
      return IGNORED_STALE_SESSION_OPERATION
    }
    const refreshed = refreshStaleActiveSession(staleSessionRef.current)
    reviewSession(refreshed)
    applyingRemoteRef.current = true
    hasUnsyncedLocalChangesRef.current = true
    useWorkoutStore.getState().hydrateFromDoc(refreshed)
    const refreshedSession = useWorkoutStore.getState().active
    if (!refreshedSession) return IGNORED_STALE_SESSION_OPERATION
    writeSessionBackup(uid, refreshedSession)
    const write = captureSessionWrite(
      refreshedSession.sessionId,
      sessionWriteGenerationRef.current,
      ++sessionWriteOperationRef.current,
    )
    try {
      await saveSessionWithRevision(
        uid,
        refreshedSession,
        sessionWriteGenerationRef.current,
      )
    } catch (error) {
      if (!isSessionWriteCurrent(
        write,
        sessionWriteGenerationRef.current,
        sessionWriteOperationRef.current,
        confirmedClosedSessionIdsRef.current,
      )) return IGNORED_STALE_SESSION_OPERATION
      hasUnsyncedLocalChangesRef.current = true
      reportSessionSaveFailure(error, '[continue stale session persistence error]')
      return FAILED_STALE_SESSION_SYNC_OPERATION
    }
    if (!isSessionWriteCurrent(
      write,
      sessionWriteGenerationRef.current,
      sessionWriteOperationRef.current,
      confirmedClosedSessionIdsRef.current,
    )) return IGNORED_STALE_SESSION_OPERATION
    setActiveSessionSyncStatus('idle')
    return COMPLETED_STALE_SESSION_OPERATION
  }

  async function discardStaleSession() {
    const pendingStaleDiscard = closureIntentRef.current?.action === 'discard'
      ? closureIntentRef.current.session
      : null
    const session = staleSessionRef.current ?? pendingStaleDiscard
    if (!uid || !session) return IGNORED_STALE_SESSION_OPERATION
    const sessionWriteGeneration = sessionWriteGenerationRef.current
    const intent = await beginDiscardClosure(session, 'restart')
    if (!intent || useAuthStore.getState().user?.uid !== uid
      || sessionWriteGeneration !== sessionWriteGenerationRef.current) return IGNORED_STALE_SESSION_OPERATION
    try {
      const result = await discardStaleSessionLifecycle({
        session: intent.session,
        sessionRevision: intent.discardRevision ?? null,
        clearConfirmed: () => {
          if (!isSessionWriteGenerationCurrent(
            sessionWriteGeneration,
            sessionWriteGenerationRef.current,
          )) {
            clearWorkoutClosureIntent(uid, intent)
            if (backupMatchesSession(readActiveSessionBackupRecord(uid), intent.session)) {
              clearActiveSessionBackup(uid, intent.session.sessionId)
            }
            if (useAuthStore.getState().user?.uid === uid
              && serializeActiveWorkout(useWorkoutStore.getState().active) === serializeActiveWorkout(intent.session)) {
              useWorkoutStore.getState().clearWorkout()
            }
            return
          }
          clearConfirmedClosure(intent)
          if (confirmedClosedSessionIdsRef.current.has(intent.session.sessionId)) {
            activeSessionRevisionRef.current.value = null
          }
        },
        startReplacement: () => {
          if (useAuthStore.getState().user?.uid !== uid || !isSessionWriteGenerationCurrent(
            sessionWriteGeneration,
            sessionWriteGenerationRef.current,
          )) return null
          const pendingSessionId = intent.session.sessionId
          const currentSessionId = useWorkoutStore.getState().active?.sessionId
          const remoteSessionId = remoteSessionRef.current?.session?.sessionId
          if (!canCreateStaleReplacement(
            { status: 'discarded' },
            { confirmedSessionId: pendingSessionId, currentSessionId, remoteSessionId },
          )) return null
          useWorkoutStore.getState().startWorkout()
          const createdSession = useWorkoutStore.getState().active
          activeRef.current = createdSession
          return createdSession
        },
        persistReplacement: async (createdSession) => {
          if (!isSessionWriteGenerationCurrent(
            sessionWriteGeneration,
            sessionWriteGenerationRef.current,
          ) || isConfirmedClosedSessionId(
            createdSession.sessionId,
            confirmedClosedSessionIdsRef.current,
          )) return
          const write = captureSessionWrite(
            createdSession.sessionId,
            sessionWriteGeneration,
            ++sessionWriteOperationRef.current,
          )
          writeSessionBackup(uid, createdSession)
          try {
            await saveSessionWithRevision(uid, createdSession, sessionWriteGeneration)
            if (!isSessionWriteCurrent(
              write,
              sessionWriteGenerationRef.current,
              sessionWriteOperationRef.current,
              confirmedClosedSessionIdsRef.current,
            )) return
            setActiveSessionSyncStatus('idle')
          } catch (error) {
            if (!isSessionWriteCurrent(
              write,
              sessionWriteGenerationRef.current,
              sessionWriteOperationRef.current,
              confirmedClosedSessionIdsRef.current,
            )) return
            reportSessionSaveFailure(error, '[persist stale replacement error]')
          }
        },
      })
      if (!isSessionWriteGenerationCurrent(
        sessionWriteGeneration,
        sessionWriteGenerationRef.current,
      )) return IGNORED_STALE_SESSION_OPERATION
      if (result.status === 'closure_unconfirmed') markClosureUnconfirmed()
      return result
    } catch (error) {
      if (!isSessionWriteGenerationCurrent(
        sessionWriteGeneration,
        sessionWriteGenerationRef.current,
      )) return IGNORED_STALE_SESSION_OPERATION
      if (error instanceof WorkoutClosureError) await markClosureError(error)
      else markClosureUnconfirmed()
      throw error
    }
  }

  async function retryActiveSessionSync(): Promise<void> {
    if (!uid || !activeRef.current || closureIntentRef.current) return
    if (isConfirmedClosedSessionId(
      activeRef.current.sessionId,
      confirmedClosedSessionIdsRef.current,
    )) return
    cancelPendingPersistence()
    const snapshot = activeRef.current
    const write = captureSessionWrite(
      snapshot.sessionId,
      sessionWriteGenerationRef.current,
      ++sessionWriteOperationRef.current,
    )
    writeSessionBackup(uid, snapshot)
    setActiveSessionSyncStatus('retrying')
    try {
      await saveSessionWithRevision(
        uid,
        snapshot,
        sessionWriteGenerationRef.current,
      )
      if (!isSessionWriteCurrent(
        write,
        sessionWriteGenerationRef.current,
        sessionWriteOperationRef.current,
        confirmedClosedSessionIdsRef.current,
      )) return
      setActiveSessionSyncStatus('idle')
    } catch (error) {
      if (!isSessionWriteCurrent(
        write,
        sessionWriteGenerationRef.current,
        sessionWriteOperationRef.current,
        confirmedClosedSessionIdsRef.current,
      )) return
      reportSessionSaveFailure(error, '[active session retry error]')
    }
  }

  return {
    activeSessionSyncStatus: memoryOnly && ready && (activeSessionSyncStatus === 'idle' || activeSessionSyncStatus === 'failed')
      ? 'unsaved' as const
      : activeSessionSyncStatus,
    beginClosure,
    beginDiscardClosure,
    closureIntent,
    closureState,
    confirmClosure: clearConfirmedClosure,
    continueStaleSession,
    discardStaleSession,
    isBackedUp,
    markClosureUnconfirmed,
    markClosureError,
    markSessionMismatch,
    prepareFinishClosure,
    ready,
    reloadCurrentSession,
    reloadAuthentication,
    retryActiveSessionSync,
    retryClosureRead,
    startNewSession,
    staleSession,
  }
}
