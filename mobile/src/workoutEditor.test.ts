import test from 'node:test'
import assert from 'node:assert/strict'
import { editedWeightSlip, newWorkoutDraft, normalizeWorkoutDraft, isWorkoutDraft, workoutDraftDirty } from './workoutEditor'
import { WorkoutEditorJournal } from './workoutEditorJournal'
const snapshot = { id: 'workout', label: 'Pull', startedAt: 1, finishedAt: 2, materialized: true, exercises: [
  { exerciseId: 'same', exerciseSource: 'global' as const, name: 'Row', sets: [{ weight: 42.375, reps: 8 }] },
  { exerciseId: 'same', exerciseSource: 'user' as const, name: 'My Row', sets: [{ weight: 0, reps: 12 }] },
] }
let n = 0
const newId = () => `identity-${++n}`
const draft = () => newWorkoutDraft(snapshot, 'a'.repeat(64), 'lbs', newId)
function storage() { const data = new Map<string, string>(); return { data, read: async (k: string, s: 0 | 1) => data.get(`${k}:${s}`) ?? null, write: async (k: string, s: 0 | 1, v: string) => { data.set(`${k}:${s}`, v) } } }
test('preserves exact untouched kg, source identities, repeated rows and local row IDs', () => {
  const d = draft(); d.exercises.push({ ...d.exercises[0]!, rowId: newId() })
  const request = normalizeWorkoutDraft(d)
  assert.equal(request.exercises[0]!.sets[0]!.weight, 42.375)
  assert.deepEqual(request.exercises.map(e => e.exerciseSource), ['global', 'user', 'global'])
  assert.equal(new Set(d.exercises.map(e => e.rowId)).size, 3)
})
test('a grouped exercise keeps its group through the draft, its journal check and the saved content', () => {
  const grouped = { ...snapshot, exercises: [{ ...snapshot.exercises[0]!, group: 'g1' }] }
  const d = newWorkoutDraft(grouped, 'a'.repeat(64), 'kg', newId)
  assert.equal(isWorkoutDraft(JSON.parse(JSON.stringify(d)), 'workout'), true)
  assert.deepEqual(normalizeWorkoutDraft(d), { label: 'Pull', exercises: grouped.exercises })
  assert.equal(workoutDraftDirty(d), false)
  assert.equal(isWorkoutDraft({ ...d, exercises: [{ ...d.exercises[0]!, group: 'x'.repeat(17) }] }, 'workout'), false)
})
test('asks before saving a set edited to over twice its weight before the edit', () => {
  const d = newWorkoutDraft({ ...snapshot, exercises: [{ ...snapshot.exercises[0]!, sets: [{ weight: 88.75, reps: 8 }] }, snapshot.exercises[1]!] }, 'a'.repeat(64), 'kg', newId)
  assert.equal(editedWeightSlip(d), null)
  d.exercises[0]!.sets[0]!.weight = '177.5'; assert.equal(editedWeightSlip(d), null)
  d.exercises[0]!.sets[0]!.weight = '881.75'; assert.deepEqual(editedWeightSlip(d), { title: '881.75 kg?', message: 'Before 88.75 kg' })
  d.exercises[1]!.sets[0]!.weight = '500'; d.exercises[0]!.sets[0]!.weight = '88.75'
  assert.equal(editedWeightSlip(d), null, 'a set at 0 kg before the edit has nothing to compare with')
})
test('invalid rows are rejected rather than omitted and label/row limits hold', () => {
  const d = draft(); d.exercises[0]!.sets[0]!.reps = '1.5'
  assert.throws(() => normalizeWorkoutDraft(d), /reps/i)
  d.exercises[0]!.sets = []; assert.throws(() => normalizeWorkoutDraft(d), /set/i)
  d.exercises = []; assert.throws(() => normalizeWorkoutDraft(d), /exercise/i)
})
test('journal retains frozen operations after restart, isolates accounts and fences old owners', async () => {
  const s = storage(), j = new WorkoutEditorJournal(s), d = draft()
  await j.open('alice', d.workoutId, 'owner-a'); assert.equal(await j.save('alice', 'owner-a', d, null), true)
  const frozen = { ...d, revision: 1, pending: { action: 'update' as const, workoutId: d.workoutId, operationId: newId(), baseline: d.baseline, content: normalizeWorkoutDraft(d) } }
  assert.equal(await j.save('alice', 'owner-a', frozen, d.revision), true)
  const before = new Map(s.data)
  for (const id of ['', 'a/b', 'x'.repeat(4_000_000)]) await assert.rejects(j.open('alice', id, 'invalid-link'))
  assert.deepEqual(s.data, before)
  const restored = await new WorkoutEditorJournal(s).open('alice', d.workoutId, 'owner-b')
  assert.deepEqual(restored?.pending, frozen.pending)
  assert.equal(await j.clear('alice', d.workoutId, 'owner-a', frozen), false)
  assert.equal(await j.save('alice', 'owner-a', { ...frozen, revision: 2 }, 1), false)
  assert.deepEqual(await j.list('bob'), [])
  assert.equal((await j.list('alice')).length, 1)
})
test('a legacy empty entry from a malformed edit link cannot hide another workout draft', async () => {
  const s = storage(), d = draft()
  const invalid = { ...d, workoutId: 'a/b' }
  const entries = { [d.workoutId]: { owner: 'editor', draft: d }, 'a/b': { owner: 'link', draft: null } }
  s.data.set('alice:1', JSON.stringify({ version: 1, uid: 'alice', generation: 1, entries }))
  const journal = new WorkoutEditorJournal(s)
  assert.deepEqual(await journal.list('alice'), [d])
  assert.equal(await journal.save('alice', 'link', invalid, null), false)
  assert.deepEqual(await journal.open('alice', d.workoutId, 'new-editor'), d)
  s.data.set('alice:1', JSON.stringify({ version: 1, uid: 'alice', generation: 3, entries: {
    'a/b': { owner: 'link', draft: invalid },
  } }))
  await assert.rejects(journal.list('alice'), /damaged/)
})
test('only a stored workout can open at the draft limit, including after an extra empty reservation', async () => {
  const s = storage(), d = draft()
  const drafts = Array.from({ length: 20 }, (_, i) => ({ ...d, workoutId: `workout-${i}` }))
  const entries = Object.fromEntries(drafts.map(item => [item.workoutId, { owner: 'editor', draft: item }]))
  const record = { version: 1, uid: 'alice', generation: 1, entries }
  s.data.set('alice:1', JSON.stringify(record))
  const journal = new WorkoutEditorJournal(s)
  await assert.rejects(journal.open('alice', 'constructor', 'link'))
  assert.deepEqual(await journal.open('alice', 'workout-0', 'new-editor'), drafts[0])
  const reservation = { owner: 'link', draft: null }
  const withExtra = { ...entries, constructor: reservation }
  s.data.set('alice:1', JSON.stringify({ ...record, generation: 3, entries: withExtra }))
  assert.deepEqual(await journal.list('alice'), drafts)
  s.data.set('alice:1', JSON.stringify({ ...record, generation: 3, entries: { ...withExtra, 'workout-0': reservation } }))
  await assert.rejects(journal.list('alice'), /damaged/)
  s.data.set('alice:1', JSON.stringify({ ...record, generation: 3, entries: { ...entries, [d.workoutId]: { owner: 'editor', draft: d } } }))
  await assert.rejects(journal.list('alice'), /damaged/)
})
test('twenty large workouts with pending updates survive reopening and changing editor', async () => {
  const s = storage()
  const exercise = { ...snapshot.exercises[0]!, sets: Array.from({ length: 20 }, (_, i) =>
    ({ weight: 42.375, reps: 12, completedAt: 1760000000000 + i })) }
  const d = newWorkoutDraft({ ...snapshot, exercises: Array(20).fill(exercise) }, 'a'.repeat(64), 'lbs', () => newId().padStart(32, '0'))
  d.label = 'Edited'
  const content = normalizeWorkoutDraft(d)
  const entries = Object.fromEntries(Array.from({ length: 20 }, (_, i) => {
    const workoutId = `workout-${i}`
    const pending = { action: 'update', workoutId, operationId: newId(), baseline: d.baseline, content }
    return [workoutId, { owner: 'editor', draft: { ...d, workoutId, pending } }]
  }))
  s.data.set('alice:1', JSON.stringify({ version: 1, uid: 'alice', generation: 1, entries }))
  const journal = new WorkoutEditorJournal(s)
  assert.deepEqual((await journal.open('alice', 'workout-0', 'next'))?.pending, entries['workout-0']!.draft.pending)
  const resumed = await new WorkoutEditorJournal(s).list('alice')
  assert.equal(resumed.length, 20)
  assert.deepEqual(resumed.at(-1)?.pending, entries['workout-19']!.draft.pending)
})
test('corrupt latest slot cannot roll back a pending operation and write failure leaves no intent', async () => {
  const s = storage(), j = new WorkoutEditorJournal(s), d = draft()
  await j.open('alice', d.workoutId, 'a'); await j.save('alice', 'a', d, null)
  s.data.set('alice:1', '{broken')
  await assert.rejects(j.open('alice', d.workoutId, 'b'), /damaged/)
  const failed = new WorkoutEditorJournal({ ...storage(), write: async () => { throw new Error('disk full') } })
  await assert.rejects(failed.open('alice', d.workoutId, 'a'), /disk full/)
})

test('valid JSON with corrupted original content is not accepted as a recoverable editor snapshot', () => {
  const d = draft()
  assert.equal(isWorkoutDraft(d, d.workoutId), true)
  assert.equal(isWorkoutDraft({ ...d, original: { label: {}, exercises: d.original.exercises } }, d.workoutId), false)
  assert.equal(isWorkoutDraft({ ...d, original: { ...d.original, exercises: [null] } }, d.workoutId), false)
})
