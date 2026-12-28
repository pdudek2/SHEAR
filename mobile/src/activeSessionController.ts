import {
  addExercise,
  addSet,
  cutRest,
  adjustSetValue,
  removeExercise,
  removeSet,
  setLabel,
  setSetDone,
  updateSetValue,
  applyWeightCorrection,
  startWeightCorrection,
  applyOverload,
  logOpenSets,
  prefillSets,
  prefillWeights,
  replaceExercise,
  type SetField,
} from './setMutations'
import {
  type PendingSessionWrite,
  type SessionDraft,
  type TwoSlotSessionJournal,
} from './sessionJournal'
import { createLocalId, parseSessionDocument, type ActiveWorkout, type ExerciseSource, type Units } from './session'
import type { WeightCorrection } from '../../src/shared/nextSessionRecommendation'
import { refreshStaleActiveSession } from '../../src/shared/sessionDuration'
import type { CutChoice } from '../../src/shared/sessionCut'
import type { ExerciseMeta } from '../../src/shared/nextSessionRecommendation'

export interface SessionSnapshot {
  exists: boolean
  data: unknown
  fromCache: boolean
  hasPendingWrites: boolean
}

export type SessionSyncStatus = 'saved' | 'local' | 'saving' | 'failed' | 'conflict' | 'storage-error'
export type SessionConflictKind = 'changed' | 'replaced' | 'closed'
export type EditTarget = readonly [action: string, exerciseId?: string, setId?: string]

export function hasRejectedSetValue(targets: readonly EditTarget[] | undefined, exerciseId: string, setId: string): boolean {
  return targets?.some(([action, exercise, set]) => (action === 'weight' || action === 'reps')
    && exercise === exerciseId && set === setId) ?? false
}

export type ActiveSessionState =
  | { status: 'loading'; session: null; units: Units }
  | { status: 'cache-miss'; session: null; units: Units }
  | { status: 'empty'; session: null; units: Units }
  | {
    status: 'ready'
    session: ActiveWorkout
    units: Units
    stale: boolean
    syncStatus: SessionSyncStatus
    conflict?: SessionConflictKind
    canRetryStorage?: true
    rejectedEdits?: readonly EditTarget[]
  }
  | { status: 'error'; session: null; units: Units; message: string }

const STORAGE_RETRY_MS = 2_000

const INITIAL_SESSION_STATE: ActiveSessionState = { status: 'loading', session: null, units: 'kg' }

export function stateForAccount(
  currentUid: string | null,
  stateOwnerUid: string | null,
  state: ActiveSessionState,
): ActiveSessionState {
  return currentUid === stateOwnerUid ? state : INITIAL_SESSION_STATE
}

export type SubscribeToSession = (
  uid: string,
  onSnapshot: (snapshot: SessionSnapshot) => void,
  onError: (error: unknown) => void,
) => () => void

export type SaveActiveSession = (
  uid: string,
  session: ActiveWorkout,
  expectedRevision: string | null,
  requestRevision: string,
) => Promise<void>

export interface ActiveSessionControllerDependencies {
  subscribe: SubscribeToSession
  readUnits: (uid: string) => Promise<Units>
  save: SaveActiveSession
  createRevision: () => string
  isConflictError: (error: unknown) => boolean
  isTransientError: (error: unknown) => boolean
  journal: TwoSlotSessionJournal
  // How long log all and finish holds the session for its save; a finish request gives up after the same 15 s.
  finishWaitMs?: number
}

function errorMessage(error: unknown): string {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : ''
  if (code.includes('permission-denied')) return 'You no longer have permission to read this session.'
  if (error instanceof Error && error.name === 'SessionDataError') return `The session data is invalid. ${error.message}`
  return 'The active session could not be loaded.'
}

function sameContent(left: ActiveWorkout, right: ActiveWorkout): boolean {
  return left.sessionId === right.sessionId && left.startedAt === right.startedAt && (left.label ?? '') === (right.label ?? '')
    && JSON.stringify(left.exercises) === JSON.stringify(right.exercises) && JSON.stringify(left.compression ?? null) === JSON.stringify(right.compression ?? null)
}

function sameTarget([action, exerciseId, setId]: EditTarget, target: EditTarget): boolean {
  return action === target[0] && exerciseId === target[1] && setId === target[2]
}

