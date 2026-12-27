import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renamePlanDay, resolveExercise, addPicksToDay, addToPlanChoices, applyPlanAddition, importedPlanDraft, newPlanDraft, normalizePlanDraft, refreshPlanDraftUnits } from './planEditor'
import { importPlanText } from '../../src/shared/planImport'
import { PlanEditorJournal, type PlanDraftSlots } from './planEditorJournal'
import { applyPlanAdditionOnce, finishAcknowledgedPlanSave, releaseRejectedPlanSave, requestPlanEditorExit } from './planEditorFlow'
import type { WorkoutTemplate } from './workoutLaunch'
import type { PlanDraft } from './planEditor'

const exercise = (source: 'global' | 'user') => ({ exerciseId: 'same', exerciseSource: source, name: source, sets: 4, targetReps: 8, targetWeight: 0 })

test('normalizes source identity and refuses malformed numeric input', () => {
  const draft = newPlanDraft('draft-1', 'lbs', null, () => 'row-1')
  draft.name = ' Day split '
  draft.days[0]!.exercises = [
    { ...exercise('global'), rowId: 'global', sets: '4', targetReps: '8', weight: '220.5' },
    { ...exercise('user'), rowId: 'user', sets: '3', targetReps: '0', weight: '' },
  ]
  const request = normalizePlanDraft(draft, 'operation-1')
  assert.equal(request.days[0]!.exercises.length, 2)
  assert.equal(request.days[0]!.exercises[0]!.targetWeight, 100.0171)
  assert.equal(request.days[0]!.exercises[1]!.targetWeight, 0, 'an empty weight field saves as no starting weight')
  assert.equal(request.name, 'Day split')
  assert.equal(draft.days[0]!.name, '', 'a new day starts unnamed, with "Day 1" only as a placeholder')
  assert.equal(request.days[0]!.name, 'Day 1', 'an unnamed day saves as Day N')
  const second = { ...draft.days[0]!.exercises[0]!, rowId: 'squat', name: 'Squat', targetReps: '' }
  draft.days.push({ rowId: 'legs', name: 'Legs', exercises: [second] })
  assert.throws(() => normalizePlanDraft(draft, 'operation-1'), {
    dayRowId: 'legs', rowId: 'squat', message: /Legs.*Squat[\s\S]*reps/i,
  })
  second.targetReps = '8'
  draft.days[0]!.exercises[0]!.weight = '220lbs'
  assert.throws(() => normalizePlanDraft(draft, 'operation-1'), /weight/)
  draft.days[0]!.exercises[0]!.weight = '0'
  draft.days[0]!.exercises[0]!.sets = '2.5'
  assert.throws(() => normalizePlanDraft(draft, 'operation-1'), /sets/)
  draft.days[0]!.exercises[0]!.sets = '4'
  draft.days[0]!.exercises.push({ ...draft.days[0]!.exercises[0]!, rowId: 'duplicate' })
  assert.throws(() => normalizePlanDraft(draft, 'operation-1'), /already/)
})

