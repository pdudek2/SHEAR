import assert from 'node:assert/strict'
import test, { mock } from 'node:test'

import {
  ActiveSessionController,
  stateForAccount,
  type ActiveSessionState,
  type SessionSnapshot,
  type SubscribeToSession,
} from './activeSessionController'
import { TwoSlotSessionJournal, type JournalSlotStorage } from './sessionJournal'
import type { ActiveWorkout, Units } from './session'

interface Listener {
  uid: string
  next: (snapshot: SessionSnapshot) => void
  error: (error: unknown) => void
  unsubscribed: boolean
}

class MemorySlots implements JournalSlotStorage {
  values = new Map<string, string>()
  failWrite = false
  writeCount = 0
  readGate: Promise<void> | null = null
  writeGate: Promise<void> | null = null
  async read(uid: string, slot: 0 | 1) {
    if (this.readGate) await this.readGate
    return this.values.get(`${uid}:${slot}`) ?? null
  }
  async write(uid: string, slot: 0 | 1, value: string) {
    this.writeCount += 1
    if (this.failWrite) throw new Error('disk full')
    if (this.writeGate) {
      const gate = this.writeGate
      this.writeGate = null
      await gate
    }
    this.values.set(`${uid}:${slot}`, value)
  }
}

class ConflictError extends Error {}
// The controller's save timers run on a mocked clock, so a loaded machine cannot reorder them against these steps: each
// millisecond first lets every pending promise settle, then fires what is due.
mock.timers.enable({ apis: ['setTimeout'] })
const settle = () => new Promise((resolve) => setImmediate(resolve))
async function advance(ms: number) {
  mock.timers.tick(ms)
  await settle()
  mock.timers.tick(0)
  await settle()
}

async function wait(ms = 10) {
  for (let elapsed = 0; elapsed < ms; elapsed += 1) {
    await settle()
    mock.timers.tick(1)
  }
  await settle()
}

function session(uid: string, revision: string | null = `revision-${uid}`, label = 'Push') {
  return {
    userId: uid,
    sessionId: `session-${uid}`,
    sessionRevision: revision,
    startedAt: 1_000,
    templateId: null,
    label,
    exercises: [{
      clientId: `exercise-${uid}`,
      exerciseId: 'bench-press',
      exerciseSource: 'global' as const,
      name: 'Bench Press',
      sets: [{ clientId: `set-${uid}`, weight: '65', reps: '8', done: false }],
    }],
  }
}