function requestedLogs(before: ActiveWorkout, after: ActiveWorkout) {
  return new Map(after.exercises.map(({ clientId, sets }, i) => [
    clientId,
    new Set(sets.filter((set, j) => set.done && !before.exercises[i]!.sets[j]!.done).map(set => set.clientId)),
  ]))
}

function sameRevision(left: ActiveWorkout, right: ActiveWorkout): boolean {
  return left.sessionId === right.sessionId && left.sessionRevision === right.sessionRevision
}

function reuseStableIds(next: ActiveWorkout, previous: ActiveWorkout | null): ActiveWorkout {
  if (!previous || !sameRevision(next, previous)) return next
  return {
    ...next,
    exercises: next.exercises.map((exercise, exerciseIndex) => {
      const prior = previous.exercises[exerciseIndex]
      if (!prior || prior.exerciseId !== exercise.exerciseId || prior.exerciseSource !== exercise.exerciseSource) return exercise
      return {
        ...exercise,
        clientId: prior.clientId,
        sets: exercise.sets.map((set, setIndex) => ({ ...set, clientId: prior.sets[setIndex]?.clientId ?? set.clientId })),
      }
    }),
  }
}

export class ActiveSessionController {
  private generation = 0
  private uid: string | null = null
  private unsubscribe: (() => void) | null = null
  private units: Units = 'kg'
  private unitsReady = false
  private profileUnits: Units | null = null
  private unitsGeneration = 0
  private currentState: ActiveSessionState = INITIAL_SESSION_STATE
  // Each returns true once it has settled on a published state; null means the runtime was reset.
  private savedWaiters: ((state: ActiveSessionState | null) => boolean)[] = []
  // Set while log-all waits for the server before a finish: edits are refused so the finish closes what was asked.
  private finishing = false
  private unitsError: unknown = null
  private journalReady = false
  private pendingSnapshot: SessionSnapshot | null = null
  private stale = true
  private pendingEdits = 0
  private authoritative: ActiveWorkout | null | undefined
  private cachedSession: ActiveWorkout | null = null
  private draft: SessionDraft | null = null
  private storageFailed = false
  private rejected?: { sessionId: string; targets: readonly EditTarget[]; logSets?: ReadonlyMap<string, ReadonlySet<string>> }
  private conflict: SessionConflictKind | null = null
  // The logged set whose weight is being corrected and the open sets that follow it, chosen when the correction started.
  private weightCorrection: WeightCorrection | null = null
  private failed = false
  // Transient save retries ran out; the next server snapshot (the connection is back) starts one more bounded cycle.
  private retryOnReconnect = false
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private saveAttempt = 0
  private saveToken = 0
  private inFlightRevision: string | null = null
  private completedRevision: string | null = null
  private blockedRevision: string | null = null
  private transitionQueue = Promise.resolve()
  private readonly journal: TwoSlotSessionJournal

  constructor(
    private readonly dependencies: ActiveSessionControllerDependencies,
    private readonly onState: (state: ActiveSessionState) => void,
  ) {
    this.journal = dependencies.journal
  }

  start(uid: string): void {
    if (uid !== this.uid) this.rejected = undefined
    this.resetRuntime()
    this.uid = uid
    const generation = ++this.generation
    const unitsGeneration = ++this.unitsGeneration
    this.publish({ status: 'loading', session: null, units: this.units })

    void this.journal.load(uid).then((result) => this.enqueue(async () => {
        if (!this.isCurrent(uid, generation)) return
        if (result.status === 'corrupt') {
          this.stopListener()
          this.publish({ status: 'error', session: null, units: this.units, message: 'The saved workout draft is damaged. Its files were preserved for recovery.' })
          this.generation += 1
          return
        }
        this.journalReady = true
        if (result.status === 'empty' && this.unitsError) {
          this.fail(uid, generation, this.unitsError)
          return
        }
        if (result.status === 'draft') {
          this.draft = result.draft
          this.units = result.draft.units
          this.unitsReady = true
          this.emitDraft(result.draft.pending ? 'saving' : 'local')
        }
        await this.syncSession(uid, generation)
      }), () => this.enqueue(async () => {
        if (this.isCurrent(uid, generation)) {
          this.stopListener()
          this.publish({ status: 'error', session: null, units: this.units, message: 'The saved workout draft could not be opened.' })
          this.generation += 1
        }
      }))

    void this.dependencies.readUnits(uid).then((units) => this.enqueue(async () => {
        if (!this.isCurrent(uid, generation) || unitsGeneration !== this.unitsGeneration) return
        this.profileUnits = units
        this.unitsReady = true
        await this.syncSession(uid, generation)
      }), (error) => this.enqueue(async () => {
        if (!this.isCurrent(uid, generation) || unitsGeneration !== this.unitsGeneration) return
        this.unitsError = error
        if (!this.journalReady || this.draft) return
        this.fail(uid, generation, error)
      }))

    this.unsubscribe = this.dependencies.subscribe(
      uid,
      (snapshot) => {
        if (!this.isCurrent(uid, generation)) return
        this.stale = true
        this.pendingSnapshot = snapshot
        this.enqueue(() => this.syncSession(uid, generation))
      },
      (error) => {
        if (!this.isCurrent(uid, generation)) return
        this.stale = true
        this.pendingSnapshot = null
        this.enqueue(() => this.fail(uid, generation, error))
      },
    )
  }