test('restores owner-scoped pending save and cannot clear a newer revision', async () => {
  const slots = new Map<string, string>()
  const storage: PlanDraftSlots = {
    read: async (key, slot) => slots.get(`${key}:${slot}`) ?? null,
    write: async (key, slot, value) => { slots.set(`${key}:${slot}`, value) },
  }
  const journal = new PlanEditorJournal(storage)
  const draft = newPlanDraft('draft-a', 'kg', null, () => 'row-a')
  draft.name = 'Stable plan'; draft.revision = 1
  draft.pending = { operationId: 'operation-a', name: 'Stable plan', days: [{ name: 'Day 1', exercises: [exercise('global')] }] }
  await journal.open('alice', null, 'editor-a')
  assert.equal(await journal.saveIfOwned('alice', draft, 'editor-a', null), true)
  const key = `${journal.key('alice', null)}:0`
  const original = slots.get(key)!
  for (const pending of [undefined, { ...draft.pending, operationId: undefined }, { ...draft.pending, id: 'foreign-target' }]) {
    const malformed = JSON.stringify({ ...JSON.parse(original), draft: { ...draft, pending } })
    slots.set(key, malformed)
    await assert.rejects(journal.open('alice', null, 'next-editor'), /recovery/)
    assert.equal(slots.get(key), malformed)
  }
  slots.set(key, original)
  assert.deepEqual(await new PlanEditorJournal(storage).load('alice', null), draft)
  assert.equal(await journal.load('bob', null), null)
  const newer = { ...draft, revision: 2, name: 'Newer plan' }
  assert.equal(await journal.saveIfOwned('alice', newer, 'editor-a', { draftId: draft.draftId, revision: 1 }), true)
  assert.equal(await journal.clearIfOwned('alice', null, 'editor-a', draft.draftId, 1), false)
  assert.equal((await journal.load('alice', null))?.name, 'Newer plan')
  assert.equal(await journal.clearIfOwned('alice', null, 'editor-a', draft.draftId, 2), true)
  assert.equal(await journal.load('alice', null), null)
})

test('failed clear preserves the unresolved operation', async () => {
  const slots = new Map<string, string>()
  let fail = false
  const journal = new PlanEditorJournal({
    read: async (key, slot) => slots.get(`${key}:${slot}`) ?? null,
    write: async (key, slot, value) => { if (fail) throw new Error('disk'); slots.set(`${key}:${slot}`, value) },
  })
  const draft = newPlanDraft('draft-b', 'kg', null, () => 'row-b')
  draft.pending = { operationId: 'operation-b', name: 'Plan', days: [] }
  await journal.open('alice', null, 'editor-b')
  assert.equal(await journal.saveIfOwned('alice', draft, 'editor-b', null), true)
  fail = true
  await assert.rejects(journal.clearIfOwned('alice', null, 'editor-b', draft.draftId, 0), /disk/)
  assert.equal((await journal.load('alice', null))?.pending?.operationId, 'operation-b')
})

test('an owned retry can save a newer revision after a storage write fails', async () => {
  const slots = new Map<string, string>()
  let fail = false
  const journal = new PlanEditorJournal({
    read: async (key, slot) => slots.get(`${key}:${slot}`) ?? null,
    write: async (key, slot, value) => { if (fail) throw new Error('disk'); slots.set(`${key}:${slot}`, value) },
  })
  await journal.open('alice', null, 'editor')
  const initial = newPlanDraft('draft', 'kg', null, () => 'row')
  assert.equal(await journal.saveIfOwned('alice', initial, 'editor', null), true)
  fail = true
  await assert.rejects(journal.saveIfOwned('alice', { ...initial, revision: 1, name: 'First edit' }, 'editor',
    { draftId: initial.draftId, revision: 0 }), /disk/)
  fail = false
  const retry = { ...initial, revision: 2, name: 'Latest edit' }
  assert.equal(await journal.saveIfOwned('alice', retry, 'editor', { draftId: initial.draftId, revision: 1 }), true)
  assert.deepEqual(await journal.load('alice', null), retry)
})

