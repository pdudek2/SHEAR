import assert from 'node:assert/strict'
import test from 'node:test'
import { bestSet, estimatedOneRepMax, exerciseMetrics, exerciseSummaryLabel, exerciseTargetLabel, focusExerciseIndex, focusSetIndex, formatPreviousSet, panelSetIndex, setPairLabel, upNextQueue, EQUIPMENT_LABELS } from '../../src/shared/workoutDisplay'
import { getAuthErrorMessage } from '../../src/shared/authErrors'
import { lastWorkoutRead } from '../../src/shared/lastWorkoutRead'
import { monthCalendar } from '../../src/shared/monthCalendar'
import { buildProgression, progressionHintLabel } from '../../src/shared/progression'
import { shouldDismissSheet } from '../../src/shared/motion'
import { groupHistory, groupReference, historyAction, historyReference, logWeightReference, parseExerciseHistory, parsePreviousSets, startRead, readStateForKey, type ReadState, type ReadResult } from './scopedRead'

const flush = () => new Promise((resolve) => setImmediate(resolve))
test('shared rules keep Max, focus and history faithful beyond the screenshot fixture', () => {
  const done = { weight: '100', reps: '', done: true }
  const open = { weight: '20', reps: '8', done: false }
  assert.deepEqual(exerciseMetrics([done, { weight: '50', reps: '5', done: true }, open]), { completed: 1, volumeKg: 250, maxKg: 100 })
  assert.equal(focusExerciseIndex([{ sets: [done] }, { sets: [open, open] }]), 1)
  assert.equal(focusExerciseIndex([{ sets: [done] }, { sets: [done] }]), 1)
  assert.equal(focusExerciseIndex([]), -1)
  assert.equal(focusSetIndex([done, open, open]), 1)
  assert.equal(EQUIPMENT_LABELS.bodyweight, 'BW')
  assert.equal(EQUIPMENT_LABELS.kettlebell, 'KB')
  assert.equal(formatPreviousSet({ weight: 65, reps: 8 }, 'lbs'), '143.3 × 8')
  assert.equal(formatPreviousSet(undefined, 'kg'), '—')
  assert.equal(getAuthErrorMessage({ code: 'auth/too-many-requests' }, 'login'), 'Too many attempts. Wait a moment and try again.')
})

test('the session shows one exercise: the queue, the target and the panel set agree on both platforms', () => {
  const done = { weight: '50', reps: '8', done: true }
  const open = { weight: '51.25', reps: '8', done: false }
  const exercises = [{ sets: [done] }, { sets: [open] }, { sets: [done, done] }, { sets: [open, open, open] }, { sets: [] }]
  assert.deepEqual(upNextQueue(exercises, 2), [3, 1])
  assert.deepEqual(upNextQueue(exercises, 3), [1])
  assert.deepEqual(upNextQueue(exercises, -1), [1, 3])
  assert.deepEqual(upNextQueue([], 0), [])
  assert.equal(exerciseTargetLabel([done, open, open], 'kg'), '3 × 8 · 51.25 kg')
  assert.equal(exerciseTargetLabel([{ weight: '', reps: '', done: false }], 'kg'), '1 set')
  assert.equal(exerciseTargetLabel([{ weight: '0', reps: '12', done: false }, open], 'kg'), '2 × 12')
  assert.equal(exerciseSummaryLabel([{ weight: 80, reps: 8 }, { weight: 90, reps: 5 }, { weight: 90, reps: 6 }], 'kg'), '3 sets · 90 kg × 6')
  assert.equal(exerciseSummaryLabel([{ weight: 0, reps: 12 }], 'kg'), '1 set · 12 reps')
  assert.equal(exerciseSummaryLabel([], 'kg'), '0 sets')
  const machine = [{ weight: 40, reps: 6 }, { weight: 20, reps: 7 }]
  assert.deepEqual(bestSet(machine, 'assisted-pull-up', 'global'), machine[1])
  assert.deepEqual(bestSet(machine, 'assisted-pull-up', 'user'), machine[0])
  assert.equal(estimatedOneRepMax(90, 5), 105)
  assert.equal(setPairLabel({ weight: '51.25', reps: '8' }, 'kg'), '51.25 × 8')
  assert.equal(setPairLabel({ weight: '', reps: '' }, 'kg'), '—')
  const sets = [{ clientId: 'a', done: true }, { clientId: 'b', done: false }, { clientId: 'c', done: false }]
  assert.equal(panelSetIndex(sets, null), 1)
  assert.equal(panelSetIndex(sets, 'a'), 0)
  assert.equal(panelSetIndex(sets, 'c'), 2)
  assert.equal(panelSetIndex(sets, 'gone'), 1)
  assert.equal(panelSetIndex([{ done: true }], '0'), 0)
  assert.equal(panelSetIndex([{ clientId: 'a', done: true }], null), -1)
})