  refreshUnits(uid: string, units: Units): Promise<void> {
    const generation = this.generation
    if (uid !== this.uid || (units !== 'kg' && units !== 'lbs')) return Promise.reject(new Error('The signed-in account changed.'))
    this.unitsGeneration += 1
    const result = this.transitionQueue.then(async () => {
      if (!this.isCurrent(uid, generation)) throw new Error('The signed-in account changed.')
      if (!this.journalReady) throw new Error('Profile saved. Workout storage is still loading; check again.')
      const recovering = this.storageFailed
      await this.applyUnits(units)
      this.profileUnits = units
      this.unitsReady = true
      await this.syncSession(uid, generation, recovering)
    })
    this.transitionQueue = result.catch(() => undefined)
    return result
  }

  private async applyUnits(units: Units): Promise<void> {
    const uid = this.uid
    const generation = this.generation
    if (!uid) return
    if (this.draft && this.draft.units !== units) {
      const draft = { ...this.draft, units }
      // Unit preferences share the edit queue; canonical sets and pending write identity stay intact.
      try { await this.journal.writeDraft(uid, draft) }
      catch { throw new Error('Profile saved. Workout units could not be stored on this device; check again.') }
      if (!this.isCurrent(uid, generation)) throw new Error('The signed-in account changed.')
      this.draft = draft
    }
    this.units = units
    if (this.storageFailed && this.draft) {
      this.storageFailed = false
      this.emitDraft(this.draft.pending ? 'saving' : 'local')
    } else this.publish({ ...this.currentState, units })
  }

  private publish(state: ActiveSessionState): void {
    if (state.status === 'empty') this.rejected = undefined
    if (state.status === 'ready' && this.rejected) {
      if (state.session.sessionId === this.rejected.sessionId) state = { ...state, rejectedEdits: this.rejected.targets }
      else if (!state.stale) this.rejected = undefined
    }
    this.currentState = state
    this.onState(state)
    this.savedWaiters = this.savedWaiters.filter((settle) => !settle(state))
  }

  // A close can follow an edit or listener event before either reaches the next render.
  savedSession(expected?: ActiveWorkout): ActiveWorkout | null {
    const state = this.currentState
    if (!this.uid || this.pendingEdits || this.finishing || this.stale) return null
    if (state.status !== 'ready' || state.rejectedEdits || state.syncStatus !== 'saved' || state.session !== this.authoritative) return null
    if (expected && !sameRevision(expected, state.session)) return null
    return state.session
  }

  retry(): void {
    if (this.uid) this.start(this.uid)
  }

  dismissRejectedEdits(targets: readonly EditTarget[]): void {
    const state = this.currentState
    if (!this.uid || state.status !== 'ready' || state.rejectedEdits !== targets) return
    this.rejected = undefined
    this.emitStoredSession(state.session)
  }

  private emitStoredSession(session: ActiveWorkout): void {
    if (this.draft) this.emitDraft(this.draft.pending ? 'saving' : 'local')
    else this.emitReady(session, 'saved')
  }