test('a delayed acknowledgement cannot overwrite a replacement or a reopened revision', async () => {
  for (const replacementId of [true, false]) {
    const slots = new Map<string, string>()
    const journal = new PlanEditorJournal({
      read: async (key, slot) => slots.get(`${key}:${slot}`) ?? null,
      write: async (key, slot, value) => { slots.set(`${key}:${slot}`, value) },
    })
    const initial = newPlanDraft('old-draft', 'kg', null, () => 'row')
    initial.pending = { operationId: 'operation-old', name: 'Original', days: [{ name: 'Day 1', exercises: [exercise('global')] }] }
    await journal.open('alice', null, 'old-editor')
    assert.equal(await journal.saveIfOwned('alice', initial, 'old-editor', null), true)
    let old = initial
    let resolveRead!: (plan: WorkoutTemplate | null) => void
    const read = new Promise<WorkoutTemplate | null>((resolve) => { resolveRead = resolve })
    let enteredRead!: () => void
    const readStarted = new Promise<void>((resolve) => { enteredRead = resolve })
    const persistOld = async (next: typeof initial) => {
      const previous = old
      old = { ...next, revision: previous.revision + 1 }
      if (!await journal.saveIfOwned('alice', old, 'old-editor', { draftId: previous.draftId, revision: previous.revision })) throw new Error('owner changed')
    }
    const acknowledged: WorkoutTemplate = { id: 'created-id', userId: 'alice', name: 'Original', days: initial.pending.days, updatedAt: 1 }
    const finishing = finishAcknowledgedPlanSave({ draft: () => old, acknowledged, read: () => { enteredRead(); return read },
      persist: persistOld, clear: (draft) => journal.clearIfOwned('alice', null, 'old-editor', draft.draftId, draft.revision),
      shouldNavigate: () => false, navigate: () => {} })
    await readStarted
    const reopened = await journal.open('alice', null, 'new-editor')
    assert.equal(reopened?.pending?.operationId, 'operation-old')
    const newer = { ...reopened!, draftId: replacementId ? 'new-draft' : reopened!.draftId,
      revision: reopened!.revision + 1, name: 'Newer work' }
    assert.equal(await journal.saveIfOwned('alice', newer, 'new-editor', { draftId: reopened!.draftId, revision: reopened!.revision }), true)
    resolveRead(null)
    await assert.rejects(finishing, /owner changed/)
    assert.deepEqual(await journal.load('alice', null), newer)
    assert.equal((await journal.load('alice', null))?.pending?.operationId, 'operation-old')
  }
})

test('reopening loads the server plan over an untouched draft but keeps an edited one', async () => {
  const slots = new Map<string, string>()
  const journal = new PlanEditorJournal({
    read: async (key, slot) => slots.get(`${key}:${slot}`) ?? null,
    write: async (key, slot, value) => { slots.set(`${key}:${slot}`, value) },
  })
  const template: WorkoutTemplate = { id: 'plan-a', userId: 'alice', name: 'Before', days: [{ name: 'Day 1', exercises: [exercise('global')] }], updatedAt: 1 }
  const untouched = newPlanDraft('draft-a', 'kg', template, () => 'row')
  assert.equal(renamePlanDay(untouched, 'Day 1'), untouched)
  assert.equal(renamePlanDay(untouched, ' Day 1 '), untouched)
  const renamed = renamePlanDay(untouched, ' Push ')
  assert.equal(renamed.days[0]!.name, 'Push')
  assert.equal(renamePlanDay(renamed, 'Push'), renamed)
  assert.equal(await journal.open('alice', 'plan-a', 'editor-a'), null)
  assert.equal(await journal.saveIfOwned('alice', untouched, 'editor-a', null), true)
  assert.equal(await journal.open('alice', 'plan-a', 'editor-b'), null)
  const reloaded = newPlanDraft('draft-b', 'kg', { ...template, name: 'Renamed on web' }, () => 'row')
  assert.equal(await journal.saveIfOwned('alice', reloaded, 'editor-b', null), true)
  const edited = { ...reloaded, revision: 1, name: 'Mine', dirty: true }
  assert.equal(await journal.saveIfOwned('alice', edited, 'editor-b', { draftId: 'draft-b', revision: 0 }), true)
  assert.deepEqual(await journal.open('alice', 'plan-a', 'editor-c'), edited)
})

