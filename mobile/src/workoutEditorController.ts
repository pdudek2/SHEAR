import type { WorkoutMutationState } from '../../src/shared/workoutMutation'
import type { WeightUnits } from '../../src/shared/weightUnits'
import { newWorkoutDraft, normalizeWorkoutDraft, workoutDraftDirty, type WorkoutDraft, type WorkoutPendingOperation } from './workoutEditor'
import type { WorkoutEditorJournal } from './workoutEditorJournal'
import { confirmWorkoutChange } from './workoutRead'
interface Dependencies {
  uid: string; workoutId: string; owner: string; newId: () => string; journal: WorkoutEditorJournal
  readUnits(uid: string): Promise<WeightUnits>
  read(operationId?: string): Promise<WorkoutMutationState>
  send(operation: WorkoutPendingOperation): Promise<void>
}
export interface WorkoutEditorState {
  draft: WorkoutDraft | null; busy: boolean; leaving: boolean; error: string | null; storageFailed: boolean
  phase: 'loading' | 'editing' | 'unknown' | 'pending' | 'conflict' | 'complete' | 'gone'
}

// A request can outlive its screen and the next editor can already own the same operation.
const sending = new Set<string>()
export class WorkoutEditorController {
  state: WorkoutEditorState = { draft: null, busy: false, leaving: false, error: null, storageFailed: false, phase: 'loading' }
  private alive = true
  private openEpoch = 0
  private deleted = false
  private beforeRequest: WorkoutDraft | null = null
  private writes: Promise<void> = Promise.resolve()
  private listeners = new Set<() => void>()
  constructor(private deps: Dependencies) {}
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  snapshot = () => this.state
  get returnToHistory() { return this.deleted || this.state.phase === 'gone' || this.state.draft?.pending?.action === 'delete' }
  dispose() { this.alive = false; this.openEpoch++; this.listeners.clear() }
  private publish(patch: Partial<WorkoutEditorState>) { if (this.alive) { this.state = { ...this.state, ...patch }; for (const fn of this.listeners) fn() } }
  private error(error: unknown) { this.publish({ error: error instanceof Error ? error.message : 'Could not confirm the change.' }) }
  async open(): Promise<void> {
    if (this.alive && (this.state.busy || this.state.leaving || this.state.storageFailed)) return
    this.alive = true
    const epoch = ++this.openEpoch
    const current = () => this.alive && this.openEpoch === epoch
    this.publish({ busy: true, error: null })
    try {
      const d = this.deps
      if (this.state.draft && (!await this.flush() || !current())) return
      const existing = await d.journal.open(d.uid, d.workoutId, d.owner)
      if (!current()) return
      if (existing) { this.publish({ draft: existing, phase: existing.pending ? 'unknown' : 'editing' }); return }
      const [state, units] = await Promise.all([d.read(), d.readUnits(d.uid)])
      if (!current()) return
      if (!state.workout || !state.baseline) { this.publish({ phase: 'gone' }); return }
      const draft = newWorkoutDraft(state.workout, state.baseline, units, d.newId)
      if (!await d.journal.save(d.uid, d.owner, draft, null)) throw new Error('Another editor opened this workout. Reopen it.')
      if (current()) this.publish({ draft, phase: 'editing' })
    } catch (error) { if (current()) this.error(error) }
    finally { if (current()) this.publish({ busy: false }) }
  }
  private persist(next: WorkoutDraft): Promise<void> {
    const previous = this.state.draft!
    const draft = { ...next, revision: previous.revision + 1 }
    if (draft.pending && !previous.pending) this.beforeRequest = previous
    this.publish({ draft })
    const write = this.writes.catch(() => undefined).then(async () => {
      const d = this.deps
      try {
        if (!await d.journal.save(d.uid, d.owner, draft, previous.revision)) throw new Error('Another editor owns this draft. Reopen it.')
        if (draft.pending) this.beforeRequest = null
        this.publish({ storageFailed: false })
      } catch (error) { this.publish({ storageFailed: true }); this.error(error); throw error }
    })
    this.writes = write
    return write
  }
  async change(edit: (draft: WorkoutDraft) => WorkoutDraft): Promise<void> {
    if (!this.alive || !this.state.draft || this.state.phase !== 'editing' || this.state.busy || this.state.leaving) return
    try { await this.persist(edit(this.state.draft)); this.publish({ error: null }) } catch { /* preserve edited fields and expose storage failure */ }
  }
  async flush(): Promise<boolean> {
    const writes = this.writes
    try { await writes; return writes === this.writes && !this.state.storageFailed } catch { return false }
  }
  async prepareExit(): Promise<'blocked' | 'confirm' | 'discard' | 'leave'> {
    const { draft, busy, leaving, storageFailed } = this.state
    if (!this.alive || leaving || (busy && draft && !draft.pending)) return 'blocked'
    this.publish({ leaving: true })
    // The operation ID was durable before sending. Only its later cleanup marker failed.
    if (!busy && storageFailed && draft?.pending?.committed) return 'leave'
    if (!await this.flush() || !this.alive || !this.state.leaving) {
      this.cancelExit()
      return 'blocked'
    }
    if (!draft || draft.pending) return 'leave'
    return workoutDraftDirty(draft) ? 'confirm' : 'discard'
  }
  cancelExit() {
    if (this.state.leaving) this.publish({ leaving: false })
  }
  cancelRequest() {
    if (!this.beforeRequest || this.state.busy || !this.state.storageFailed) return
    this.writes = Promise.resolve()
    this.publish({ draft: this.beforeRequest, phase: 'editing', storageFailed: false, error: null })
    this.beforeRequest = null
  }
  async retryStorage(): Promise<void> {
    if (!this.alive || !this.state.draft || this.state.busy || this.state.leaving) return
    this.publish({ busy: true })
    try { await this.persist(this.state.draft); this.publish({ error: null }) } catch { /* state retains the failure */ }
    finally { this.publish({ busy: false }) }
  }
  private async current(): Promise<boolean> {
    const d = this.deps, draft = this.state.draft
    if (!this.alive || !draft) return false
    const owned = await d.journal.owns(d.uid, d.workoutId, d.owner, draft)
    if (!this.alive) return false
    if (!owned) throw new Error('Another editor owns this draft. Leave and reopen it.')
    return true
  }
  private async complete(phase: 'complete' | 'gone'): Promise<void> {
    const d = this.deps
    if (!this.alive || !this.state.draft) return
    this.publish({ leaving: true })
    try {
      if (!await d.journal.clear(d.uid, d.workoutId, d.owner, this.state.draft)) throw new Error('A newer local draft was kept. Reopen this workout.')
      this.publish({ phase, error: null })
    } finally { this.cancelExit() }
  }
  async discard(): Promise<boolean> {
    if (!this.alive || !this.state.draft || this.state.busy || (this.state.draft.pending && this.state.phase !== 'conflict')) return false
    this.publish({ busy: true, leaving: true })
    try {
      if (!await this.flush()) return false
      await this.complete(this.deleted ? 'gone' : 'complete')
      return this.alive
    } catch (error) { this.error(error); return false }
    finally { this.publish({ busy: false, leaving: false }) }
  }
  private acceptState(state: WorkoutMutationState, pending: WorkoutPendingOperation): boolean {
    if (state.status === 'gone') this.deleted = true
    if (state.operation?.status === 'superseded' || (state.operation && state.operation.action !== pending.action)
      || (pending.action === 'update' && this.deleted)
      || (!state.operation && (pending.committed || state.baseline !== pending.baseline))) {
      this.publish({ phase: 'conflict', error: this.deleted ? 'This workout was deleted. Your draft was kept.' : 'Workout changed elsewhere. Your draft was kept. Discard it to load the latest version.' })
      return false
    }
    confirmWorkoutChange(this.deps.uid, pending.workoutId, state)
    return true
  }
  async submit(action: 'update' | 'delete' | 'check'): Promise<'confirm-delete' | 'confirm-cleanup' | void> {
    if (!this.alive || !this.state.draft || this.state.busy || this.state.leaving || this.state.phase === 'conflict') return
    if (this.state.draft.pending?.action === 'update' && action !== 'update') return
    this.publish({ busy: true, error: null })
    try {
      if (!await this.flush()) throw new Error('Draft storage failed. Retry saving it on this device first.')
      if (!await this.current()) return
      let draft = this.state.draft!
      if (!draft.pending) {
        if (action === 'check') return
        if (action === 'update' && !workoutDraftDirty(draft)) { await this.complete('complete'); return }
        const guard = { workoutId: draft.workoutId, baseline: draft.baseline, operationId: this.deps.newId() }
        const pending: WorkoutPendingOperation = action === 'delete' ? { ...guard, action } : { ...guard, action, content: normalizeWorkoutDraft(draft) }
        await this.persist({ ...draft, pending }); draft = this.state.draft!
      }
      if (!this.alive) return
      const pending = draft.pending!
      const key = JSON.stringify([this.deps.uid, pending.workoutId, pending.operationId])
      if (sending.has(key)) throw new Error('This change is still being sent. Check again in a moment.')
      let state = await this.deps.read(pending.operationId)
      if (!await this.current() || !this.acceptState(state, pending)) return
      if (state.operation?.status !== 'complete') {
        if (pending.action === 'delete' && action !== 'delete') {
          if (!state.operation) return 'confirm-delete'
          if (!pending.committed) await this.persist({ ...draft, pending: { ...pending, committed: true } })
          return 'confirm-cleanup'
        }
        // The explicit Retry resumes this immutable operation, never a fresh content mutation.
        let lost: { error: unknown } | null = null
        sending.add(key)
        try { await this.deps.send(pending) } catch (error) { lost = { error } }
        finally { sending.delete(key) }
        if (!await this.current()) return
        // A lost answer can follow an applied change, so the receipt decides before the error is shown.
        state = await this.deps.read(pending.operationId).catch((error: unknown) => { throw lost ? lost.error : error })
        if (!await this.current() || !this.acceptState(state, pending)) return
        if (!state.operation) throw lost ? lost.error : new Error('Could not confirm the change.')
      }
      if (state.operation?.status === 'complete') await this.complete(pending.action === 'delete' ? 'gone' : 'complete')
      else {
        if (!pending.committed) await this.persist({ ...draft, pending: { ...pending, committed: true } })
        this.publish({ phase: 'pending', error: pending.action === 'delete' ? 'Workout deleted. Stats cleanup is still pending.' : 'Workout saved. Stats are still syncing.' })
      }
    } catch (error) {
      if (!this.alive) return
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
      if (code === 'workout_deleted') this.deleted = true
      this.publish({ phase: ['workout_conflict', 'operation_superseded', 'workout_deleted', 'operation_mismatch'].includes(String(code)) ? 'conflict' : this.state.draft?.pending ? 'unknown' : 'editing' })
      this.error(error)
    } finally { this.publish({ busy: false }) }
  }
}