function snapshot(uid: string, revision: string | null = `revision-${uid}`): SessionSnapshot {
  return { exists: true, data: session(uid, revision), fromCache: false, hasPendingWrites: false }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function harness(options: { units?: Units; slots?: MemorySlots; readUnits?: () => Promise<Units>; finishWaitMs?: number } = {}) {
  const listeners: Listener[] = []
  const states: ActiveSessionState[] = []
  const saves: Array<{ uid: string; session: ActiveWorkout; expected: string | null; requested: string; result: ReturnType<typeof deferred<void>> }> = []
  const subscribe: SubscribeToSession = (uid, next, error) => {
    const listener = { uid, next, error, unsubscribed: false }
    listeners.push(listener)
    return () => { listener.unsubscribed = true }
  }
  const slots = options.slots ?? new MemorySlots()
  let revision = 0
  const controller = new ActiveSessionController({
    subscribe,
    readUnits: options.readUnits ?? (async () => options.units ?? 'kg'),
    journal: new TwoSlotSessionJournal(slots),
    createRevision: () => `request-${++revision}`,
    isConflictError: (error) => error instanceof ConflictError,
    isTransientError: (error) => typeof error === 'object' && error !== null && 'transient' in error,
    finishWaitMs: options.finishWaitMs,
    save: (uid, value, expected, requested) => {
      const result = deferred<void>()
      saves.push({ uid, session: value, expected, requested, result })
      return result.promise
    },
  }, (state) => states.push(state))
  return { controller, listeners, states, saves, slots }
}

function ready(states: ActiveSessionState[]) {
  const state = states.at(-1)
  assert.equal(state?.status, 'ready')
  return state as Extract<ActiveSessionState, { status: 'ready' }>
}

async function loadServer(h: ReturnType<typeof harness>, uid = 'user-a', revision: string | null = `revision-${uid}`) {
  h.controller.start(uid)
  await wait()
  h.listeners.at(-1)!.next(snapshot(uid, revision))
  await wait()
  return ready(h.states)
}

test('distinguishes cache absence and stale content from authoritative state', async () => {
  const h = harness({ units: 'lbs' })
  h.controller.start('user-a')
  await wait()
  h.listeners[0]!.next({ exists: false, data: null, fromCache: true, hasPendingWrites: false })
  await wait()
  assert.equal(h.states.at(-1)?.status, 'cache-miss')
  h.listeners[0]!.next({ ...snapshot('user-a'), fromCache: true })
  await wait()
  assert.equal(ready(h.states).stale, true)
  // Offline after a restart a pending Finish still shows its result from this copy; closing needs the server's.
  assert.equal(h.controller.unchangedSession(), ready(h.states).session)
  assert.equal(h.controller.savedSession(), null)
  h.listeners[0]!.next(snapshot('user-a'))
  await wait()
  assert.equal(ready(h.states).syncStatus, 'saved')
  h.listeners[0]!.next({ exists: false, data: null, fromCache: false, hasPendingWrites: false })
  await wait()
  assert.equal(h.states.at(-1)?.status, 'empty')
})

test('persists before publishing an edit and rejects memory-only fallback', async () => {
  const h = harness()
  const initial = await loadServer(h)
  h.slots.failWrite = true
  h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  const failed = ready(h.states)
  assert.equal(failed.session.exercises[0]?.sets[0]?.reps, '8')
  assert.equal(failed.syncStatus, 'storage-error')
  assert.ok(!failed.canRetryStorage)
  assert.equal(h.saves.length, 0)
  h.listeners[0]!.next(snapshot('user-a'))
  await settle()
  assert.equal(h.controller.savedSession(), null)
  assert.ok(failed.rejectedEdits)
  h.controller.updateSet('exercise-user-a', 'set-user-a', 'weight', '70')
  await settle()
  h.controller.dismissRejectedEdits(failed.rejectedEdits)
  assert.equal(ready(h.states).rejectedEdits?.length, 2)
  h.slots.failWrite = false
  h.controller.updateSet('exercise-user-a', 'set-user-a', 'weight', '70')
  await settle()
  assert.equal(ready(h.states).rejectedEdits?.length, 1)
  h.controller.updateSet('exercise-user-a', 'set-user-a', 'reps', '9')
  await settle()
  assert.equal(ready(h.states).rejectedEdits, undefined)
  h.controller.dispose()
})

test('re-entering the current value clears only that field without another journal write', async () => {
  const h = harness()
  const { session: initial } = await loadServer(h)
  h.slots.failWrite = true
  h.controller.updateSet('exercise-user-a', 'set-user-a', 'weight', '70')
  h.controller.updateSet('exercise-user-a', 'set-user-a', 'weight', '65')
  await settle()
  assert.equal(h.controller.savedSession(), initial)
  assert.equal(h.slots.writeCount, 1)

  h.controller.updateSet('exercise-user-a', 'set-user-a', 'weight', '70')
  h.controller.updateSet('exercise-user-a', 'set-user-a', 'reps', '10')
  await settle()
  h.slots.failWrite = false
  h.controller.applyOverload('exercise-user-a', { weight: 70, reps: 1000 })
  h.controller.adjustSet('exercise-user-a', 'set-user-a', 'reps', 1)
  await h.controller.refreshUnits('user-a', 'lbs')
  assert.equal(ready(h.states).rejectedEdits?.length, 2)
  const writes = h.slots.writeCount
  h.controller.updateSet('exercise-user-a', 'set-user-a', 'weight', '70')
  await settle()
  assert.deepEqual(ready(h.states).rejectedEdits, [['reps', 'exercise-user-a', 'set-user-a']])
  assert.equal(h.slots.writeCount, writes)
  assert.equal(h.controller.savedSession(), null)
  h.controller.dispose()
})

test('a step queued before a refusal cannot clear it, a later one can', async () => {
  const steps = {
    weight: (c: ActiveSessionController) => c.adjustSet('exercise-user-a', 'set-user-a', 'weight', 2.5),
    addSet: (c: ActiveSessionController) => c.addSets(['exercise-user-a']),
  }
  for (const [name, step] of Object.entries(steps)) {
    const h = harness()
    await loadServer(h)
    const gate = deferred<void>()
    h.slots.writeGate = gate.promise
    const refused = step(h.controller)
    const accepted = step(h.controller)
    gate.reject(new Error('disk full'))
    await settle()
    const { exercises: [exercise] } = ready(h.states).session
    assert.deepEqual([exercise!.sets[0]!.weight, exercise!.sets.length], name === 'weight' ? ['67.5', 1] : ['65', 2])
    if (name === 'addSet') assert.deepEqual([await refused, (await accepted)?.exercises[0]!.sets.length], [null, 2])
    assert.equal(ready(h.states).rejectedEdits?.length, 1, name)
    step(h.controller)
    await settle()
    assert.equal(ready(h.states).rejectedEdits, undefined, name)
    h.controller.dispose()
  }
})

test('adding a round cannot leave half of it in the offline journal after a write failure', async () => {
  const h = harness()
  h.controller.start('user-a')
  await settle()
  const data = session('user-a')
  const first = { ...data.exercises[0]!, group: 'pair' }
  const second = { ...first, exerciseId: 'ohp', name: 'Overhead Press', clientId: 'b', sets: [{ ...first.sets[0]!, clientId: 'b1', weight: '40' }] }
  h.listeners[0]!.next({ ...snapshot('user-a'), data: { ...data, exercises: [first, second] } })
  await settle()
  const ids = ready(h.states).session.exercises.map(e => e.clientId)
  const addRound = () => h.controller.addSets(ids)
  const gate = deferred<void>()
  h.slots.writeGate = gate.promise
  const pending = addRound()
  gate.reject(new Error('disk full'))
  await pending
  assert.deepEqual(ready(h.states).session.exercises.map(e => e.sets.length), [1, 1])
  assert.equal(ready(h.states).syncStatus, 'storage-error')
  assert.deepEqual(await new TwoSlotSessionJournal(h.slots).load('user-a'), { status: 'empty' })
  await addRound()
  const restored = await new TwoSlotSessionJournal(h.slots).load('user-a')
  assert.equal(restored.status, 'draft')
  assert.deepEqual(restored.draft.session.exercises.map(e => e.sets.map(s => s.weight)), [['65', '65'], ['40', '40']])
  h.controller.dispose()
})

test('logging a set queued behind its rejected input cannot log the older value', async () => {
  const h = harness()
  await loadServer(h)
  const gate = deferred<void>()
  h.slots.writeGate = gate.promise
  h.controller.updateSet('exercise-user-a', 'set-user-a', 'weight', '70')
  const logged = h.controller.setDone('exercise-user-a', 'set-user-a', true)
  gate.reject(new Error('disk full'))
  assert.equal(await logged, null)
  const set = ready(h.states).session.exercises[0]!.sets[0]!
  assert.equal(set.weight, '65')
  assert.equal(set.done, false)
  assert.deepEqual(ready(h.states).rejectedEdits, [['weight', 'exercise-user-a', 'set-user-a']])
  h.controller.updateSet('exercise-user-a', 'set-user-a', 'weight', '70')
  const corrected = await h.controller.setDone('exercise-user-a', 'set-user-a', true)
  assert.equal(corrected?.exercises[0]!.sets[0]!.weight, '70')
  assert.equal(corrected?.exercises[0]!.sets[0]!.done, true)
  h.controller.dispose()
})

test('only a persisted removal clears refusals for the removed set or exercise', async () => {
  const h = harness()
  await loadServer(h)
  h.controller.addSets(['exercise-user-a'])
  const other = h.controller.addExercise('bench-press', 'Bench Press', 'global')
  await settle()
  const [first, second] = ready(h.states).session.exercises
  const remaining = first!.sets[1]!.clientId
  const unrelated = second!.sets[0]!.clientId
  h.slots.failWrite = true
  await h.controller.setDone('exercise-user-a', 'set-user-a', true)
  h.controller.updateSet('exercise-user-a', remaining, 'weight', '75')
  h.controller.updateSet(other, unrelated, 'weight', '85')
  h.controller.removeSet('exercise-user-a', 'set-user-a')
  await settle()
  assert.equal(ready(h.states).rejectedEdits?.length, 4)
  h.slots.failWrite = false
  h.controller.removeSet('exercise-user-a', 'set-user-a')
  await settle()
  assert.deepEqual(ready(h.states).rejectedEdits, [['weight', 'exercise-user-a', remaining], ['weight', other, unrelated]])
  h.controller.removeExercise('exercise-user-a')
  await settle()
  assert.deepEqual(ready(h.states).rejectedEdits, [['weight', other, unrelated]])
  h.controller.dispose()
})

test('a refused log prevents finishing even when another set has synced', async () => {
  const h = harness()
  await loadServer(h)
  const data = session('user-a')
  const sets = data.exercises[0]!.sets
  sets.push({ ...sets[0]!, clientId: 'second' })
  h.listeners[0]!.next({ ...snapshot('user-a'), data })
  await settle()
  h.slots.failWrite = true
  assert.equal(await h.controller.setDone('exercise-user-a', 'second', true), null)
  h.slots.failWrite = false
  await h.controller.setDone('exercise-user-a', 'set-user-a', true)
  assert.deepEqual(ready(h.states).rejectedEdits, [['done', 'exercise-user-a', 'second']])
  await advance(400)
  const { session: sent, requested } = h.saves[0]!
  h.listeners[0]!.next({ ...snapshot('user-a'), data: { ...data, ...sent, sessionRevision: requested } })
  await settle()
  assert.equal(await h.controller.prepareFinish(ready(h.states).session), null)
  await h.controller.setDone('exercise-user-a', 'second', true)
  assert.equal(ready(h.states).rejectedEdits, undefined)
  h.controller.dispose()
})

test('recovering an earlier edit cannot acknowledge a set the device refused', async () => {
  for (const recovery of ['timer', 'retry', 'listener', 'conflict'] as const) {
    const h = harness()
    await loadServer(h)
    h.controller.setLabel('Pull')
    await settle()
    h.slots.failWrite = recovery === 'timer'
    await advance(400)
    if (recovery === 'retry') h.saves[0]!.result.reject(new Error('denied'))
    if (recovery === 'listener') h.listeners[0]!.error(new Error('offline'))
    if (recovery === 'conflict') h.listeners[0]!.next(snapshot('user-a', 'web'))
    h.slots.failWrite = true
    assert.equal(await h.controller.setDone('exercise-user-a', 'set-user-a', true), null)
    const refused = ready(h.states)
    assert.ok(refused.rejectedEdits, recovery)
    assert.equal(refused.session.exercises[0]!.sets[0]!.done, false)
    assert.equal(refused.syncStatus, recovery === 'timer' ? 'storage-error' : recovery === 'conflict' ? 'conflict' : 'failed')
    h.slots.failWrite = false
    if (recovery === 'conflict') h.controller.discardLocalChanges()
    else {
      if (recovery === 'timer') await advance(2_000)
      else h.controller.retrySave()
      await settle()
      const { session: sent, requested } = h.saves.at(-1)!
      assert.equal(sent.label, 'Pull')
      assert.equal(sent.exercises[0]!.sets[0]!.done, false)
      h.listeners.at(-1)!.next({ ...snapshot('user-a'), data: session('user-a', requested, 'Pull') })
    }
    await settle()
    const current = ready(h.states)
    assert.ok(current.rejectedEdits, recovery)
    assert.equal(h.controller.savedSession(), null)
    assert.deepEqual(await new TwoSlotSessionJournal(h.slots).load('user-a'), { status: 'empty' })
    h.controller.dismissRejectedEdits(current.rejectedEdits)
    assert.equal(h.controller.savedSession(), current.session)
    h.controller.dispose()
  }
})

test('a refused edit on a logged set keeps failure semantics and retrying changes only that set', async () => {
  const h = harness()
  await loadServer(h)
  h.controller.addSets(['exercise-user-a'])
  const logged = await h.controller.setDone('exercise-user-a', 'set-user-a', true)
  assert.equal(logged?.exercises[0]!.sets[0]!.done, true)
  const correct = () => h.controller.updateSet('exercise-user-a', 'set-user-a', 'weight', '70')
  h.slots.failWrite = true
  correct()
  await settle()
  assert.equal(ready(h.states).syncStatus, 'storage-error')
  assert.deepEqual(ready(h.states).session.exercises[0]!.sets.map(set => set.weight), ['65', '65'])
  assert.deepEqual(ready(h.states).rejectedEdits, [['weight', 'exercise-user-a', 'set-user-a']])
  assert.equal(h.controller.savedSession(), null)
  h.slots.failWrite = false
  correct()
  await settle()
  assert.deepEqual(ready(h.states).session.exercises[0]!.sets.map(set => [set.weight, set.done]), [['70', true], ['65', false]])
  assert.equal(ready(h.states).rejectedEdits, undefined)
  assert.equal(ready(h.states).syncStatus, 'local')
  const stored = await new TwoSlotSessionJournal(h.slots).load('user-a')
  assert.equal(stored.status, 'draft')
  if (stored.status === 'draft') assert.deepEqual(stored.draft.session.exercises[0]!.sets.map(set => set.weight), ['70', '65'])
  h.controller.dispose()
})

test('ordered journal writes and failure semantics hold during multi-digit and stepper edits on a logged set', async () => {
  const h = harness()
  await loadServer(h)
  const base = session('user-a', 'revision-2')
  const data = {
    ...base,
    exercises: [{
      ...base.exercises[0]!,
      sets: [
        { clientId: 's0', weight: '80', reps: '5', done: true, completedAt: 10 },
        { clientId: 's1', weight: '80', reps: '5', done: false },
        { clientId: 's2', weight: '80', reps: '5', done: true, completedAt: 20 },
      ],
    }],
  }
  h.listeners[0]!.next({ ...snapshot('user-a', 'revision-2'), data })
  await settle()

  // Queued multi-digit edits after a failed first write preserve order, resolve the input target, and never touch other sets.
  const firstGate = deferred<void>()
  h.slots.writeGate = firstGate.promise
  const beforeTyping = h.states.length
  h.controller.updateSet('exercise-user-a', 's0', 'weight', '7')
  h.controller.updateSet('exercise-user-a', 's0', 'weight', '75')
  h.controller.updateSet('exercise-user-a', 's0', 'weight', '75.5')
  firstGate.reject(new Error('disk full'))
  await settle()
  for (const state of h.states.slice(beforeTyping)) {
    if (state.status !== 'ready') continue
    assert.deepEqual(state.session.exercises[0]!.sets.slice(1).map(set => [set.weight, set.done]), [['80', false], ['80', true]])
  }
  assert.deepEqual(ready(h.states).session.exercises[0]!.sets.map(set => set.weight), ['75.5', '80', '80'])
  assert.equal(ready(h.states).rejectedEdits, undefined)
  const typedDraft = await new TwoSlotSessionJournal(h.slots).load('user-a')
  assert.equal(typedDraft.status, 'draft')
  if (typedDraft.status === 'draft') assert.deepEqual(typedDraft.draft.session.exercises[0]!.sets.map(set => set.weight), ['75.5', '80', '80'])

  // A step queued behind a failed step applies only once to the logged set and keeps the refusal until a later step succeeds.
  const stepGate = deferred<void>()
  h.slots.writeGate = stepGate.promise
  h.controller.adjustSet('exercise-user-a', 's0', 'weight', -2.5)
  h.controller.adjustSet('exercise-user-a', 's0', 'weight', -2.5)
  stepGate.reject(new Error('disk full'))
  await settle()
  assert.deepEqual(ready(h.states).session.exercises[0]!.sets.map(set => set.weight), ['73', '80', '80'])
  assert.deepEqual(ready(h.states).rejectedEdits, [['weight', 'exercise-user-a', 's0']])

  h.controller.adjustSet('exercise-user-a', 's0', 'weight', -2.5)
  await settle()
  assert.deepEqual(ready(h.states).session.exercises[0]!.sets.map(set => set.weight), ['70.5', '80', '80'])
  assert.equal(ready(h.states).rejectedEdits, undefined)
  await advance(400)
  assert.equal(h.saves.length, 1)
  assert.deepEqual(h.saves[0]!.session.exercises[0]!.sets.map(set => [set.weight, set.done]), [['70.5', true], ['80', false], ['80', true]])
  h.controller.dispose()
})

test('a lasting device failure pauses automatic retries and Retry settles only the current durable draft', async () => {
  for (const stage of ['prepare', 'clear', 'rebase'] as const) {
    const h = harness()
    await loadServer(h)
    h.controller.setDone('exercise-user-a', 'set-user-a', true)
    await settle()
    if (stage !== 'prepare') {
      await advance(400)
      if (stage === 'rebase') {
        h.controller.setLabel('Pull')
        await settle()
      }
    }
    h.slots.failWrite = true
    const before = h.slots.writeCount
    if (stage === 'prepare') mock.timers.tick(400)
    else {
      const { requested, session: sent } = h.saves[0]!
      h.listeners[0]!.next({ ...snapshot('user-a', requested), data: { ...session('user-a', requested), exercises: sent.exercises } })
    }
    await settle()
    await advance(2_000)
    await advance(120_000)
    assert.equal(h.slots.writeCount - before, 2, stage)
    assert.equal(ready(h.states).syncStatus, 'storage-error')
    assert.equal(ready(h.states).canRetryStorage, true)
    assert.equal(h.saves.length, stage === 'prepare' ? 0 : 1)
    h.slots.failWrite = false
    h.controller.retrySave()
    await advance(0)
    assert.equal(h.saves.length, stage === 'rebase' ? 2 : 1, stage)
    assert.equal(h.saves.at(-1)?.session.exercises[0]?.sets[0]?.done, true)
    if (stage === 'rebase') {
      assert.equal(h.saves[1]?.expected, h.saves[0]?.requested)
      assert.equal(h.saves[1]?.session.label, 'Pull')
    }
    if (stage === 'clear') {
      assert.equal(ready(h.states).syncStatus, 'saved')
      assert.deepEqual(await new TwoSlotSessionJournal(h.slots).load('user-a'), { status: 'empty' })
    }
    h.controller.dispose()
  }
})

test('sets still reach the server after one failed device write, before the save or at its acknowledgement', async () => {
  for (const failing of ['before the save', 'at the acknowledgement'] as const) {
    const h = harness()
    const initial = await loadServer(h)
    const exercise = initial.session.exercises[0]!
    const set = exercise.sets[0]!
    h.controller.updateSet(exercise.clientId, set.clientId, 'reps', '9')
    await wait()
    if (failing === 'at the acknowledgement') {
      h.controller.retrySave()
      await wait()
      h.saves[0]!.result.resolve()
      await wait()
    }
    h.slots.failWrite = true
    if (failing === 'at the acknowledgement') h.listeners[0]!.next({ ...snapshot('user-a', 'request-1'), data: { ...session('user-a', 'request-1'), exercises: h.saves[0]!.session.exercises } })
    await wait(450)
    assert.equal(ready(h.states).syncStatus, 'storage-error', failing)
    h.slots.failWrite = false
    h.controller.updateSet(exercise.clientId, set.clientId, 'weight', '70')
    // The listener stays quiet: nothing on the server changes and the connection never drops.
    await wait(3_000)
    assert.equal(h.saves.at(-1)?.session.exercises[0]?.sets[0]?.weight, '70', failing)
    h.controller.dispose()
  }
})

test('a failed device write is retried without another edit, so Finish is not blocked after the last set', async () => {
  const h = harness()
  const initial = await loadServer(h)
  h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  h.slots.failWrite = true
  await wait(450)
  assert.equal(h.saves.length, 0)
  h.slots.failWrite = false
  await wait(3_000)
  assert.equal(h.saves.length, 1)
  h.slots.failWrite = true
  h.saves[0]!.result.resolve()
  const { requested, session: sent } = h.saves[0]!
  h.listeners[0]!.next({ ...snapshot('user-a', requested), data: { ...session('user-a', requested), exercises: sent.exercises } })
  await wait()
  h.slots.failWrite = false
  await wait(3_000)
  assert.equal(ready(h.states).syncStatus, 'saved')
  assert.equal(h.saves.length, 1)
})

test('settling the journal cannot confirm a session after a cached or locally pending snapshot', async () => {
  for (const metadata of [{ fromCache: true }, { hasPendingWrites: true }]) {
    const h = harness()
    await loadServer(h)
    h.controller.setDone('exercise-user-a', 'set-user-a', true)
    h.controller.retrySave()
    await advance(0)
    const { requested, session: sent } = h.saves[0]!
    const ack = { ...snapshot('user-a', requested), data: { ...session('user-a', requested), exercises: sent.exercises } }
    h.slots.failWrite = true
    h.listeners[0]!.next(ack)
    await settle()
    assert.equal(ready(h.states).syncStatus, 'storage-error')
    h.listeners[0]!.next({ ...ack, ...metadata })
    await settle()
    assert.equal(ready(h.states).stale, true)
    h.slots.failWrite = false
    if (metadata.hasPendingWrites) await h.controller.refreshUnits('user-a', 'lbs')
    await advance(2_000)
    assert.equal(ready(h.states).stale, true)
    assert.equal(h.controller.savedSession(), null)
    assert.equal(h.saves.length, 1)
    assert.deepEqual(await new TwoSlotSessionJournal(h.slots).load('user-a'), { status: 'empty' })
    h.listeners[0]!.next(ack)
    await settle()
    assert.equal(ready(h.states).stale, false)
    assert.equal(ready(h.states).syncStatus, 'saved')
    h.controller.dispose()
  }
})

test('closure checks the live revision and refuses queued edits and listener events before the next render', async () => {
  const h = harness()
  const { session: initial } = await loadServer(h)
  assert.equal(h.controller.savedSession(initial), initial)
  h.listeners[0]!.next({ ...snapshot('user-a'), fromCache: true })
  assert.equal(h.controller.savedSession(), null)
  await settle()
  assert.equal(h.controller.savedSession(initial), null)
  h.listeners[0]!.next(snapshot('user-a', 'web'))
  await settle()
  const latest = ready(h.states).session
  assert.equal(h.controller.savedSession(initial), null)
  assert.equal(h.controller.savedSession(), latest)
  const staleFinish = h.controller.prepareFinish(initial)
  await settle()
  assert.equal(h.slots.writeCount, 0)
  assert.equal(await staleFinish, null)
  const disk = deferred<void>()
  h.slots.writeGate = disk.promise
  h.controller.setDone('exercise-user-a', 'set-user-a', true)
  assert.equal(h.controller.savedSession(latest), null)
  await settle()
  assert.equal(ready(h.states).syncStatus, 'saved')
  assert.equal(h.controller.savedSession(), null)
  disk.resolve()
  await settle()
  assert.equal(ready(h.states).syncStatus, 'local')
  assert.equal(h.controller.savedSession(), null)
  h.controller.dispose()
})

test('keeps edits made during a write and advances only after authoritative acknowledgement', async () => {
  const h = harness()
  const initial = await loadServer(h)
  const exercise = initial.session.exercises[0]!
  const set = exercise.sets[0]!
  h.controller.updateSet(exercise.clientId, set.clientId, 'reps', '9')
  await wait()
  h.controller.retrySave()
  await wait()
  assert.equal(h.saves.length, 1)
  h.listeners[0]!.next(snapshot('user-a', 'revision-user-a'))
  h.listeners[0]!.next(snapshot('user-a', 'revision-user-a'))
  await wait()
  assert.equal(h.saves.length, 1)
  assert.equal(h.saves[0]?.expected, 'revision-user-a')
  assert.equal(h.saves[0]?.session.exercises[0]?.sets[0]?.reps, '9')

  h.controller.updateSet(exercise.clientId, set.clientId, 'reps', '10')
  await wait()
  h.saves[0]!.result.resolve()
  h.listeners[0]!.next(snapshot('user-a', 'request-1'))
  await wait(30)
  assert.equal(h.saves.length, 2)
  assert.equal(h.saves[1]?.expected, 'request-1')
  assert.equal(h.saves[1]?.session.exercises[0]?.sets[0]?.reps, '10')
})

test('serializes a delayed journal edit before acknowledgement so newer input cannot be cleared', async () => {
  const h = harness()
  const initial = await loadServer(h)
  const exercise = initial.session.exercises[0]!
  const set = exercise.sets[0]!
  h.controller.updateSet(exercise.clientId, set.clientId, 'reps', '9')
  await wait()
  h.controller.retrySave()
  await wait()
  const disk = deferred<void>()
  h.slots.writeGate = disk.promise
  h.controller.updateSet(exercise.clientId, set.clientId, 'reps', '10')
  const acknowledged = session('user-a', 'request-1')
  acknowledged.exercises[0]!.sets[0]!.reps = '9'
  h.listeners[0]!.next({ exists: true, data: acknowledged, fromCache: false, hasPendingWrites: false })
  await wait()
  assert.equal(ready(h.states).session.exercises[0]?.sets[0]?.reps, '9')
  disk.resolve()
  await wait(40)
  assert.equal(ready(h.states).session.exercises[0]?.sets[0]?.reps, '10')
  assert.equal(h.saves.length, 2)
  assert.equal(h.saves[1]?.session.exercises[0]?.sets[0]?.reps, '10')
})

test('retains stable row IDs across cached and authoritative copies of one revision', async () => {
  const h = harness()
  h.controller.start('user-a')
  await wait()
  const withoutIds = session('user-a')
  delete (withoutIds.exercises[0] as Partial<typeof withoutIds.exercises[number]>).clientId
  delete (withoutIds.exercises[0]!.sets[0] as Partial<typeof withoutIds.exercises[number]['sets'][number]>).clientId
  h.listeners[0]!.next({ exists: true, data: withoutIds, fromCache: true, hasPendingWrites: false })
  await wait()
  const cachedIds = [ready(h.states).session.exercises[0]!.clientId, ready(h.states).session.exercises[0]!.sets[0]!.clientId]
  h.listeners[0]!.next({ exists: true, data: withoutIds, fromCache: false, hasPendingWrites: false })
  await wait()
  assert.deepEqual([ready(h.states).session.exercises[0]!.clientId, ready(h.states).session.exercises[0]!.sets[0]!.clientId], cachedIds)
})

test('allows cached offline editing but does not write before an authoritative revision check', async () => {
  const h = harness()
  h.controller.start('user-a')
  await wait()
  h.listeners[0]!.next({ ...snapshot('user-a'), fromCache: true })
  await wait()
  const cached = ready(h.states).session
  h.controller.updateSet(cached.exercises[0]!.clientId, cached.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  assert.equal(ready(h.states).session.exercises[0]?.sets[0]?.reps, '9')
  assert.equal(h.saves.length, 0)
  h.listeners[0]!.next(snapshot('user-a'))
  await wait(30)
  assert.equal(h.saves.length, 1)
})

test('a different cached revision remains the basis for offline edits until the server confirms it', async () => {
  const h = harness()
  await loadServer(h)
  const data = session('user-a', 'web')
  data.exercises[0]!.sets.push({ clientId: 'new', weight: '70', reps: '7', done: false })
  h.listeners[0]!.next({ ...snapshot('user-a'), data, fromCache: true })
  await settle()
  h.controller.updateSet('exercise-user-a', 'new', 'reps', '10')
  await settle()
  assert.equal(ready(h.states).session.exercises[0]!.sets[1]!.reps, '10')
  await advance(400)
  assert.equal(h.saves.length, 0)
  assert.equal(h.controller.savedSession(), null)
  h.listeners[0]!.next({ ...snapshot('user-a'), data })
  await advance(0)
  assert.equal(h.saves[0]?.expected, 'web')
  assert.equal(h.saves[0]?.session.exercises[0]!.sets[1]!.reps, '10')
  h.controller.dispose()
})

test('CAS-upgrades an authoritative legacy document with a null revision', async () => {
  const h = harness()
  const initial = await loadServer(h, 'user-a', null)
  h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  h.controller.retrySave()
  await wait()
  assert.equal(h.saves.length, 1)
  assert.equal(h.saves[0]?.expected, null)
})

test('recovers a lost acknowledgement after restart without replaying the mutation', async () => {
  const slots = new MemorySlots()
  const first = harness({ slots })
  const initial = await loadServer(first)
  first.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  first.controller.retrySave()
  await wait()
  assert.equal(first.saves.length, 1)
  first.controller.dispose()

  const second = harness({ slots })
  second.controller.start('user-a')
  await wait()
  const acknowledged = session('user-a', 'request-1')
  acknowledged.exercises[0]!.sets[0]!.reps = '9'
  second.listeners[0]!.next({ exists: true, data: acknowledged, fromCache: false, hasPendingWrites: false })
  await wait(30)
  assert.equal(ready(second.states).syncStatus, 'saved')
  assert.equal(second.saves.length, 0)
  assert.deepEqual(await new TwoSlotSessionJournal(slots).load('user-a'), { status: 'empty' })
})

test('unknown revisions, replacement and deletion retain the draft until explicit discard', async () => {
  for (const scenario of ['changed', 'replaced', 'closed'] as const) {
    const h = harness()
    const initial = await loadServer(h)
    h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
    await wait()
    if (scenario === 'changed') h.listeners[0]!.next(snapshot('user-a', 'web-revision'))
    if (scenario === 'replaced') h.listeners[0]!.next({ ...snapshot('user-a', 'replacement'), data: { ...session('user-a', 'replacement'), sessionId: 'other-session' } })
    if (scenario === 'closed') h.listeners[0]!.next({ exists: false, data: null, fromCache: false, hasPendingWrites: false })
    await wait()
    assert.equal(ready(h.states).conflict, scenario)
    assert.equal(ready(h.states).session.exercises[0]?.sets[0]?.reps, '9')
    h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '10')
    h.listeners[0]!.next({ ...snapshot('user-a'), fromCache: true })
    await wait()
    assert.equal(ready(h.states).syncStatus, 'conflict')
    h.controller.discardLocalChanges()
    await wait()
    assert.equal(scenario === 'closed' ? h.states.at(-1)?.status : ready(h.states).syncStatus, scenario === 'closed' ? 'empty' : 'saved')
  }
})

test('duplicate callbacks and late completion after account switch cannot advance the next account', async () => {
  const h = harness()
  const initial = await loadServer(h)
  h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  h.controller.retrySave()
  await wait()
  h.controller.start('user-b')
  await wait()
  h.saves[0]!.result.resolve()
  h.listeners[0]!.next(snapshot('user-a', 'request-1'))
  await wait()
  assert.equal(h.states.at(-1)?.status, 'loading')
  h.listeners[1]!.next(snapshot('user-b'))
  await wait()
  assert.equal(ready(h.states).session.sessionId, 'session-user-b')
  h.listeners[0]!.next(snapshot('user-a', 'request-1'))
  await wait()
  assert.equal(ready(h.states).session.sessionId, 'session-user-b')
})

test('permission failures hide remote content while offline errors retain an owner-scoped draft', async () => {
  const h = harness()
  await loadServer(h)
  h.listeners[0]!.error({ code: 'firestore/permission-denied' })
  await wait()
  assert.equal(h.states.at(-1)?.status, 'error')
  assert.equal(h.states.at(-1)?.session, null)

  const local = harness()
  const initial = await loadServer(local)
  local.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  local.slots.failWrite = true
  await advance(400)
  assert.equal(ready(local.states).syncStatus, 'storage-error')
  local.listeners[0]!.error(new Error('offline'))
  await wait()
  local.slots.failWrite = false
  assert.equal(ready(local.states).session.exercises[0]?.sets[0]?.reps, '9')
  assert.equal(ready(local.states).stale, true)
  assert.equal(ready(local.states).syncStatus, 'failed')
  local.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '10')
  await wait()
  assert.equal(ready(local.states).syncStatus, 'failed')
  local.controller.retrySave()
  await settle()
  local.listeners[1]!.next(snapshot('user-a'))
  await advance(0)
  assert.equal(local.saves[0]?.session.exercises[0]?.sets[0]?.reps, '10')
  local.controller.dispose()
})