test('a previous owner cannot persist a late receipt, rejection, or first draft', async () => {
  const slots = new Map<string, string>()
  const journal = new PlanEditorJournal({
    read: async (key, slot) => slots.get(`${key}:${slot}`) ?? null,
    write: async (key, slot, value) => { slots.set(`${key}:${slot}`, value) },
  })
  assert.equal(await journal.open('alice', null, 'old-editor'), null)
  const initial = newPlanDraft('old-draft', 'kg', null, () => 'row')
  initial.pending = { operationId: 'operation-old', name: 'Original', days: [{ name: 'Day 1', exercises: [exercise('global')] }] }
  await journal.open('alice', null, 'new-editor')
  const current = { ...initial, draftId: 'new-draft', name: 'Newer work' }
  assert.equal(await journal.saveIfOwned('alice', current, 'new-editor', null), true)
  assert.equal(await journal.saveIfOwned('alice', initial, 'old-editor', null), false)
  const persistOld = async (next: typeof initial) => {
    if (!await journal.saveIfOwned('alice', { ...next, revision: next.revision + 1 }, 'old-editor',
      { draftId: initial.draftId, revision: initial.revision })) throw new Error('owner changed')
  }
  const acknowledged: WorkoutTemplate = { id: 'created-id', userId: 'alice', name: 'Original', days: initial.pending.days, updatedAt: 1 }
  await assert.rejects(finishAcknowledgedPlanSave({ draft: () => initial, acknowledged, read: async () => acknowledged,
    persist: persistOld, clear: async () => true, shouldNavigate: () => false, navigate: () => {} }), /owner changed/)
  await assert.rejects(releaseRejectedPlanSave(400, initial, persistOld), /owner changed/)
  assert.deepEqual(await journal.load('alice', null), current)
})

test('exit waits for a durable write and warns before leaving when storage fails', async () => {
  const draft = newPlanDraft('draft-exit', 'kg', null, () => 'row-exit')
  draft.dirty = true
  let rejectWrite!: (error: Error) => void
  const writing = new Promise<void>((_, reject) => { rejectWrite = reject })
  let prompt: { title: string; copy: string; proceed: () => void } | null = null
  let exits = 0
  const exiting = requestPlanEditorExit({ flush: () => writing, draft: () => draft, storageFailed: () => false,
    isCurrent: () => true, confirm: (title, copy, proceed) => { prompt = { title, copy, proceed } }, proceed: () => { exits++ } })
  assert.equal(prompt, null)
  rejectWrite(new Error('disk full'))
  await exiting
  assert.equal(prompt!.title, 'Draft not stored')
  assert.match(prompt!.copy, /may lose/)
  assert.equal(exits, 0)
  prompt!.proceed()
  assert.equal(exits, 1)
})

test('lost create acknowledgement followed by a changed or deleted plan cannot create again', async () => {
  for (const serverState of ['changed', 'deleted'] as const) {
    let draft = newPlanDraft(`draft-${serverState}`, 'kg', null, () => 'row')
    draft.name = 'Original'; draft.dirty = true
    draft.days[0]!.exercises = [{ ...exercise('global'), rowId: 'exercise', sets: '4', targetReps: '8', weight: '0' }]
    draft.pending = normalizePlanDraft(draft, `operation-${serverState}`)
    const acknowledged: WorkoutTemplate = { id: `created-${serverState}`, userId: 'alice', name: 'Original', days: draft.pending.days, updatedAt: 1 }
    let cleared = 0
    const outcome = await finishAcknowledgedPlanSave({ draft: () => draft, acknowledged,
      read: async () => serverState === 'changed' ? { ...acknowledged, name: 'External edit' } : null,
      persist: async (next) => { draft = { ...next, revision: next.revision + 1 } },
      clear: async () => { cleared++; return true }, shouldNavigate: () => true, navigate: () => { throw new Error('should not navigate') } })
    assert.equal(outcome, serverState)
    assert.equal(draft.resolvedId, acknowledged.id)
    assert.equal(draft.pending, null)
    assert.equal(cleared, 0)
    assert.throws(() => normalizePlanDraft(draft, `new-operation-${serverState}`), /already created/)
  }
})