  retrySave(): void {
    const uid = this.uid
    const generation = this.generation
    if (!uid) return
    this.enqueue(async () => {
      if (!this.isCurrent(uid, generation) || !this.draft || this.conflict) return
      if (this.storageFailed && !this.failed) return this.syncSession(uid, generation, true)
      if (this.authoritative === undefined) return this.start(uid)
      this.saveAttempt = 0
      this.blockedRevision = null
      this.failed = false
      if (this.draft.pending) this.dispatchPending(uid, generation, this.draft.pending)
      else this.scheduleSave(0)
    })
  }

  discardLocalChanges(): void {
    const uid = this.uid
    const generation = this.generation
    if (!uid || !this.draft || !this.conflict || this.authoritative === undefined) return
    this.enqueue(async () => {
      if (!this.isCurrent(uid, generation) || !this.draft || !this.conflict || this.authoritative === undefined) return
      try {
        await this.journal.clear(uid)
      } catch {
        if (this.isCurrent(uid, generation)) this.emitDraft('storage-error')
        return
      }
      if (!this.isCurrent(uid, generation)) return
      this.draft = null
      this.storageFailed = false
      this.conflict = null
      this.failed = false
      this.cancelSave()
      this.saveToken += 1
      this.inFlightRevision = null
      this.completedRevision = null
      this.blockedRevision = null
      if (this.authoritative) this.emitReady(this.authoritative, 'saved')
      else this.publish({ status: 'empty', session: null, units: this.units })
    })
  }

  updateSet(exerciseId: string, setId: string, field: SetField, value: string): void {
    this.mutate([field, exerciseId, setId], (session) =>
      this.corrected(session, updateSetValue(session, exerciseId, setId, field, value), exerciseId, setId, field), 'input')
  }

  adjustSet(exerciseId: string, setId: string, field: SetField, delta: number): void {
    this.mutate([field, exerciseId, setId], (session) => this.corrected(session, adjustSetValue(session, exerciseId, setId, field, delta), exerciseId, setId, field), 'step')
  }

  // Runs inside the queued update, so the correction follows the order the edits are applied in.
  private corrected(before: ActiveWorkout, after: ActiveWorkout, exerciseId: string, setId: string, field: SetField): ActiveWorkout {
    if (field !== 'weight') return after
    const correction = this.weightCorrection?.setId === setId ? this.weightCorrection : startWeightCorrection(before, exerciseId, setId)
    if (!correction) return after
    const applied = applyWeightCorrection(after, exerciseId, setId, correction)
    this.weightCorrection = applied.correction
    return applied.session
  }

  applyOverload(exerciseId: string, values: { weight?: number; reps?: number }): void {
    this.mutate(['overload', exerciseId], (session) => applyOverload(session, exerciseId, values))
  }

  prefillSets(exerciseId: string, weightKg: number, reps: number): void {
    this.mutate(['prefillSets', exerciseId], (session) => prefillSets(session, exerciseId, weightKg, reps))
  }

  prefillWeights(exerciseId: string, weightKg: number): void {
    this.mutate(['prefillWeights', exerciseId], (session) => prefillWeights(session, exerciseId, weightKg))
  }

  /** Logs every open set as it stands and refuses edits until the server holds it; resolves with that session, or null when it does not get there. */
  logOpenSets(expected?: ActiveWorkout): Promise<ActiveWorkout | null> {
    const sessionId = this.savedSession(expected)?.sessionId
    if (!sessionId) return Promise.resolve(null)
    return new Promise((resolve) => {
      let applied = false
      let settled = false
      const settle = (session: ActiveWorkout | null) => {
        if (!settled) {
          settled = true
          clearTimeout(giveUp)
          this.finishing = false
          resolve(session)
        }
        return true
      }
      const giveUp = setTimeout(() => settle(null), this.dependencies.finishWaitMs ?? 15_000)
      this.savedWaiters.push((state) => {
        if (settled) return true
        if (!state || state.status !== 'ready' || state.session.sessionId !== sessionId || ['failed', 'conflict', 'storage-error'].includes(state.syncStatus)) return settle(null)
        return applied && !state.stale && state.syncStatus === 'saved' ? settle(state.session) : false
      })
      this.mutate(['logOpenSets'], (session) => {
        const next = session.sessionId === sessionId ? logOpenSets(session, Date.now()) : session
        if (sameContent(session, next)) settle(null)
        else applied = true
        return next
      })
      // Queued after the edit: one that never ran must not leave edits refused.
      this.enqueue(() => { if (!applied) settle(null) })
      this.finishing = !settled
    })
  }