test('stateForAccount masks a previous account immediately', () => {
  const accountA: ActiveSessionState = {
    status: 'ready', session: { sessionId: 'session-a', sessionRevision: 'revision-a', startedAt: 1, templateId: null, exercises: [] },
    units: 'kg', stale: false, syncStatus: 'saved',
  }
  assert.equal(stateForAccount('b', 'a', accountA).status, 'loading')
  assert.equal(stateForAccount('b', 'b', accountA), accountA)
})

test('a transaction conflict stops retries and keeps the durable draft', async () => {
  const h = harness()
  const initial = await loadServer(h)
  h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  h.controller.retrySave()
  await wait()
  h.saves[0]!.result.reject(new ConflictError())
  await wait()
  assert.equal(ready(h.states).syncStatus, 'conflict')
  assert.equal(h.saves.length, 1)
  const acknowledged = session('user-a', 'request-1')
  acknowledged.exercises[0]!.sets[0]!.reps = '9'
  h.listeners[0]!.next({ exists: true, data: acknowledged, fromCache: false, hasPendingWrites: false })
  await wait(30)
  assert.equal(ready(h.states).syncStatus, 'saved')
  assert.equal(ready(h.states).conflict, undefined)
})

test('bounds transient retries per request and starts one more cycle when the server is reachable again', async () => {
  const h = harness()
  const initial = await loadServer(h)
  h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  h.controller.retrySave()
  await wait()
  h.saves[0]!.result.reject({ transient: true })
  await wait(350)
  h.saves[1]!.result.reject({ transient: true })
  await wait(650)
  h.saves[2]!.result.reject({ transient: true })
  await wait()
  assert.equal(ready(h.states).syncStatus, 'failed')
  // A server snapshot means the connection is back: one more bounded cycle, and a duplicate snapshot adds nothing.
  h.listeners[0]!.next(snapshot('user-a'))
  h.listeners[0]!.next(snapshot('user-a'))
  await wait(30)
  assert.equal(h.saves.length, 4)
  assert.equal(ready(h.states).syncStatus, 'saving')
  h.saves[3]!.result.reject({ transient: true })
  await wait(350)
  h.saves[4]!.result.reject({ transient: true })
  await wait(650)
  h.saves[5]!.result.reject({ transient: true })
  await wait()
  assert.equal(ready(h.states).syncStatus, 'failed')
  h.controller.retrySave()
  await wait()
  assert.equal(h.saves.length, 7)
})

