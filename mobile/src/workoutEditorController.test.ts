import test from 'node:test'
import assert from 'node:assert/strict'
import { WorkoutEditorController } from './workoutEditorController'
import { WorkoutEditorJournal } from './workoutEditorJournal'
import { forgetWorkoutChanges, workoutReader } from './workoutRead'
import type { WorkoutMutationState } from '../../src/shared/workoutMutation'
import type { WorkoutPendingOperation } from './workoutEditor'
const baseline = 'a'.repeat(64)
const snapshot: WorkoutMutationState = { status: 'available', baseline, projection: 'ready', operation: null, workout: { id: 'w', startedAt: 1, finishedAt: 2, label: 'Before', materialized: true, exercises: [{ exerciseId: 'row', exerciseSource: 'global', name: 'Row', sets: [{ weight: 20, reps: 8 }] }] } }
const gone: WorkoutMutationState = { status: 'gone', baseline: null, projection: 'deleted', operation: null, workout: null }
function setup() {
  const data = new Map<string, string>(); let fail = false; let count = 0; let operation: WorkoutPendingOperation | null = null
  let gate = Promise.resolve()
  const journal = new WorkoutEditorJournal({
    read: async (k,s) => { await gate; return data.get(`${k}:${s}`) ?? null },
    write: async (k,s,v) => { if (fail) throw new Error('disk full'); data.set(`${k}:${s}`,v) },
  })
  const deps = { uid: 'u', workoutId: 'w', owner: 'owner', readUnits: async () => 'kg' as const, newId: () => `identity-${++count}`, journal,
    read: async () => structuredClone(operation ? { ...snapshot, operation: { action: operation.action, status: 'complete', revision: 2 } } : snapshot) as WorkoutMutationState,
    send: async (op: WorkoutPendingOperation) => { operation = op; throw new Error('lost acknowledgement') } }
  return { deps, journal, fail: (value = true) => { fail = value }, operation: () => operation,
    hold: () => { const { promise, resolve } = Promise.withResolvers<void>(); gate = promise; return resolve } }
}
test('cold entry uses profile units for a fresh edit and keeps the units of a recovered draft', async () => {
  const { deps } = setup()
  const editor = new WorkoutEditorController({ ...deps, readUnits: async () => 'lbs' })
  await editor.open()
  assert.equal(editor.state.draft?.units, 'lbs')
  assert.equal(editor.state.draft.exercises[0]!.sets[0]!.weight, '44.1')
  await editor.change(draft => ({ ...draft, label: 'Resumed' }))
  editor.dispose()
  const restored = new WorkoutEditorController({ ...deps, owner: 'new', readUnits: async () => { throw new Error('offline') } })
  await restored.open()
  assert.equal(restored.state.draft?.label, 'Resumed')
  assert.equal(restored.state.draft.units, 'lbs')
  assert.equal(restored.state.draft.exercises[0]!.sets[0]!.weight, '44.1')
})