test('acknowledged save clears the journal but cannot navigate a blurred editor', async () => {
  let draft = newPlanDraft('draft-blurred', 'kg', null, () => 'row')
  draft.pending = { operationId: 'operation-blurred', name: 'Plan', days: [{ name: 'Day 1', exercises: [exercise('global')] }] }
  const acknowledged: WorkoutTemplate = { id: 'created-blurred', userId: 'alice', name: 'Plan', days: draft.pending.days, updatedAt: 1 }
  let navigations = 0
  const result = await finishAcknowledgedPlanSave({ draft: () => draft, acknowledged, read: async () => acknowledged,
    persist: async (next) => { draft = { ...next, revision: next.revision + 1 } }, clear: async () => true,
    shouldNavigate: () => false, navigate: () => { navigations++ } })
  assert.equal(result, 'saved')
  assert.equal(navigations, 0)
})

test('definitive 400 unlocks correction while an unknown 5xx keeps the same operation', async () => {
  let draft = newPlanDraft('draft-reject', 'kg', null, () => 'row')
  draft.name = 'Plan'; draft.dirty = true
  draft.days[0]!.exercises = [{ ...exercise('global'), rowId: 'exercise', sets: '4', targetReps: '8', weight: '0' }]
  draft.pending = normalizePlanDraft(draft, 'operation-invalid')
  const persist = async (next: typeof draft) => { draft = next }
  for (const status of [401, 405, 408, 413, 429, 500]) {
    assert.equal(await releaseRejectedPlanSave(status, draft, persist), 'unknown')
    assert.equal(draft.pending?.operationId, 'operation-invalid')
  }
  assert.equal(draft.pending?.operationId, 'operation-invalid')
  assert.equal(await releaseRejectedPlanSave(400, draft, persist), 'correctable')
  assert.equal(draft.pending, null)
  draft.days[0]!.exercises[0]!.weight = '20'
  assert.equal(normalizePlanDraft(draft, 'operation-corrected').days[0]!.exercises[0]!.targetWeight, 20)
})


test('accepts decimal comma weights in kg and lbs without relaxing integer or separator validation', () => {
  for (const units of ['kg', 'lbs'] as const) {
    const draft = newPlanDraft('comma', units, null, () => 'row')
    draft.name = 'Comma plan'
    const row = { ...exercise('global'), rowId: 'exercise', sets: '4', targetReps: '8', weight: '12.5' }
    draft.days[0]!.exercises = [row]
    const expected = normalizePlanDraft(draft, 'save').days[0]!.exercises[0]!.targetWeight
    row.weight = '12,5'
    assert.equal(normalizePlanDraft(draft, 'save').days[0]!.exercises[0]!.targetWeight, expected)
    for (const invalid of ['12,5.0', '12.5,0', '1,2,3']) {
      row.weight = invalid
      assert.throws(() => normalizePlanDraft(draft, 'save'), /weight/)
    }
    row.weight = '12,5'; row.sets = '4,0'
    assert.throws(() => normalizePlanDraft(draft, 'save'), /sets/)
  }
})

test('profile units settle original display inputs and preserve canonical kg across round trips and pending saves', () => {
  const original = newPlanDraft('units-draft', 'kg', null, () => 'id')
  original.days[0]!.exercises = [{ rowId: 'ex', exerciseId: 'squat', exerciseSource: 'global', name: 'Squat', sets: '3', targetReps: '8', weight: '72.5' }]
  const pending = normalizePlanDraft({ ...original, name: 'Plan' }, 'pending')
  const pounds = refreshPlanDraftUnits({ ...original, pending }, 'lbs')
  assert.equal(pounds.days[0]!.exercises[0]!.weight, '159.8')
  assert.deepEqual(pounds.pending, pending)
  const kg = refreshPlanDraftUnits(pounds, 'kg'); assert.equal(kg.days[0]!.exercises[0]!.weight, '72.5')
  assert.equal(kg.days[0]!.exercises[0]!.originalWeightKg, 72.5)
  pounds.days[0]!.exercises[0]!.weight = '100.'
  const edited = refreshPlanDraftUnits(pounds, 'kg'); assert.equal(edited.days[0]!.exercises[0]!.originalWeightKg, 45.3592)
  pounds.days[0]!.exercises[0]!.weight = '1..'; assert.throws(() => refreshPlanDraftUnits(pounds, 'kg'))
  assert.equal(pounds.units, 'lbs'); assert.equal(pounds.days[0]!.exercises[0]!.weight, '1..')
})