test('the Coach read states only what the last workout recorded', () => {
  const read = lastWorkoutRead({ label: 'Push', startedAt: new Date(2026, 10, 2, 12).getTime(), exercises: [
    { name: 'Bench Press', sets: [{ weight: 90, reps: 6 }, { weight: 90, reps: 5 }] },
    { name: 'Row', sets: [{ weight: 60, reps: 10 }] },
  ] }, 'kg')
  assert.equal(read.eyebrow, 'Last workout · Push, Mon 2')
  assert.equal(read.title, 'Bench Press: 90 kg × 6')
  assert.match(read.body, /^3 sets across 2 exercises, /)
  assert.equal(lastWorkoutRead({ startedAt: 0, exercises: [] }, 'kg').title, 'Workout')
  const assisted = lastWorkoutRead({ startedAt: 0, exercises: [
    { name: 'Bench Press', sets: [{ weight: 65, reps: 8 }] },
    { exerciseId: 'assisted-pull-up', exerciseSource: 'global', name: 'Assisted Pull-up', sets: [{ weight: 80, reps: 8 }] },
  ] }, 'kg')
  assert.equal(assisted.body, '2 sets across 2 exercises, 520 kg in total.')
  assert.equal(assisted.title, 'Bench Press: 65 kg × 8')
  const helpOnly = { exerciseId: 'assisted-pull-up', name: 'Machine', sets: [{ weight: 40, reps: 8 }, { weight: 0, reps: 2 }] }
  assert.equal(lastWorkoutRead({ startedAt: 0, exercises: [helpOnly] }, 'kg').title, 'Machine: 0 kg assist × 2')
})

test('the month calendar pairs each day with its newest workout and starts weeks on Monday', () => {
  const now = new Date(2026, 10, 18, 12)
  const calendar = monthCalendar(0, [
    { id: 'old', startedAt: new Date(2026, 10, 2, 8).getTime() },
    { id: 'new', startedAt: new Date(2026, 10, 2, 18).getTime() },
    { id: 'october', startedAt: new Date(2026, 9, 30, 8).getTime() },
  ], now)
  assert.equal(calendar.label, 'November 2026')
  assert.equal(calendar.leadingBlanks, 6)
  assert.equal(calendar.days.length, 30)
  assert.equal(calendar.days[1]?.workoutId, 'new')
  assert.equal(calendar.days[17]?.today, true)
  const previous = monthCalendar(-1, [{ id: 'october', startedAt: new Date(2026, 9, 30, 8).getTime() }], now)
  assert.equal(previous.label, 'October 2026')
  assert.equal(previous.days[29]?.workoutId, 'october')
  assert.equal(previous.days.some(({ today }) => today), false)
})

test('history validates owner/source and row order instead of manufacturing missing values', () => {
  const data = { userId: 'a', exerciseId: 'same-id', exerciseSource: 'user', sets: [{ weight: 65, reps: 8 }, { weight: 60, reps: 10 }] }
  assert.equal(formatPreviousSet(parsePreviousSets(data, 'a', 'same-id', 'user')[1], 'kg'), '60 × 10')
  assert.throws(() => parsePreviousSets(data, 'b', 'same-id', 'user'))
  assert.throws(() => parsePreviousSets(data, 'a', 'same-id', 'global'))
  assert.throws(() => parsePreviousSets({ ...data, sets: [{ weight: 'bad', reps: 8 }] }, 'a', 'same-id', 'user'))
})