  setDone(exerciseId: string, setId: string, done: boolean): Promise<ActiveWorkout | null> {
    return this.mutate(['done', exerciseId, setId], (session) => {
      if (done && this.rejected?.sessionId === session.sessionId
        && hasRejectedSetValue(this.rejected.targets, exerciseId, setId)) return session
      this.weightCorrection = null
      return setSetDone(session, exerciseId, setId, done)
    })
  }

  addSet(exerciseId: string): Promise<ActiveWorkout | null> {
    return this.mutate(['addSet', exerciseId], (session) => addSet(session, exerciseId), 'step')
  }

  removeSet(exerciseId: string, setId: string): void {
    this.mutate(['removeSet', exerciseId, setId], (session) => removeSet(session, exerciseId, setId))
  }

  /** Returns the new exercise's client id so the caller can focus it once the draft publishes. */
  addExercise(exerciseId: string, name: string, exerciseSource: ExerciseSource): string {
    const clientId = createLocalId('exercise')
    this.mutate(['addExercise', exerciseId, exerciseSource], (session) => addExercise(session, { clientId, exerciseId, exerciseSource, name }))
    return clientId
  }

  removeExercise(exerciseId: string): void {
    this.mutate(['removeExercise', exerciseId], (session) => removeExercise(session, exerciseId))
  }

  /** Returns the replacement's client id, like addExercise. */
  replaceExercise(exerciseId: string, replacementId: string, name: string, exerciseSource: ExerciseSource): string {
    const clientId = createLocalId('exercise')
    this.mutate(['replaceExercise', exerciseId], (session) => replaceExercise(session, exerciseId, { clientId, exerciseId: replacementId, exerciseSource, name }))
    return clientId
  }

  setLabel(label: string): void {
    this.mutate(['label'], (session) => setLabel(session, label), 'input')
  }

  cutRest(choice: CutChoice, now: number, userExercises?: ReadonlyMap<string, ExerciseMeta>): void {
    this.mutate(['cutRest'], (session) => cutRest(session, choice, now, userExercises))
  }

  /** Resumes a session left open past the stale limit with its timer restarted, as the web does. */
  refreshStart(): void {
    this.mutate(['refreshStart'], (session) => refreshStaleActiveSession(session))
  }

  clear(): void {
    this.rejected = undefined
    this.resetRuntime()
    this.uid = null
    this.generation += 1
  }

  dispose(): void {
    this.clear()
  }

  private rejectEdit(session: ActiveWorkout, target: EditTarget, attempted: ActiveWorkout): void {
    const previous = this.rejected?.sessionId === session.sessionId ? this.rejected : undefined
    const targets = previous?.targets.filter(edit => !sameTarget(edit, target)) ?? []
    targets.push(target)
    const logSets = target[0] === 'logOpenSets' ? requestedLogs(session, attempted) : previous?.logSets
    this.rejected = { sessionId: session.sessionId, targets, logSets }
  }

  private resolveEdits(session: ActiveWorkout, target: EditTarget, answerable?: readonly EditTarget[]): boolean {
    const previous = this.rejected
    if (previous?.sessionId !== session.sessionId) return false
    const removing = ['removeSet', 'removeExercise', 'replaceExercise', 'cutRest'].includes(target[0])
    const targets = previous.targets.filter(edit => {
      if (sameTarget(edit, target)) return !!answerable && !answerable.includes(edit)
      const [action, exerciseId, setId] = edit
      if (action === 'logOpenSets' && (removing || target[0] === 'done')) {
        return session.exercises.some(ex => ex.sets.some(set => !set.done && previous.logSets?.get(ex.clientId)?.has(set.clientId)))
      }
      if (!removing || !exerciseId || action === 'addExercise') return true
      return session.exercises.some(ex => ex.clientId === exerciseId && (!setId || ex.sets.some(set => set.clientId === setId)))
    })
    if (targets.length === previous.targets.length) return false
    this.rejected = targets.length ? { ...previous, targets } : undefined
    return true
  }