test('a pasted plan keeps its open lines across a restart and saves only once they are exercises', async () => {
  const slots = new Map<string, string>()
  const storage: PlanDraftSlots = {
    read: async (key, slot) => slots.get(`${key}:${slot}`) ?? null,
    write: async (key, slot, value) => { slots.set(`${key}:${slot}`, value) },
  }
  let id = 0
  const pastedText = 'Upper\nWyciskanie sztangi na ławce 4x8 60 kg\nBiceps 3x12 14 kg\nPrzysiad 3x5 - 100'
  const pasted = importPlanText(pastedText, [], 'lbs')!
  const draft = { ...importedPlanDraft(pasted, 'kg', () => `id-${++id}`), pastedText }
  assert.throws(() => normalizePlanDraft(draft, 'operation-1'), /every pasted line/)
  assert.equal(await new PlanEditorJournal(storage).installIfEmpty('uid', draft, 'paste'), true)

  const restored = await new PlanEditorJournal(storage).open('uid', null, 'editor-after-restart')
  assert.equal(restored?.pastedText, draft.pastedText)
  const open = restored!.days[0]!.exercises[1]!
  assert.equal(open.unmatched?.reason, 'generic')
  assert.equal(open.unmatched?.line, 'Biceps 3x12 14 kg')
  assert.deepEqual([restored!.days[0]!.exercises[2]!.check, restored!.days[0]!.exercises[2]!.weight], ['Przysiad 3x5 - 100', '45.36'])

  restored!.days[0]!.exercises[1] = { ...open, unmatched: undefined, exerciseId: 'barbell-curl', exerciseSource: 'global', name: 'Barbell Curl' }
  assert.equal('pastedText' in normalizePlanDraft(restored!, 'operation-1'), false)
  assert.deepEqual(normalizePlanDraft(restored!, 'operation-1').days[0]!.exercises, [
    { exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: 4, targetReps: 8, targetWeight: 60 },
    { exerciseId: 'barbell-curl', exerciseSource: 'global', name: 'Barbell Curl', sets: 3, targetReps: 12, targetWeight: 14 },
    { exerciseId: 'squat', exerciseSource: 'global', name: 'Squat', sets: 3, targetReps: 5, targetWeight: 45.36 },
  ])
})

test('picks add to a day in tap order, and a pick the day holds changes nothing and says why', () => {
  const day = { rowId: 'day', name: 'Pull', exercises: [{ ...exercise('global'), exerciseId: 'pull-up', rowId: 'a', sets: '4', targetReps: '8', weight: '' }] }
  let next = 0
  const added = addPicksToDay(day, [{ exerciseId: 'barbell-row', name: 'Barbell Row', source: 'global' }, { exerciseId: 'pull-up', name: 'Pull-up', source: 'global' }], () => `row-${next++}`)
  assert.deepEqual(added.day?.exercises.map((row) => [row.exerciseId, row.weight]), [['pull-up', ''], ['barbell-row', '']])
  assert.equal(added.message, 'Some exercises were already in this day.')
  assert.deepEqual(addPicksToDay(day, [{ exerciseId: 'pull-up', name: 'Pull-up', source: 'global' }], () => 'x'), { day: null, message: 'These exercises are already in this day.' })
})

const addPlan = (): WorkoutTemplate => ({ id: 'plan', userId: 'alice', name: 'Split', updatedAt: 1, days: [
  { id: 'push-id', name: 'Push', exercises: [{ ...exercise('global'), exerciseId: 'bench-press', name: 'Bench Press' }] },
  { name: 'Legs', exercises: [{ ...exercise('global'), exerciseId: 'squat', name: 'Squat' }] },
] })
const hipThrust = (dayId: string) => ({ exerciseId: 'hip-thrust', name: 'Hip Thrust', source: 'global' as const, dayId })