test('a permanent save failure waits for an explicit Retry even when the server is reachable', async () => {
  const h = harness()
  const initial = await loadServer(h)
  h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'reps', '9')
  await wait()
  h.controller.retrySave()
  await wait()
  h.saves[0]!.result.reject(new Error('permission-denied'))
  await wait()
  assert.equal(ready(h.states).syncStatus, 'failed')
  h.listeners[0]!.next(snapshot('user-a'))
  await wait(30)
  assert.equal(h.saves.length, 1)
})

test('corrupt startup is absorbing and cannot be overwritten by a queued snapshot', async () => {
  const slots = new MemorySlots()
  slots.values.set('user-a:0', '{broken')
  const h = harness({ slots })
  h.controller.start('user-a')
  h.listeners[0]!.next(snapshot('user-a'))
  await wait(30)
  const failed = h.states.at(-1)
  assert.equal(failed?.status, 'error')
  if (failed?.status === 'error') assert.match(failed.message, /damaged/)
})

test('a recovered offline draft wins when units lookup fails before journal recovery', async () => {
  const slots = new MemorySlots()
  const journal = new TwoSlotSessionJournal(slots)
  await journal.load('user-a')
  const stored = session('user-a')
  await journal.writeDraft('user-a', { session: {
    sessionId: stored.sessionId, sessionRevision: stored.sessionRevision, startedAt: stored.startedAt,
    templateId: null, label: stored.label, exercises: stored.exercises as ActiveWorkout['exercises'],
  }, units: 'lbs', baseRevision: stored.sessionRevision, pending: null })
  const h = harness({ slots, readUnits: async () => { throw new Error('offline') } })
  h.controller.start('user-a')
  await wait(30)
  assert.equal(ready(h.states).units, 'lbs')
  assert.equal(ready(h.states).stale, true)
})