  private async mutate(target: EditTarget, change: (session: ActiveWorkout) => ActiveWorkout, source?: 'input' | 'step'): Promise<ActiveWorkout | null> {
    const uid = this.uid
    const generation = this.generation
    // A step adds to the value, so one queued before a refusal cannot make up for the step that was lost.
    const answerable = source === 'step' ? this.rejected?.targets ?? [] : undefined
    if (!uid || this.finishing) return null
    this.pendingEdits += 1
    let accepted: ActiveWorkout | null = null
    await this.enqueue(async () => {
      if (!this.isCurrent(uid, generation) || !this.journalReady) return
      const current = this.draft?.session ?? this.authoritative ?? this.cachedSession
      if (!current) return
      const previousCorrection = this.weightCorrection
      const next = change(current)
      if (sameContent(current, next)) {
        if (source === 'input' && this.resolveEdits(current, target)) this.emitStoredSession(current)
        return
      }
      const draft: SessionDraft = {
        session: next,
        units: this.units,
        baseRevision: this.draft?.baseRevision ?? current.sessionRevision,
        pending: this.draft?.pending ?? null,
      }
      try {
        await this.journal.writeDraft(uid, draft)
      } catch {
        if (this.isCurrent(uid, generation)) {
          this.weightCorrection = previousCorrection
          this.rejectEdit(current, target, next)
          if (this.draft) this.emitDraft('storage-error')
          else this.emitReady(current, 'storage-error')
        }
        return
      }
      if (!this.isCurrent(uid, generation)) return
      accepted = next
      this.resolveEdits(next, target, answerable)
      this.draft = draft
      this.emitDraft(this.conflict ? 'conflict' : 'local')
      if (this.storageFailed) {
        if (!this.saveTimer && !this.conflict) await this.syncSession(uid, generation, true)
        return
      }
      // A pending write owns its retry timer; newer edits drain after its acknowledgement.
      if (!this.conflict && !draft.pending) this.scheduleSave(400)
    }).finally(() => { this.pendingEdits -= 1 })
    return this.isCurrent(uid, generation) ? accepted : null
  }

  private async syncSession(uid: string, generation: number, recovering = false): Promise<void> {
    if (!this.journalReady || !this.unitsReady || !this.isCurrent(uid, generation)) return
    const snapshot = this.pendingSnapshot
    this.pendingSnapshot = null
    const fromServer = snapshot && !snapshot.fromCache && !snapshot.hasPendingWrites
    if (snapshot && (fromServer || !this.draft)) {
      try {
        this.cachedSession = snapshot.exists
          ? reuseStableIds(parseSessionDocument(uid, snapshot.data), this.draft?.session ?? this.authoritative ?? this.cachedSession)
          : null
      } catch (error) {
        if (!fromServer) this.publish({ status: 'error', session: null, units: this.units, message: errorMessage(error) })
        else this.fail(uid, generation, error)
        return
      }
      if (fromServer) this.confirmSession(this.cachedSession)
      else if (this.cachedSession && (!this.authoritative || !sameRevision(this.cachedSession, this.authoritative))) {
        this.authoritative = undefined
      }
    }

    if (this.profileUnits && this.units !== this.profileUnits) {
      recovering ||= this.storageFailed
      try { await this.applyUnits(this.profileUnits) }
      catch { this.handleStorageFailure(uid, generation); return }
      if (!this.isCurrent(uid, generation)) return
    }

    if (this.draft) {
      if (this.authoritative !== undefined && (fromServer || (recovering && !this.conflict))) {
        await this.reconcileDraft(uid, generation, this.authoritative)
      } else if (snapshot) this.emitDraft(this.draft.pending ? 'saving' : 'local')
    } else if (snapshot) {
      if (this.cachedSession) this.emitReady(this.cachedSession, 'saved')
      else this.publish({ status: fromServer ? 'empty' : 'cache-miss', session: null, units: this.units })
    }
  }

  private confirmSession(remote: ActiveWorkout | null): void {
    this.stale = false
    this.authoritative = remote
    if (this.failed && this.retryOnReconnect) {
      this.retryOnReconnect = false
      this.failed = false
      this.blockedRevision = null
      this.saveAttempt = 0
    }

    // A server acknowledgement supersedes the request's late answer even if the next journal write fails.
    const pending = this.draft?.pending
    if (pending && remote?.sessionId === pending.snapshot.sessionId && remote.sessionRevision === pending.requestRevision) {
      this.conflict = null
      this.failed = false
      this.inFlightRevision = null
      this.completedRevision = remote.sessionRevision
      this.saveToken += 1
    }
  }