test('Add to plan finds the day by id, trusts d<index> only on a clean draft, and refuses a duplicate, a full day or a missing day', () => {
  let next = 0
  const newId = () => `row-${next++}`
  const clean = newPlanDraft('draft', 'kg', addPlan(), newId)
  const legs = applyPlanAddition(clean, hipThrust('d1'), newId)
  assert.equal(legs.draft?.selectedDayId, clean.days[1]!.rowId)
  assert.deepEqual(legs.draft?.days[1]!.exercises.map((row) => [row.exerciseId, row.sets, row.targetReps, row.weight]), [['squat', '4', '8', ''], ['hip-thrust', '4', '8', '']])
  assert.equal(legs.rowId, legs.draft?.days[1]!.exercises[1]!.rowId)
  assert.equal(legs.message, null)
  const dirty = { ...clean, dirty: true, days: [clean.days[1]!, clean.days[0]!] }
  assert.deepEqual(applyPlanAddition(dirty, hipThrust('d1'), newId), { draft: null, rowId: null, message: 'That day is no longer in this plan.' }, 'a dirty draft may have moved an id-less day')
  const push = applyPlanAddition(dirty, hipThrust('push-id'), newId)
  assert.equal(push.draft?.selectedDayId, clean.days[0]!.rowId, 'a day with an id is found however the draft moved it')
  assert.equal(push.draft?.days[1]!.exercises.at(-1)?.exerciseId, 'hip-thrust')
  assert.deepEqual(applyPlanAddition(clean, hipThrust('gone'), newId), { draft: null, rowId: null, message: 'That day is no longer in this plan.' })
  const duplicate = applyPlanAddition(clean, { ...hipThrust('push-id'), exerciseId: 'bench-press', name: 'Bench Press' }, newId)
  assert.deepEqual([duplicate.rowId, duplicate.message, duplicate.draft?.selectedDayId], [null, 'These exercises are already in this day.', clean.days[0]!.rowId])
  assert.deepEqual(duplicate.draft?.days, clean.days, 'a duplicate only selects the day')
  const full = { ...clean, days: [{ ...clean.days[0]!, exercises: Array.from({ length: 20 }, (_, index) => ({ ...clean.days[0]!.exercises[0]!, rowId: `f${index}`, exerciseId: `e${index}` })) }, clean.days[1]!] }
  const over = applyPlanAddition(full, hipThrust('push-id'), newId)
  assert.equal(over.rowId, null)
  assert.match(over.message ?? '', /20/)
})

test('Add to plan offers only plans the server confirmed, never a partial copy from the device', () => {
  assert.equal(addToPlanChoices({ data: [addPlan()], fromCache: true }), null)
  assert.equal(addToPlanChoices({ data: [], fromCache: true }), null)
  assert.deepEqual(addToPlanChoices({ data: [], fromCache: false }), [])
})

test('Add to plan runs once on the draft as it is when it runs: a pending or busy save refuses it, and the params clear either way', () => {
  const state = { draft: newPlanDraft('draft', 'kg', addPlan(), () => 'row') as PlanDraft | null, busy: false }
  const calls: string[] = []
  const options = { addition: hipThrust('d1'), draft: () => state.draft, busy: () => state.busy,
    apply: () => calls.push('apply'), refuse: (message: string) => calls.push(message), clearParams: () => calls.push('clear') }
  state.draft = { ...state.draft!, pending: { operationId: 'op', name: 'Split', days: [] } }
  applyPlanAdditionOnce(options)
  assert.deepEqual(calls, ['Hip Thrust was not added: the last save is still unresolved.', 'clear'])
  calls.length = 0
  state.draft = { ...state.draft, pending: null }
  state.busy = true
  applyPlanAdditionOnce(options)
  assert.deepEqual(calls, ['Hip Thrust was not added: the last save is still unresolved.', 'clear'])
  calls.length = 0
  state.busy = false
  applyPlanAdditionOnce(options)
  assert.deepEqual(calls, ['apply', 'clear'])
})