test('label-only and exercise add/remove edits are saved as draft changes', async () => {
  const h = harness()
  await loadServer(h)
  h.controller.setLabel('Pull')
  await wait()
  assert.equal(ready(h.states).session.label, 'Pull')
  h.controller.retrySave()
  await wait()
  assert.equal(h.saves.length, 1)
  assert.equal(h.saves[0]?.session.label, 'Pull')
  h.saves[0]!.result.resolve()
  h.listeners[0]!.next({ ...snapshot('user-a', 'request-1'), data: { ...session('user-a', 'request-1', 'Pull') } })
  await wait(30)
  assert.equal(ready(h.states).syncStatus, 'saved')

  const addedId = h.controller.addExercise('custom-1', 'Mine', 'user')
  await wait()
  const added = ready(h.states).session
  assert.equal(added.exercises.at(-1)?.clientId, addedId)
  assert.equal(added.exercises.at(-1)?.exerciseSource, 'user')
  h.controller.removeExercise(added.exercises[0]!.clientId)
  await wait()
  assert.deepEqual(ready(h.states).session.exercises.map(({ clientId }) => clientId), [addedId])
})

async function finishDuringSync(h: ReturnType<typeof harness>, signal?: AbortSignal) {
  const { session: initial } = await loadServer(h)
  assert.equal(await h.controller.prepareFinish(initial), null)
  const data = session('user-a')
  const sets = data.exercises[0]!.sets
  sets.push({ ...sets[0]!, clientId: 'second' })
  h.listeners[0]!.next({ ...snapshot('user-a'), data })
  await settle()
  const edited = await h.controller.setDone('exercise-user-a', 'set-user-a', true)
  assert.ok(edited)
  const result = h.controller.prepareFinish(edited, signal)
  await advance(0)
  assert.equal(h.saves.length, 1)
  return { edited, result, save: h.saves[0]! }
}