  private async reconcileDraft(uid: string, generation: number, remote: ActiveWorkout | null): Promise<void> {
    const draft = this.draft
    if (!draft || !this.isCurrent(uid, generation)) return
    if (!remote) return this.setConflict('closed')
    if (remote.sessionId !== draft.session.sessionId) return this.setConflict('replaced')
    const revision = remote.sessionRevision

    if (draft.pending) {
      if (revision === draft.pending.requestRevision) {
        if (sameContent(draft.session, draft.pending.snapshot)) {
          try {
            await this.journal.clear(uid)
          } catch {
            this.handleStorageFailure(uid, generation)
            return
          }
          if (!this.isCurrent(uid, generation)) return
          this.draft = null
          this.storageFailed = false
          this.completedRevision = null
          this.blockedRevision = null
          this.emitReady(remote, 'saved')
          return
        }
        const rebased: SessionDraft = {
          ...draft,
          session: { ...draft.session, sessionRevision: revision },
          baseRevision: revision,
          pending: null,
        }
        try {
          await this.journal.writeDraft(uid, rebased)
        } catch {
          this.handleStorageFailure(uid, generation)
          return
        }
        if (!this.isCurrent(uid, generation)) return
        this.draft = rebased
        this.storageFailed = false
        this.completedRevision = null
        this.blockedRevision = null
        this.emitDraft('local')
        this.scheduleSave(0)
        return
      }
      if (revision === draft.pending.expectedRevision) {
        this.emitDraft('saving')
        if (this.completedRevision !== draft.pending.requestRevision) this.dispatchPending(uid, generation, draft.pending)
        return
      }
      this.setConflict('changed')
      return
    }

    if (revision !== draft.baseRevision) return this.setConflict('changed')
    if (sameContent(draft.session, remote)) {
      try {
        await this.journal.clear(uid)
      } catch {
        this.handleStorageFailure(uid, generation)
        return
      }
      if (!this.isCurrent(uid, generation)) return
      this.draft = null
      this.storageFailed = false
      this.inFlightRevision = null
      this.completedRevision = null
      this.blockedRevision = null
      this.failed = false
      this.emitReady(remote, 'saved')
      return
    }
    this.emitDraft('local')
    this.scheduleSave(0)
  }