test('the last session fills Last, and the history gives the same progression as web', () => {
  const now = 1_000_000_000_000
  const session = (weight: number, reps: number, daysAgo: number) => ({ userId: 'a', exerciseId: 'bench', exerciseSource: 'global', startedAt: now - daysAgo * 86_400_000 - 36_000_000, finishedAt: now - daysAgo * 86_400_000, sets: [{ weight, reps }, { weight, reps }, { weight, reps }] })
  const history = parseExerciseHistory([session(85, 10, 2), session(82.5, 8, 9)], 'a', 'bench', 'global')
  assert.deepEqual(history.sets, [{ weight: 85, reps: 10 }, { weight: 85, reps: 10 }, { weight: 85, reps: 10 }])
  // Last names the day the workout started, like web and History, even when it closed the next morning.
  assert.equal(history.sessions[0]!.startedAt, now - 2 * 86_400_000 - 36_000_000)
  const progression = buildProgression({ sessions: history.sessions, target: { reps: 8, sets: 3 }, equipment: 'barbell', units: 'kg', now })
  assert.equal(progression?.weight, 87.5)
  assert.equal(progressionHintLabel(progression!, 'kg'), 'Suggested +2.5 kg')
  const target = { exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench', targetWeight: 80, targetReps: 8, sets: 4 }
  const cached = historyReference({ status: 'ready', data: history, fromCache: true }, target, 'kg')
  assert.equal(cached.value(0), '85 × 10')
  assert.equal(cached.value(3), '?')
  assert.throws(() => parseExerciseHistory([{ ...session(85, 10, 2), sets: [{ weight: 'bad', reps: 8 }] }], 'a', 'bench', 'global'))
})

test('a failed or cache-only empty history leaves the plan target readable', async () => {
  const target = { exerciseId: 'rdl', exerciseSource: 'user' as const, name: 'RDL', targetWeight: 80, targetReps: 8, sets: 2 }
  const empty = parseExerciseHistory([], 'a', 'rdl', 'user')
  assert.deepEqual(empty, { sets: [], sessions: [] })
  const known = parseExerciseHistory([{ userId: 'a', exerciseId: 'rdl', exerciseSource: 'global', sets: [{ weight: 65, reps: 6 }] }], 'a', 'rdl', 'global')
  const { data } = await groupHistory([
    Promise.resolve({ data: known, fromCache: false }),
    Promise.resolve({ data: empty, fromCache: true }),
    Promise.reject(new Error('offline')),
  ])
  const members = ['a', 'b', 'c'].map(clientId => ({ clientId }))
  assert.equal(logWeightReference(members, data, 'a'), 65)
  assert.equal(logWeightReference(members, data, 'b'), 0)
  assert.equal(logWeightReference(members, data, 'c'), undefined)
  assert.equal(logWeightReference(members, data, 'removed'), undefined)
  assert.equal(logWeightReference(members, [{ status: 'loading' }, data[0]!], 'b'), 65)
  assert.equal(historyReference(data[0]!, undefined, 'kg').value(0), '65 × 6')
  assert.equal(historyReference(data[0]!, undefined, 'kg').value(1), '—')
  assert.equal(historyAction([data[0]!, { status: 'ready', data: empty, fromCache: false }]), null)
  assert.equal(historyAction([{ status: 'loading' }]), null)
  const cached = { status: 'ready' as const, data: known, fromCache: true }
  assert.equal(historyAction([cached]), 'refresh')
  for (const state of data.slice(1)) {
    assert.equal(historyAction([state]), 'retry')
    assert.equal(historyAction([cached, state]), 'retry')
    const reference = historyReference(state, target, 'kg')
    assert.equal(reference.label, 'Target')
    assert.equal(reference.value(1), '80 × 8')
    assert.equal(reference.value(2), '—')
    assert.equal(historyReference(state, { ...target, targetWeight: 0 }, 'lbs').value(0), '8 reps')
    assert.equal(historyReference(state, { ...target, targetWeight: 0, targetReps: 0 }, 'kg').value(0), '?')
    assert.equal(historyReference(state, undefined, 'kg').value(0), '?')
  }
  assert.equal(historyReference({ status: 'loading' }, target, 'kg').value(0), '…')
  assert.equal(historyReference({ status: 'ready', data: empty, fromCache: false }, undefined, 'kg').value(0), '—')
})

test('the reference column names Last or Target only once that is settled', () => {
  const target = { exerciseId: 'rdl', exerciseSource: 'user' as const, name: 'RDL', targetWeight: 80, targetReps: 8, sets: 2 }
  const logged = parseExerciseHistory([{ userId: 'a', exerciseId: 'rdl', exerciseSource: 'user', sets: [{ weight: 65, reps: 6 }] }], 'a', 'rdl', 'user')
  const read = (data: typeof logged, fromCache = false) => ({ status: 'ready' as const, data, fromCache })
  const none = parseExerciseHistory([], 'a', 'rdl', 'user')
  const shown = ({ label, value }: ReturnType<typeof historyReference>) => [label, value(0)]
  const waiting = ['', '…']

  assert.deepEqual(shown(historyReference({ status: 'loading' }, target, 'kg')), waiting)
  assert.deepEqual(shown(historyReference({ status: 'loading' }, target, 'kg', { unlogged: true })), ['Target', '80 × 8'])
  // The start's word yields to the session's own read.
  assert.deepEqual(shown(historyReference(read(logged), target, 'kg', { unlogged: true })), ['Last', '65 × 6'])
  assert.deepEqual(shown(historyReference(read(none, true), { ...target, targetWeight: 0, targetReps: 0 }, 'kg', { unlogged: true })), ['Last', '?'])

  // No session to show and a plan still on its way: the column may yet become Target.
  for (const state of [read(none), read(none, true), { status: 'error' as const }]) {
    assert.deepEqual(shown(historyReference(state, undefined, 'kg', { planPending: true })), waiting)
    assert.deepEqual(shown(historyReference(state, target, 'kg')), ['Target', '80 × 8'])
  }
  assert.deepEqual(shown(historyReference({ status: 'loading' }, undefined, 'kg', { unlogged: true, planPending: true })), waiting)
  assert.deepEqual(shown(historyReference(read(logged), undefined, 'kg', { planPending: true })), ['Last', '65 × 6'])

  // A superset shares one header, so it settles as a whole.
  const known = historyReference({ status: 'loading' }, target, 'kg', { unlogged: true })
  const unknown = historyReference({ status: 'loading' }, target, 'kg')
  const last = historyReference(read(logged), target, 'kg')
  const group = (...references: ReturnType<typeof historyReference>[]) => {
    const settled = groupReference(references)
    return [settled.column, ...settled.references.map((reference) => reference.value(0))]
  }
  assert.deepEqual(group(known, unknown), ['', '…', '…'])
  assert.deepEqual(group(known, known), ['Target', '80 × 8', '80 × 8'])
  assert.deepEqual(group(known, last), ['Last / Target', '80 × 8', '65 × 6'])
  // Plans can take long to answer after being offline; the last session already read does not wait for them.
  assert.deepEqual(group(historyReference(read(none), undefined, 'kg', { planPending: true }), last), ['Last', '…', '65 × 6'])
})

test('a sheet closes on a long or fast pull and springs back otherwise', () => {
  assert.equal(shouldDismissSheet(97, 0), true)
  assert.equal(shouldDismissSheet(40, 501), true)
  assert.equal(shouldDismissSheet(96, 500), false)
  assert.equal(shouldDismissSheet(-200, -900), false)
  // Pulled far down, then thrown back up: the last move decides.
  assert.equal(shouldDismissSheet(160, -600), false)
})

test('auxiliary reads mask old identities and reject late completion after disposal', async () => {
  let finish!: (result: ReadResult<string[]>) => void
  const seen: ReadState<string[]>[] = []
  const cancel = startRead(() => new Promise<ReadResult<string[]>>((resolve) => { finish = resolve }), (state) => seen.push(state))
  await flush()
  cancel()
  finish({ data: ['private A'], fromCache: false })
  await flush()
  assert.deepEqual(seen, [{ status: 'loading' }])
  assert.deepEqual(readStateForKey('b:global:id', { key: 'a:user:id', state: { status: 'ready', data: ['private A'], fromCache: false } }), { status: 'loading' })
  startRead<string[]>(async () => { throw new Error('permission-denied') }, (state) => seen.push(state))
  await flush()
  assert.equal(seen.at(-1)?.status, 'error')
  startRead(async () => ({ data: [], fromCache: false }), (state) => seen.push(state))
  await flush()
  assert.deepEqual(seen.at(-1), { status: 'ready', data: [], fromCache: false })
})