test('Finish drains a pending log once, locks editing and leaves every other set open', async () => {
  const h = harness()
  const { edited, result, save } = await finishDuringSync(h)
  assert.equal(await h.controller.prepareFinish(edited), null)
  h.controller.setLabel('Pull')
  await settle()
  assert.equal(ready(h.states).session.label, 'Push')
  assert.deepEqual(save.session.exercises[0]!.sets.map(set => set.done), [true, false])
  save.result.reject({ transient: true })
  await settle()
  assert.equal(h.controller.savedSession(), null)
  const remote = { ...session('user-a'), ...save.session, sessionRevision: save.requested }
  h.listeners[0]!.next({ ...snapshot('user-a'), data: remote })
  const confirmed = await result
  assert.equal(confirmed?.sessionRevision, save.requested)
  assert.equal(h.controller.savedSession(), confirmed)
  assert.deepEqual(confirmed?.exercises[0]!.sets.map(set => set.done), [true, false])
  assert.equal(h.saves.length, 1)
  h.controller.dispose()
})

test('Finish waits for a new edit queued behind an in-flight write', async () => {
  const h = harness()
  await loadServer(h)
  h.controller.setLabel('Upper')
  await settle()
  await advance(400)
  const first = h.saves[0]!
  const edited = await h.controller.setDone('exercise-user-a', 'set-user-a', true)
  assert.ok(edited)
  const result = h.controller.prepareFinish(edited)
  h.listeners[0]!.next({ ...snapshot('user-a'), data: { ...session('user-a'), ...first.session, sessionRevision: first.requested } })
  await advance(0)
  assert.equal(h.saves.length, 2)
  const last = h.saves[1]!
  assert.equal(last.session.exercises[0]!.sets[0]!.done, true)
  h.listeners[0]!.next({ ...snapshot('user-a'), data: { ...session('user-a'), ...last.session, sessionRevision: last.requested } })
  assert.equal((await result)?.sessionRevision, last.requested)
  h.controller.dispose()
})