  // Retry once without another event. A lasting failure waits for Retry, a new edit or a server snapshot.
  private handleStorageFailure(uid: string, generation: number): void {
    if (!this.isCurrent(uid, generation)) return
    const first = !this.storageFailed
    this.storageFailed = true
    this.emitDraft('storage-error')
    if (!first) return
    this.cancelSave()
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.enqueue(() => {
        if (this.storageFailed && !this.conflict) return this.syncSession(uid, generation, true)
      })
    }, STORAGE_RETRY_MS)
  }

  private scheduleSave(delay: number): void {
    this.cancelSave()
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.enqueue(() => this.prepareSave())
    }, delay)
  }

  private async prepareSave(): Promise<void> {
    const uid = this.uid
    const generation = this.generation
    const draft = this.draft
    if (!uid || !draft || draft.pending || this.conflict || this.authoritative === undefined) return
    const pending: PendingSessionWrite = {
      expectedRevision: draft.baseRevision,
      requestRevision: this.dependencies.createRevision(),
      snapshot: draft.session,
    }
    const pendingDraft = { ...draft, pending }
    try {
      await this.journal.writeDraft(uid, pendingDraft)
    } catch {
      this.handleStorageFailure(uid, generation)
      return
    }
    if (!this.isCurrent(uid, generation)) return
    this.draft = pendingDraft
    this.storageFailed = false
    this.saveAttempt = 0
    this.emitDraft('saving')
    this.dispatchPending(uid, generation, pending)
  }

  private dispatchPending(uid: string, generation: number, pending: PendingSessionWrite): void {
    if (!this.isCurrent(uid, generation) || this.conflict
      || this.draft?.pending?.requestRevision !== pending.requestRevision
      || this.inFlightRevision === pending.requestRevision
      || this.completedRevision === pending.requestRevision
      || this.blockedRevision === pending.requestRevision) return
    const token = ++this.saveToken
    this.inFlightRevision = pending.requestRevision
    this.saveAttempt += 1
    void this.dependencies.save(uid, pending.snapshot, pending.expectedRevision, pending.requestRevision).then(() => this.enqueue(async () => {
      if (!this.isCurrent(uid, generation) || token !== this.saveToken) return
      this.inFlightRevision = null
      this.completedRevision = pending.requestRevision
      this.emitDraft('saving')
    }), (error) => this.enqueue(async () => {
      if (!this.isCurrent(uid, generation) || token !== this.saveToken
        || this.draft?.pending?.requestRevision !== pending.requestRevision) return
      this.inFlightRevision = null
      if (this.dependencies.isConflictError(error)) {
        this.setConflict('changed')
      } else if (this.dependencies.isTransientError(error) && this.saveAttempt < 3) {
        this.emitDraft('saving')
        this.scheduleRetry(uid, generation, pending, 300 * this.saveAttempt)
      } else {
        this.blockedRevision = pending.requestRevision
        this.failed = true
        this.retryOnReconnect = this.dependencies.isTransientError(error)
        this.emitDraft('failed')
      }
    }))
  }

  private scheduleRetry(uid: string, generation: number, pending: PendingSessionWrite, delay: number): void {
    this.cancelSave()
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.enqueue(async () => this.dispatchPending(uid, generation, pending))
    }, delay)
  }

  private setConflict(kind: SessionConflictKind): void {
    this.conflict = kind
    this.storageFailed = false
    this.cancelSave()
    this.saveToken += 1
    this.inFlightRevision = null
    this.emitDraft('conflict')
  }

  private emitDraft(syncStatus: SessionSyncStatus): void {
    if (!this.draft) return
    const effectiveStatus = this.conflict ? 'conflict' : this.failed ? 'failed' : this.storageFailed ? 'storage-error' : syncStatus
    this.publish({
      status: 'ready',
      session: this.draft.session,
      units: this.draft.units,
      stale: this.stale,
      syncStatus: effectiveStatus,
      ...(effectiveStatus === 'storage-error' && this.storageFailed ? { canRetryStorage: true } : {}),
      ...(this.conflict ? { conflict: this.conflict } : {}),
    })
  }

  private emitReady(session: ActiveWorkout, syncStatus: SessionSyncStatus): void {
    this.publish({ status: 'ready', session, units: this.units, stale: this.stale, syncStatus })
  }

  private resetRuntime(): void {
    this.savedWaiters.forEach((settle) => settle(null))
    this.savedWaiters = []
    this.finishing = false
    this.stopListener()
    this.cancelSave()
    this.saveToken += 1
    this.units = 'kg'
    this.profileUnits = null
    this.unitsReady = false
    this.unitsError = null
    this.journalReady = false
    this.stale = true
    this.pendingSnapshot = null
    this.authoritative = undefined
    this.cachedSession = null
    this.draft = null
    this.storageFailed = false
    this.conflict = null
    this.weightCorrection = null
    this.failed = false
    this.retryOnReconnect = false
    this.saveAttempt = 0
    this.inFlightRevision = null
    this.completedRevision = null
    this.blockedRevision = null
  }

  private enqueue(task: () => void | Promise<void>): Promise<void> {
    this.transitionQueue = this.transitionQueue.then(task, task).catch((error) => {
      console.error('[active session transition error]', error)
    })
    return this.transitionQueue
  }

  private cancelSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
  }

  private stopListener(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
  }

  private isCurrent(uid: string, generation: number): boolean {
    return this.uid === uid && this.generation === generation
  }

  private fail(uid: string, generation: number, error: unknown): void {
    if (!this.isCurrent(uid, generation)) return
    this.stale = true
    if (this.draft) {
      this.authoritative = undefined
      this.storageFailed = false
      this.stopListener()
      this.cancelSave()
      this.saveToken += 1
      this.inFlightRevision = null
      this.blockedRevision = this.draft.pending?.requestRevision ?? null
      this.failed = true
      this.retryOnReconnect = false
      this.emitDraft('failed')
      return
    }
    this.stopListener()
    this.pendingSnapshot = null
    this.generation += 1
    this.publish({ status: 'error', session: null, units: this.units, message: errorMessage(error) })
  }
}