test('an addition lands on the dirty draft the new editor opened, as its next revision, keeping the earlier edit', async () => {
  const slots = new Map<string, string>()
  const journal = new PlanEditorJournal({
    read: async (key, slot) => slots.get(`${key}:${slot}`) ?? null,
    write: async (key, slot, value) => { slots.set(`${key}:${slot}`, value) },
  })
  let next = 0
  const newId = () => `row-${next++}`
  await journal.open('alice', 'plan', 'first-editor')
  const fresh = newPlanDraft('draft', 'kg', addPlan(), newId)
  assert.equal(await journal.saveIfOwned('alice', fresh, 'first-editor', null), true)
  const edited = { ...fresh, revision: 1, dirty: true, days: fresh.days.map((day, index) => index ? day : { ...day, exercises: day.exercises.map((row) => ({ ...row, targetReps: '10' })) }) }
  assert.equal(await journal.saveIfOwned('alice', edited, 'first-editor', { draftId: 'draft', revision: 0 }), true)
  const opened = await journal.open('alice', 'plan', 'second-editor')
  assert.equal(opened?.revision, 1)
  const result = applyPlanAddition(opened!, hipThrust('push-id'), newId)
  const added = { ...result.draft!, revision: opened!.revision + 1, dirty: true }
  assert.equal(await journal.saveIfOwned('alice', added, 'second-editor', { draftId: opened!.draftId, revision: opened!.revision }), true)
  const stored = await journal.load('alice', 'plan')
  assert.equal(stored?.revision, 2)
  assert.deepEqual(stored?.days[0]!.exercises.map((row) => [row.exerciseId, row.targetReps]), [['bench-press', '10'], ['hip-thrust', '8']])
  assert.equal(await journal.saveIfOwned('alice', { ...edited, revision: 3 }, 'first-editor', { draftId: 'draft', revision: 2 }), false, 'the left editor is fenced')
})

test('replacement clears previous load and check while an import keeps its own dose', () => {
  const row = { rowId: 'a', exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', weight: '85', sets: '4', targetReps: '6', originalWeightKg: 85, originalWeightDisplay: '85', check: 'Check' }
  const next = resolveExercise(row, 'raise', 'Raise', 'user')
  assert.deepEqual([next.weight, next.originalWeightKg, next.originalWeightDisplay, next.check, next.sets, next.targetReps], ['', undefined, undefined, null, '4', '6'])
  const plan = importPlanText('Upper\nMy odd movement 4x6 85 kg')!
  const imported = importedPlanDraft(plan,'kg',() => 'id').days[0]!.exercises[0]!
  assert.ok(imported.unmatched)
  assert.equal(resolveExercise(imported,'bench','Bench Press','global').weight,'85')
  const guessed = importedPlanDraft(importPlanText('Upper\nShoulder Pres 3x8 40 kg')!, 'kg', () => 'id').days[0]!.exercises[0]!
  assert.ok(!guessed.unmatched)
  assert.equal(resolveExercise(guessed, 'overhead-press', 'Overhead Press', 'global', true).weight, '40')
  assert.equal(resolveExercise({ ...row, originalWeightDisplay: undefined }, 'raise','Raise','global',true).weight,'')
})

test('a Leave prompt answered after the editor was left does not navigate again', async () => {
  const draft = { ...newPlanDraft('draft-stale', 'kg', null, () => 'row-stale'), dirty: true }
  let current = true
  let exits = 0
  let leave!: () => void
  await requestPlanEditorExit({ flush: async () => undefined, draft: () => draft, storageFailed: () => false,
    isCurrent: () => current, confirm: (_title, _message, proceed) => { leave = proceed }, proceed: () => { exits++; current = false } })
  leave(); leave()
  assert.equal(exits, 1)
})