test('an aborted, refused, stale or timed-out flush never authorizes a late Finish', async () => {
  for (const reason of ['abort', 'reject', 'timeout', 'conflict', 'dispose', 'mismatch']) {
    const h = harness({ finishWaitMs: 60 })
    const cancel = new AbortController()
    const { result, save } = await finishDuringSync(h, cancel.signal)
    const confirmed = { ...session('user-a'), ...save.session, sessionRevision: save.requested }
    if (reason === 'abort') cancel.abort()
    if (reason === 'timeout') await advance(60)
    if (reason === 'dispose') h.controller.dispose()
    if (reason === 'reject') save.result.reject(new Error('permission-denied'))
    if (reason === 'conflict') h.listeners[0]!.next(snapshot('user-a', 'web'))
    if (reason === 'mismatch') h.listeners[0]!.next({ ...snapshot('user-a'), data: { ...confirmed, label: 'Pull' } })
    assert.equal(await result, null, reason)
    if (reason !== 'dispose' && reason !== 'conflict') {
      h.listeners[0]!.next({ ...snapshot('user-a'), data: confirmed })
      await settle()
      h.controller.setLabel('Recovered')
      await settle()
      assert.equal(ready(h.states).session.label, 'Recovered')
    }
    h.controller.dispose()
  }
})

test('a cut that changes only the compression record is saved, not dropped as unchanged content', async () => {
  const h = harness()
  await loadServer(h)
  const before = ready(h.states).session
  h.controller.cutRest({ ...before, label: 'Superseded preview' }, { leftMin: 2, clock: false, straight: false }, 61_000)
  await wait()
  assert.equal(ready(h.states).session.compression, before.compression)
  // One open Bench set does not fit in 2 min; the only change left is the shorter rests, so only the record changes.
  h.controller.cutRest(before, { leftMin: 2, clock: false, straight: false }, 61_000)
  await wait()
  const cut = ready(h.states).session
  assert.equal(cut.compression?.shortRest, true)
  assert.deepEqual(cut.exercises, ready(h.states).session.exercises)
  h.controller.retrySave()
  await wait()
  assert.equal(h.saves.length, 1)
  assert.deepEqual(h.saves[0]?.session.compression, cut.compression)
  h.saves[0]!.result.resolve()
  h.listeners[0]!.next({ ...snapshot('user-a', 'request-1'), data: { ...session('user-a', 'request-1'), compression: cut.compression } })
  await wait(30)
  assert.equal(ready(h.states).syncStatus, 'saved')
  assert.deepEqual(ready(h.states).session.compression, cut.compression)
})

test('editing during transient backoff retains the pending retry and drains the newer draft', async () => {
  const h = harness()
  try {
    const initial = await loadServer(h)
    const exercise = initial.session.exercises[0]!; const set = exercise.sets[0]!
    h.controller.updateSet(exercise.clientId, set.clientId, 'reps', '9')
    await wait(); h.controller.retrySave(); await wait()
    h.saves[0]!.result.reject({ transient: true }); await wait(30)
    h.controller.updateSet(exercise.clientId, set.clientId, 'reps', '10')
    await wait(450)
    assert.equal(h.saves.length, 2)
    assert.equal(h.saves[1]!.requested, h.saves[0]!.requested)
    assert.equal(h.saves[1]!.session.exercises[0]!.sets[0]!.reps, '9')
    h.saves[1]!.result.resolve()
    h.listeners[0]!.next(snapshot('user-a', 'request-1'))
    await wait(30)
    assert.equal(h.saves.length, 3)
    assert.equal(h.saves[2]!.session.exercises[0]!.sets[0]!.reps, '10')
  } finally { h.controller.dispose() }
})