test('no HTTP before a durable intent; no-op is not sent', async () => {
  const s = setup(), c = new WorkoutEditorController(s.deps)
  await c.open(); await c.submit('update'); assert.equal(s.operation(), null); assert.equal(c.state.phase, 'complete')
  const second = new WorkoutEditorController({ ...s.deps, owner: 'two' }); await second.open()
  await second.change(d => ({ ...d, label: 'After' })); s.fail(); await second.submit('update')
  assert.equal(s.operation(), null); assert.match(second.state.error!, /disk full/)
  assert.equal(second.state.storageFailed, true)
  second.cancelRequest()
  assert.deepEqual(second.state.draft, (await s.journal.list('u'))[0])
  assert.equal(await second.prepareExit(), 'confirm')
})
test('leaving locks the last edit through the choice and a failed clear releases it', async () => {
  const s = setup(), c = new WorkoutEditorController(s.deps)
  await c.open()
  const release = s.hold()
  const write = c.change(d => ({ ...d, label: 'Last edit' }))
  const exit = c.prepareExit()
  await c.change(d => ({ ...d, label: 'Late event' }))
  assert.equal(await c.prepareExit(), 'blocked')
  release()
  await write
  assert.equal(await exit, 'confirm')
  await c.change(d => ({ ...d, label: 'Behind dialog' }))
  await c.submit('update')
  assert.equal(c.state.draft?.label, 'Last edit')
  assert.deepEqual(c.state.draft, (await s.journal.list('u'))[0])
  assert.equal(s.operation(), null)
  c.cancelExit()
  await c.change(d => ({ ...d, label: 'Before' }))
  assert.equal(await c.prepareExit(), 'discard')
  const clear = s.hold()
  const discarded = c.discard()
  await c.change(d => ({ ...d, label: 'During clear' }))
  s.fail(); clear()
  assert.equal(await discarded, false)
  assert.equal(c.state.draft?.label, 'Before')
  s.fail(false)
  await c.change(d => ({ ...d, label: 'Retry' }))
  assert.equal((await s.journal.list('u'))[0]?.label, 'Retry')
})
test('an exit waits for every accepted edit and a failed last write blocks it until retry', async () => {
  const s = setup(), c = new WorkoutEditorController(s.deps)
  await c.open()
  const release = s.hold()
  const first = c.change(d => ({ ...d, label: 'First' }))
  const last = c.change(d => ({ ...d, label: 'Last' }))
  const exit = c.prepareExit()
  release()
  await first
  s.fail()
  await last
  assert.equal(await exit, 'blocked')
  assert.equal((await s.journal.list('u'))[0]?.label, 'First')
  await c.open()
  assert.equal(c.state.draft?.label, 'Last')
  s.fail(false)
  await c.retryStorage()
  assert.equal(await c.prepareExit(), 'confirm')
  assert.equal((await s.journal.list('u'))[0]?.label, 'Last')
})
test('ownership check bars discard and refocus cannot start a second send', async () => {
  const s = setup(), started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>()
  let sends = 0
  const c = new WorkoutEditorController({ ...s.deps, send: async () => {
    sends++
    started.resolve()
    await finish.promise
    throw new Error('offline')
  } })
  await c.open()
  await c.change(d => ({ ...d, label: 'Changed' }))
  const release = s.hold()
  const saving = c.submit('update')
  assert.equal(await c.prepareExit(), 'blocked')
  assert.equal(await c.discard(), false)
  release()
  await started.promise
  await c.open()
  assert.equal(c.state.busy, true)
  await c.submit('update')
  finish.resolve()
  await saving
  assert.equal(sends, 1)
  assert.equal(c.state.phase, 'unknown')
  assert.equal(await c.prepareExit(), 'leave')
})
test('a confirmed lost acknowledgement fences exits until the local draft clears', async () => {
  const s = setup(), c = new WorkoutEditorController(s.deps)
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>()
  const clear = s.journal.clear.bind(s.journal)
  s.journal.clear = async (...args) => { started.resolve(); await finish.promise; return clear(...args) }
  await c.open(); await c.change(d => ({ ...d, label: 'After' }))
  const save = c.submit('update')
  await started.promise
  assert.equal(await c.prepareExit(), 'blocked')
  finish.resolve()
  await save
  assert.equal(c.state.phase, 'complete'); assert.equal(c.state.error, null); assert.deepEqual(await s.journal.list('u'), [])
})
test('a failed send without a receipt stays unknown and keeps the journal', async () => {
  const s = setup(), c = new WorkoutEditorController({ ...s.deps, send: async () => { throw new Error('offline') } })
  await c.open(); await c.change(d => ({ ...d, label: 'After' })); await c.submit('update')
  assert.equal(c.state.phase, 'unknown'); assert.equal(c.state.error, 'offline'); assert.ok((await s.journal.list('u'))[0]?.pending)
})
test('lost acknowledgement survives remount and reconciliation sends no duplicate change', async () => {
  const s = setup(), read = s.deps.read
  const c = new WorkoutEditorController({ ...s.deps, read: async () => { if (s.operation()) throw new Error('offline'); return read() } })
  await c.open(); await c.change(d => ({ ...d, label: 'After' })); await c.submit('update')
  assert.equal(c.state.error, 'lost acknowledgement')
  const op = s.operation(); assert.ok(op); assert.equal(c.state.phase, 'unknown')
  c.dispose()
  forgetWorkoutChanges()
  const restored = new WorkoutEditorController({ ...s.deps, owner: 'new',
    read: async () => ({ ...await read(), workout: { ...snapshot.workout!, label: 'After' } }),
    send: async () => { throw new Error('must not resend completed operation') } })
  await restored.open(); assert.deepEqual(restored.state.draft?.pending, op)
  await restored.submit('update'); assert.equal(restored.state.phase, 'complete'); assert.deepEqual(await s.journal.list('u'), [])
  assert.equal(workoutReader('u')('w', { ...snapshot.workout, userId: 'u' }, true)?.label, 'After')
  forgetWorkoutChanges()
})
test('late acknowledgement cannot clear a newer owner or navigate a disposed editor', async () => {
  const s = setup(), started = Promise.withResolvers<void>(), gate = Promise.withResolvers<void>()
  const c = new WorkoutEditorController({ ...s.deps, send: async () => { started.resolve(); await gate.promise } })
  await c.open(); await c.change(d => ({ ...d, label: 'After' }))
  const pending = c.submit('update')
  await started.promise
  c.dispose()
  const newer = new WorkoutEditorController({ ...s.deps, owner: 'new' }); await newer.open()
  await newer.submit('update')
  assert.equal(s.operation(), null)
  gate.resolve(); await pending
  assert.equal(c.state.phase === 'complete', false); assert.equal((await s.journal.list('u')).length, 1)
  await newer.submit('update')
  assert.deepEqual(s.operation(), newer.state.draft?.pending)
  assert.equal(newer.state.phase, 'complete')
})
test('conflicts retain the draft and deletion recovery remains discoverable without workout', async () => {
  const s = setup(), c = new WorkoutEditorController(s.deps)
  await c.open(); await c.change(d => ({ ...d, label: 'After' }))
  s.deps.read = async () => ({ ...snapshot, baseline: 'b'.repeat(64) })
  await c.submit('update'); assert.equal(c.state.phase, 'conflict'); assert.equal(s.operation(), null)
  assert.equal(c.state.draft?.label, 'After')
  await c.discard(); assert.deepEqual(await s.journal.list('u'), [])
  assert.equal(c.returnToHistory, false)
})
test('a remote deletion survives failed and successful discards of an update conflict', async () => {
  const s = setup(), c = new WorkoutEditorController(s.deps)
  await c.open(); await c.change(d => ({ ...d, label: 'After' }))
  s.deps.read = async () => gone
  await c.submit('update')
  assert.equal(c.state.phase, 'conflict')
  assert.equal(c.returnToHistory, true)
  s.fail()
  assert.equal(await c.discard(), false)
  assert.equal(c.returnToHistory, true)
  s.fail(false)
  assert.equal(await c.discard(), true)
  assert.equal(c.state.phase, 'gone')
  assert.deepEqual(await s.journal.list('u'), [])
})
test('a failed delete intent is unsent and can be retried locally with the same operation ID', async () => {
  const s = setup(), c = new WorkoutEditorController(s.deps)
  await c.open()
  s.fail()
  await c.submit('delete')
  const intent = c.state.draft?.pending
  assert.equal(intent?.action, 'delete')
  assert.equal(c.state.storageFailed, true)
  assert.equal((await s.journal.list('u'))[0]?.pending, null)
  assert.equal(await c.prepareExit(), 'blocked')
  s.fail(false)
  await c.retryStorage()
  assert.deepEqual((await s.journal.list('u'))[0]?.pending, intent)
  assert.equal(s.operation(), null)
  assert.equal(await c.submit('check'), 'confirm-delete')
  assert.equal(s.operation(), null)
  await c.submit('delete')
  assert.deepEqual(s.operation(), intent)
})
test('a recovered delete only checks the receipt until explicitly confirmed', async () => {
  const s = setup(), first = new WorkoutEditorController(s.deps)
  await first.open()
  s.deps.read = async () => { throw new Error('offline') }
  await first.submit('delete')
  const intent = first.state.draft?.pending
  first.dispose()
  let server = snapshot
  const restored = new WorkoutEditorController({ ...s.deps, owner: 'new', read: async () => server })
  await restored.open()
  assert.equal(restored.returnToHistory, true)
  assert.equal(await restored.submit('update'), 'confirm-delete')
  assert.equal(s.operation(), null)
  assert.deepEqual((await s.journal.list('u'))[0]?.pending, intent)
  server = { ...gone, operation: { action: 'delete', status: 'complete', revision: 2 } }
  await restored.submit('delete')
  assert.equal(restored.state.phase, 'gone')
  assert.equal(s.operation(), null)
  assert.deepEqual(await s.journal.list('u'), [])
})
test('pending deletion stays discoverable after document loss and Retry resumes only that operation', async () => {
  const s = setup(); let pending: WorkoutPendingOperation | null = null; let complete = false; let calls = 0
  const c = new WorkoutEditorController({ ...s.deps, read: async () => pending ? { status: 'gone', workout: null, baseline: null, projection: 'deleted', operation: { action: 'delete', status: complete ? 'complete' : 'committed', revision: 2 } } : snapshot,
    send: async op => { pending = op; calls++ } })
  await c.open(); await c.submit('delete')
  assert.equal(c.state.phase, 'pending'); assert.equal(c.state.draft?.pending?.committed, true); assert.equal((await s.journal.list('u'))[0]?.pending?.action, 'delete')
  assert.equal(await c.submit('check'), 'confirm-cleanup')
  assert.equal(calls, 1)
  complete = true; await c.submit('update')
  assert.equal(c.state.phase, 'gone'); assert.equal(calls, 1); assert.deepEqual(await s.journal.list('u'), [])
})
test('a failed cleanup marker still leaves a durable deletion to check from History', async () => {
  const s = setup()
  let result = snapshot
  const c = new WorkoutEditorController({ ...s.deps, read: async () => result, send: async () => {
    result = { ...gone, operation: { action: 'delete', status: 'committed', revision: 2 } }
    s.fail()
  } })
  await c.open(); await c.submit('delete')
  assert.equal(c.state.storageFailed, true)
  assert.equal(await c.prepareExit(), 'leave')
  const operation = (await s.journal.list('u'))[0]?.pending
  assert.equal(operation?.action, 'delete')
  assert.equal(operation.operationId, c.state.draft?.pending?.operationId)
})
test('returning to an existing screen reloads the latest durable draft and claims a new owner', async () => {
  const s = setup(), first = new WorkoutEditorController(s.deps)
  await first.open(); await first.change(d => ({ ...d, label: 'First' }))
  const second = new WorkoutEditorController({ ...s.deps, owner: 'second' }); await second.open(); await second.change(d => ({ ...d, label: 'Newer' }))
  await first.open(); assert.equal(first.state.draft?.label, 'Newer')
  await first.change(d => ({ ...d, label: 'Resumed' }))
  assert.equal((await s.journal.list('u'))[0]?.label, 'Resumed')
})

test('an already queued field edit survives disposal before its storage turn', async () => {
  const s = setup(), c = new WorkoutEditorController(s.deps)
  await c.open()
  const changed = c.change(d => ({ ...d, label: 'Kept on account exit' }))
  c.dispose(); await changed
  assert.equal((await s.journal.list('u'))[0]?.label, 'Kept on account exit')
  assert.deepEqual(await s.journal.list('another-account'), [])
})
