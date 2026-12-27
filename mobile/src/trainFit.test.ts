import assert from 'node:assert/strict'
import test from 'node:test'

import { buildNextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import { prepareTodayStart } from '../../src/shared/todayScale'
import { entryDestination, savedCutShown, savedStart, spendChoice, trainChoiceLocked, trainCutRowHeight, trainDock, trainTarget, trainNameSize, trainRowHeight, weightsKey, workoutVisit } from './trainFit'

test('reloading the same workout is not a new visit, but leaving the screen is', () => {
  const startedAt = 100
  const ready = { status: 'ready' as const, session: { sessionId: 'one', sessionRevision: 'v1', startedAt, templateId: null, exercises: [] } }
  const now = startedAt + 12 * 3600000
  const current = workoutVisit(null, ready, null, null, now).visit
  const retry = workoutVisit(current, { status: 'loading', session: null }, null, null, now + 1)
  assert.equal(workoutVisit(retry.visit, ready, null, null, now + 1).resume, false)
  assert.equal(workoutVisit(null, ready, null, null, now + 1).resume, true)
  assert.equal(workoutVisit(current, { status: 'empty', session: null }, null, null, now + 1).visit, null)
})

test('a stale return waits for a confirmed finish or the current exercise form, never another workout', () => {
  const exercise = { clientId: 'row', exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench', sets: [] }
  const session = { sessionId: 'one', sessionRevision: 'v1', startedAt: 100, templateId: null, exercises: [exercise] }
  const ready = { status: 'ready' as const, session }
  const now = session.startedAt + 13 * 3600000
  const finish = workoutVisit(null, ready, 'one', null, now)
  assert.equal(finish.resume, false)
  assert.equal(workoutVisit(finish.visit, ready, null, null, now).resume, true)
  const replace = { sessionId: 'one', replaceId: 'row' }
  assert.equal(workoutVisit(null, ready, null, { sessionId: 'one' }, now).resume, false)
  assert.equal(workoutVisit(null, ready, null, replace, now).replacing, exercise)
  assert.equal(workoutVisit(null, ready, null, replace, now).resume, false)
  assert.equal(workoutVisit(null, ready, null, { ...replace, replaceId: 'missing' }, now).resume, true)
  const changed = workoutVisit(null, { ...ready, session: { ...session, sessionId: 'two' } }, 'one', replace, now)
  assert.equal(changed.replacing, null)
  assert.equal(changed.resume, true)
})

test('rows grow when the day is short and shrink to 48 px before the list scrolls', () => {
  assert.equal(trainRowHeight(3, 3, null), 76)
  assert.equal(trainRowHeight(5, 5, null), 70)
  assert.equal(trainRowHeight(6, 6, null), 63)
  assert.equal(trainRowHeight(8, 8, null), 49)
  assert.equal(trainRowHeight(12, 12, null), 48)
  // A 360x780 phone leaves about 280 px for five rows.
  assert.equal(trainRowHeight(5, 5, 280), 56)
  assert.equal(trainRowHeight(5, 5, 400), 70)
  assert.equal(trainRowHeight(5, 5, 100), 48)
  assert.equal(trainRowHeight(5, 5, -40), 48)
  // Cut rows count toward the size, not toward the rows that share the space.
  assert.equal(trainRowHeight(8, 6, 600), 49)
  assert.equal(trainRowHeight(6, 0, 300), trainRowHeight(6, 0, null))
  // Struck rows keep 44 px while the screen has room and give way to 38 px once the kept rows are at 48 px.
  assert.equal(trainCutRowHeight(5, 2, null), 44)
  assert.equal(trainCutRowHeight(5, 2, 338), 44)
  assert.equal(trainCutRowHeight(5, 2, 330), 40)
  assert.equal(trainCutRowHeight(5, 2, 300), 38)
  assert.deepEqual([4, 5, 6, 7, 8, 9].map(trainNameSize), [19, 19, 18, 17, 16, 16])
})

test('the weights of a plan day read again stay, and go once the day, its exercises or the saved workouts change', () => {
  const day = [{ exerciseSource: 'global', exerciseId: 'squat', sets: 3 }, { exerciseSource: 'user', exerciseId: 'own', sets: 2 }]
  const key = weightsKey('u1', 'plan', 0, day, 4)
  assert.equal(weightsKey('u1', 'plan', 0, day.map((exercise) => ({ ...exercise, sets: 5 })), 4), key)
  assert.notEqual(weightsKey('u1', 'plan', 1, day, 4), key)
  assert.notEqual(weightsKey('u1', 'plan', 0, [day[1]!, day[0]!], 4), key)
  assert.notEqual(weightsKey('u1', 'plan', 0, [{ ...day[0]!, exerciseSource: 'user' }, day[1]!], 4), key)
  assert.notEqual(weightsKey('u1', 'plan', 0, day, 5), key)
})

test('a started workout spends the time chosen, which Train drops only once it shows again', () => {
  const choice = { pick: { kind: 'left', min: 15 } as const, spent: false }
  assert.equal(spendChoice(null, true, true), null)
  assert.equal(spendChoice(choice, false, true), choice)
  // Started from Train: the held layout keeps it until Train shows again, also after the workout ended.
  const spent = spendChoice(choice, true, false)
  assert.deepEqual(spent, { ...choice, spent: true })
  assert.equal(spendChoice(spent, true, false), spent)
  assert.equal(spendChoice(spent, false, false), spent)
  assert.equal(spendChoice(spent, false, true), null)
  // Started on another device while Train is on screen.
  assert.equal(spendChoice(choice, true, true), null)
})

test('a start that failed offline keeps its notice in the dock, never Start', () => {
  assert.equal(trainDock('empty', 'ready', 'ready'), 'start')
  assert.equal(trainDock('empty', 'loading', 'ready'), null)
  assert.equal(trainDock('ready', 'ready', 'retry'), null)
  assert.equal(trainDock('loading', 'ready', 'retry'), null)
  // Offline the session is unconfirmed: a plain visit offers nothing, a failed start its notice, also while Try again runs.
  assert.equal(trainDock('cache-miss', 'ready', 'ready'), null)
  assert.equal(trainDock('cache-miss', 'ready', 'retry'), 'failed-start')
  assert.equal(trainDock('cache-miss', 'ready', 'corrupt'), 'failed-start')
  assert.equal(trainDock('cache-miss', 'ready', 'starting'), 'failed-start')
  assert.equal(trainDock('cache-miss', 'submitting', 'retry'), null)
})

test('a failed cold read leaves the entry decision open until Retry resolves it', () => {
  assert.equal(entryDestination('error', 'ready', false), null)
  assert.equal(entryDestination('cache-miss', 'ready', false), null)
  assert.equal(entryDestination('empty', 'loading', false), null)
  assert.equal(entryDestination('empty', 'ready', false), 'train')
  assert.equal(entryDestination('ready', 'ready', false), 'session')
  assert.equal(entryDestination('empty', 'submitting', false), 'session')
  assert.equal(entryDestination('empty', 'ready', true), 'session')
})

test('a saved start is the day Train shows, never a fallback to another one', () => {
  const planned = () => 'push'
  const listed = (day: string) => day !== 'gone'
  assert.equal(trainTarget(undefined, listed, planned), 'push')
  assert.equal(trainTarget({ saved: false, selection: 'pull' }, listed, planned), 'push')
  assert.equal(trainTarget({ saved: true, selection: 'pull' }, listed, planned), 'pull')
  // Started from Plans while Train's list is stale offline: no day rather than the planned one.
  assert.equal(trainTarget({ saved: true, selection: 'gone' }, listed, planned), null)
  // A saved empty workout that failed shows no day: Try again starts it empty. While it starts, the day stays.
  assert.equal(trainTarget({ saved: true, status: 'retry' }, listed, planned), null)
  assert.equal(trainTarget({ saved: true, status: 'starting' }, listed, planned), 'push')
  // Its time stays too: Try again ignores a time picked after the save. An unsaved failure takes the new time.
  assert.equal(trainChoiceLocked({ saved: true }, false), true)
  assert.equal(trainChoiceLocked({ saved: false }, false), false)
  assert.equal(trainChoiceLocked(undefined, false), false)
  assert.equal(trainChoiceLocked({ saved: false }, true), true)
  // After a restart the time chosen is gone: a start saved at 20 min shows no version rather than the usual one.
  assert.equal(savedCutShown({ saved: true, budgetMin: 20 }, null), false)
  assert.equal(savedCutShown({ saved: true, budgetMin: 20 }, 20), true)
  assert.equal(savedCutShown({ saved: true, budgetMin: null }, null), true)
  assert.equal(savedCutShown({ saved: false }, 30), true)
})

test('after a restart Train lists a saved start as Try again launches it: kept sets, its pair, the rest cut', () => {
  const row = (exerciseId: string) => ({ exerciseId, exerciseSource: 'global' })
  const day = [row('squat'), row('rdl'), row('leg-curl'), row('calf-raise'), row('squat')]
  const sets = (count: number, weight = '40') => Array.from({ length: count }, () => ({ weight }))
  const saved = [{ ...row('squat'), sets: sets(2, '100') }, { ...row('leg-curl'), group: 'g1', sets: sets(1) }, { ...row('calf-raise'), group: 'g1', sets: sets(1) }, { ...row('squat'), sets: sets(1, '90') }]
  // Its weights too, not the ones history would give now.
  assert.deepEqual(savedStart(day, saved).weights, [100, undefined, 40, 40, 90])
  assert.deepEqual(savedStart(day, saved).blocks, [
    { items: [{ index: 0, sets: 2 }], group: null },
    { items: [{ index: 1, sets: 0 }], group: null },
    { items: [{ index: 2, sets: 1 }, { index: 3, sets: 1 }], group: 'g1' },
    { items: [{ index: 4, sets: 1 }], group: null },
  ])
})

test('Finish by starts the visible workout with the remaining minutes and requests review when sets or groups change', () => {
  const exercises = ['bench-press', 'ohp', 'incline-bench', 'db-lateral-raise', 'tricep-pushdown'].map((exerciseId, index) => ({
    exerciseId, exerciseSource: 'global' as const, name: exerciseId, sets: index ? 3 : 4,
    targetReps: [6, 8, 10, 12, 12][index]!, targetWeight: 20,
  }))
  const template = { name: 'PPL', days: [{ name: 'Push', exercises }] }
  const recommend = (budgetMin: number | null) => buildNextSessionRecommendation(template, 0, null, [], 0, 'kg', { budgetMin, straight: true })
  const pick = { kind: 'clock' as const, at: 31 * 60_000 }
  const start = (minutes: number, shown = recommend(minutes + 1).launch) => prepareTodayStart({
    pick, at: pick.at - minutes * 60_000, shown, recommend, checkedIn: false, proposals: [],
  })
  const same = start(30)
  assert.equal(same.status, 'ready')
  assert.equal(same.launch?.compression?.budgetMin, 30)
  const changed = start(29)
  assert.equal(changed.status, 'review')
  assert.ok(changed.message)
  assert.equal(start(29, recommend(29).launch).status, 'ready')
  const grouped = recommend(30).launch.map((item, index) => index < 2 ? { ...item, group: 'g1' } : item)
  assert.equal(start(30, grouped).status, 'review')
  assert.equal(start(1, recommend(1).launch).status, 'review')
  assert.equal(start(0).status, 'review')
})