test('profile units refresh is serialized with edits and preserves pending identity, canonical sets and sync state', async () => {
  const h = harness(); const initial = await loadServer(h)
  h.controller.updateSet(initial.session.exercises[0]!.clientId, initial.session.exercises[0]!.sets[0]!.clientId, 'weight', '72.5')
  await wait(430)
  const prior = await new TwoSlotSessionJournal(h.slots).load('user-a')
  assert.equal(prior.status, 'draft'); if (prior.status !== 'draft') assert.fail()
  assert.ok(prior.draft.pending)
  await h.controller.refreshUnits('user-a', 'lbs')
  assert.equal(ready(h.states).units, 'lbs'); assert.equal(ready(h.states).syncStatus, 'saving')
  const next = await new TwoSlotSessionJournal(h.slots).load('user-a')
  assert.equal(next.status, 'draft'); if (next.status !== 'draft') assert.fail()
  assert.deepEqual(next.draft, { ...prior.draft, units: 'lbs' })
  await h.controller.refreshUnits('user-a', 'kg'); assert.deepEqual(ready(h.states).session, prior.draft.session)
  assert.equal(h.saves.length, 1)
  h.slots.failWrite = true; await assert.rejects(h.controller.refreshUnits('user-a', 'lbs'))
  assert.equal(ready(h.states).units, 'kg')
  await assert.rejects(h.controller.refreshUnits('other', 'lbs'))
  h.controller.dispose()
})

test('startup profile units supersede old journal units without reconverting weights or dropping a pending write', async () => {
  const slots = new MemorySlots(); const canonical = parseSessionForTest()
  await new TwoSlotSessionJournal(slots).writeDraft('user-a', { session: canonical, units: 'kg', baseRevision: canonical.sessionRevision,
    pending: { expectedRevision: canonical.sessionRevision, requestRevision: 'pending-old', snapshot: canonical } })
  const h = harness({ slots, units: 'lbs' }); await loadServer(h)
  assert.equal(ready(h.states).units, 'lbs'); assert.equal(ready(h.states).session.exercises[0]!.sets[0]!.weight, '65')
  const stored = await new TwoSlotSessionJournal(slots).load('user-a'); assert.equal(stored.status, 'draft')
  if (stored.status === 'draft') { assert.equal(stored.draft.units, 'lbs'); assert.equal(stored.draft.pending?.requestRevision, 'pending-old') }
  h.controller.dispose()
})

test('a failed unit change during recovery resumes the draft on the snapshot already received', async () => {
  for (const edit of [false, true]) {
    const slots = new MemorySlots()
    const original = parseSessionForTest()
    const draft = { ...original, label: 'Offline' }
    await new TwoSlotSessionJournal(slots).writeDraft('user-a', { session: draft, units: 'kg', baseRevision: draft.sessionRevision, pending: null })
    const disk = deferred<void>()
    slots.readGate = disk.promise
    const h = harness({ slots, units: 'lbs' })
    h.controller.start('user-a')
    h.listeners[0]!.next(snapshot('user-a'))
    await settle()
    slots.failWrite = true
    disk.resolve()
    await settle()
    assert.equal(ready(h.states).syncStatus, 'storage-error')
    assert.equal(ready(h.states).units, 'kg')
    slots.failWrite = false
    if (edit) h.controller.setDone('exercise-user-a', 'set-user-a', true)
    await settle()
    await advance(2_000)
    assert.equal(h.saves.length, 1)
    assert.equal(h.saves[0]?.expected, original.sessionRevision)
    assert.equal(h.saves[0]?.session.label, 'Offline')
    assert.equal(h.saves[0]?.session.exercises[0]?.sets[0]?.done, edit)
    assert.equal(h.saves[0]?.session.exercises[0]?.sets[0]?.weight, '65')
    assert.equal(ready(h.states).stale, false)
    assert.equal(ready(h.states).units, 'lbs')
    const stored = await new TwoSlotSessionJournal(slots).load('user-a')
    assert.equal(stored.status, 'draft')
    assert.equal(stored.draft.units, 'lbs')
    assert.equal(stored.draft.pending?.requestRevision, h.saves[0]?.requested)
    h.controller.dispose()
  }
})

test('a late save error cannot undo a server acknowledgement while the profile units fail to persist', async () => {
  const slots = new MemorySlots()
  const saved = parseSessionForTest()
  await new TwoSlotSessionJournal(slots).writeDraft('user-a', {
    session: saved, units: 'kg', baseRevision: saved.sessionRevision,
    pending: { expectedRevision: saved.sessionRevision, requestRevision: 'offline', snapshot: saved },
  })
  const units = deferred<Units>()
  const h = harness({ slots, readUnits: () => units.promise })
  await loadServer(h)
  h.controller.setDone('exercise-user-a', 'set-user-a', true)
  await settle()
  slots.failWrite = true
  units.resolve('lbs')
  await settle()
  h.listeners[0]!.next(snapshot('user-a', 'offline'))
  await settle()
  h.saves[0]!.result.reject(new ConflictError())
  await settle()
  assert.equal(ready(h.states).syncStatus, 'storage-error')
  slots.failWrite = false
  await advance(2_000)
  assert.equal(h.saves.length, 2)
  assert.equal(h.saves[1]?.expected, 'offline')
  assert.equal(h.saves[1]?.session.exercises[0]?.sets[0]?.done, true)
  assert.equal(ready(h.states).units, 'lbs')
  h.controller.dispose()
})

function parseSessionForTest(): ActiveWorkout {
  const value = session('user-a'); return { sessionId: value.sessionId, sessionRevision: value.sessionRevision, startedAt: value.startedAt, templateId: value.templateId, label: value.label, exercises: value.exercises }
}

test('confirmed profile refresh supersedes a late startup units read/error without restarting the session', async () => {
  for (const rejected of [false, true]) {
    const units = deferred<Units>(); const h = harness({ readUnits: () => units.promise })
    h.controller.start('user-a'); await wait(); h.listeners[0]!.next(snapshot('user-a')); await wait()
    await h.controller.refreshUnits('user-a', 'lbs'); await wait()
    assert.equal(ready(h.states).units, 'lbs')
    if (rejected) units.reject(new Error('late startup failure')); else units.resolve('kg')
    await wait(); assert.equal(ready(h.states).units, 'lbs'); assert.equal(h.listeners.length, 1)
    h.controller.dispose()
  }
})

test('a restarted timer is journaled and saved like any other draft change', async () => {
  const h = harness()
  await loadServer(h)
  h.controller.refreshStart()
  await wait()
  const restarted = ready(h.states).session.startedAt
  assert.ok(restarted > 1_000)
  h.controller.retrySave()
  await wait()
  assert.equal(h.saves.length, 1)
  assert.equal(h.saves[0]?.session.startedAt, restarted)
  assert.equal(h.saves[0]?.session.sessionId, 'session-user-a')
})
