import assert from 'node:assert/strict'
import test from 'node:test'

import { buildNextSessionRecommendation } from '../../src/shared/nextSessionRecommendation'
import { prepareTodayStart } from '../../src/shared/todayScale'
import { dashboardLiveView, entryDestination, finishTransitionView, pendingFinish, resultDuringFinish, isCompactTodayViewport, launchOpenDecision, plansViewPending, rowsToHide, savedCutShown, savedStart, shouldRetryActiveOnLaunch, spendChoice, trainChoiceLocked, trainCutRowHeight, trainDock, trainHandoverView, trainTarget, trainNameSize, trainRowHeight, trainRowLabel, weightsKey, workoutVisit } from './trainFit'

test('removing the server session before the Finish reply never blanks its preview', () => {
  const preview = { id: 'one', label: 'Push', startedAt: 1, finishedAt: 2, exercises: [] }
  const intent = { sessionId: 'one', action: 'finish' as const, sessionRevision: 'a', createdAt: 2 }
  const state = { preview, preparing: null, handingOff: null, closure: { status: 'ready' as const } }
  for (const status of ['submitting', 'closure_unconfirmed'] as const) {
    const closing = { ...state, closure: { status, intent, locked: true as const } }
    assert.equal(pendingFinish(closing.closure)?.sessionId, 'one')
    assert.equal(pendingFinish(closing.closure)?.retry, status === 'closure_unconfirmed')
    assert.equal(pendingFinish({ ...closing.closure, intent: { ...intent, action: 'discard' } }), null)
    assert.equal(resultDuringFinish(closing), preview)
    assert.equal(resultDuringFinish({ ...closing, sessionId: 'one' }), preview)
    assert.equal(resultDuringFinish({ ...closing, preview: { ...preview, id: 'other' } }), null)
    assert.equal(resultDuringFinish({ ...closing, preview: null }), null)
  }
  for (const status of ['auth_required', 'closure_failed', 'retry_storage_failed', 'resolution_storage_failed'] as const) {
    const closure = { status, intent, locked: true as const }
    assert.equal(pendingFinish(closure)?.sessionId, 'one')
    assert.equal(pendingFinish(closure)?.retry, false)
    assert.equal(resultDuringFinish({ ...state, closure, sessionId: 'one' }), preview)
    assert.equal(pendingFinish({ ...closure, intent: { ...intent, action: 'discard' } }), null)
  }
  assert.equal(pendingFinish({ status: 'intent_storage_failed', intent, locked: false }), null)
  assert.equal(pendingFinish({ status: 'active_session_changed', intent, locked: true }), null)
  const handoff = { ...state, handingOff: { action: 'finish' as const, workoutId: 'one', status: 'materialized' as const } }
  assert.equal(resultDuringFinish(handoff), preview)
  assert.equal(resultDuringFinish({ ...handoff, sessionId: 'next' }), null)
  assert.equal(pendingFinish(state.closure), null)
  assert.equal(resultDuringFinish(state), null)
  assert.equal(resultDuringFinish({ ...state, preparing: preview, sessionId: 'one' }), preview)
  assert.equal(resultDuringFinish({ ...state, preparing: preview, sessionId: 'other' }), null)
})

test('reloading the same workout is not a new visit, but leaving the screen is', () => {
  const startedAt = 100
  const ready = { status: 'ready' as const, session: { sessionId: 'one', sessionRevision: 'v1', startedAt, templateId: null, exercises: [] } }
  const now = startedAt + 12 * 3600000
  const current = workoutVisit(null, ready, null, now).visit
  const retry = workoutVisit(current, { status: 'loading', session: null }, null, now + 1)
  assert.equal(workoutVisit(retry.visit, ready, null, now + 1).resume, false)
  assert.equal(workoutVisit(null, ready, null, now + 1).resume, true)
  assert.equal(workoutVisit(current, { status: 'empty', session: null }, null, now + 1).visit, null)
})

test('a stale return waits for the current exercise form, never another workout', () => {
  const exercise = { clientId: 'row', exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench', sets: [] }
  const session = { sessionId: 'one', sessionRevision: 'v1', startedAt: 100, templateId: null, exercises: [exercise] }
  const ready = { status: 'ready' as const, session }
  const now = session.startedAt + 13 * 3600000
  assert.equal(workoutVisit(null, ready, null, now).resume, true)
  const replace = { sessionId: 'one', replaceId: 'row' }
  assert.equal(workoutVisit(null, ready, { sessionId: 'one' }, now).resume, false)
  assert.equal(workoutVisit(null, ready, replace, now).replacing, exercise)
  assert.equal(workoutVisit(null, ready, replace, now).resume, false)
  assert.equal(workoutVisit(null, ready, { ...replace, replaceId: 'missing' }, now).resume, true)
  const changed = workoutVisit(null, { ...ready, session: { ...session, sessionId: 'two' } }, replace, now)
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
  assert.equal(trainDock('cache-miss', 'ready', 'ready'), 'retry-session')
  assert.equal(trainDock('error', 'ready', 'ready'), 'retry-session')
  assert.equal(trainDock('cache-miss', 'submitting', 'ready'), null)
  assert.equal(trainDock('error', 'closure_unconfirmed', 'ready'), null)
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

test('launch skips restarting the active session listener only when it already holds the confirmed launched session and revision', () => {
  const session = { sessionId: 'new-1', sessionRevision: 'r1', startedAt: 100, templateId: null, exercises: [] }
  const confirmed = { status: 'ready' as const, session, stale: false, syncStatus: 'saved' as const }
  assert.equal(shouldRetryActiveOnLaunch(confirmed, session), false)
  assert.equal(shouldRetryActiveOnLaunch({ ...confirmed, stale: true }, session), true)
  assert.equal(shouldRetryActiveOnLaunch({ ...confirmed, syncStatus: 'local' }, session), true)
  assert.equal(shouldRetryActiveOnLaunch({ ...confirmed, syncStatus: 'conflict' }, session), true)
  assert.equal(shouldRetryActiveOnLaunch({ ...confirmed, rejectedEdits: [['weight', 'e1', 's1']] }, session), true)
  assert.equal(shouldRetryActiveOnLaunch(confirmed, { ...session, sessionRevision: 'r2' }), true)
  assert.equal(shouldRetryActiveOnLaunch(confirmed, { ...session, sessionId: 'other-2' }), true)
  assert.equal(shouldRetryActiveOnLaunch({ status: 'empty', session: null }, session), true)
  assert.equal(shouldRetryActiveOnLaunch({ status: 'loading', session: null }, session), true)
  assert.equal(shouldRetryActiveOnLaunch({ status: 'cache-miss', session: null }, session), true)
  assert.equal(shouldRetryActiveOnLaunch({ status: 'error', session: null }, session), true)
})

test('initial Today compact-mode estimate avoids a layout jump on tall screens while staying compact on 393x852 phones', () => {
  assert.equal(isCompactTodayViewport(null, 852, 40, 24), true)
  assert.equal(isCompactTodayViewport(590, 852, 40, 24), true)
  assert.equal(isCompactTodayViewport(null, 980, 40, 24), false)
  assert.equal(isCompactTodayViewport(718, 980, 40, 24), false)
})

test('hand-over holds saved state steady during Starting and reveals saved start only after failure or restart', () => {
  const empty = { status: 'empty' }
  const ready = { status: 'ready' }
  const starting = { active: empty, launch: 'starting', saved: false, blurred: false }

  const midJournal = trainHandoverView(starting, { active: empty, launch: 'starting', saved: true, blurred: false }, true)
  assert.equal(midJournal.handingOver, true)
  assert.equal(midJournal.view.saved, false)

  const claimed = trainHandoverView(midJournal.shown, { active: ready, launch: 'ready', saved: false, blurred: false }, true)
  assert.equal(claimed.handingOver, true)
  assert.equal(claimed.view.saved, false)
  assert.equal(claimed.view.active, empty)

  const failed = trainHandoverView(midJournal.shown, { active: empty, launch: 'retry', saved: true, blurred: false }, true)
  assert.equal(failed.handingOver, false)
  assert.equal(failed.view.saved, true)
  assert.equal(failed.view.launch, 'retry')

  const retrying = trainHandoverView(failed.shown, { active: empty, launch: 'starting', saved: true, blurred: false }, true)
  assert.equal(retrying.view.saved, true)
  const retryClaimed = trainHandoverView(retrying.shown, { active: ready, launch: 'ready', saved: false, blurred: false }, true)
  assert.equal(retryClaimed.handingOver, true)
  assert.equal(retryClaimed.view.saved, true)
})

test('launch handover opens on any post-retry state even when React batches past loading, cancels on navigation or account switch, and never hangs', () => {
  const beforeEmpty = { status: 'empty' as const, session: null }
  const beforeStale = { status: 'ready' as const, session: { sessionId: 's-new' } }
  const pending = { uid: 'u1', path: '/dashboard', beforeState: beforeEmpty }
  const session = (sessionId: string) => ({ status: 'ready' as const, session: { sessionId } })

  assert.equal(launchOpenDecision(null, 'u1', '/dashboard', { status: 'loading', session: null }), 'idle')
  assert.equal(launchOpenDecision(pending, 'u1', '/dashboard', { status: 'loading', session: null }), 'wait')
  assert.equal(launchOpenDecision(pending, 'u1', '/dashboard', beforeEmpty), 'wait')
  assert.equal(launchOpenDecision({ ...pending, beforeState: beforeStale }, 'u1', '/dashboard', beforeStale), 'wait')
  assert.equal(launchOpenDecision(pending, 'u1', '/dashboard', session('s-new')), 'open')
  assert.equal(launchOpenDecision(pending, 'u1', '/dashboard', session('s-other')), 'open')
  assert.equal(launchOpenDecision(pending, 'u1', '/dashboard', { status: 'empty', session: null }), 'open')
  assert.equal(launchOpenDecision(pending, 'u1', '/dashboard', { status: 'error', session: null }), 'open')
  assert.equal(launchOpenDecision(pending, 'u1', '/dashboard', { status: 'cache-miss', session: null }), 'open')
  assert.equal(launchOpenDecision(pending, 'u2', '/dashboard', session('s-new')), 'cancel')
  assert.equal(launchOpenDecision(pending, 'u1', '/history', session('s-new')), 'cancel')
})

test('Plans waits for active target before rendering a non-empty list, while empty and error states render right away', () => {
  assert.equal(plansViewPending('loading', 0, true), true)
  assert.equal(plansViewPending('ready', 3, true), true)
  assert.equal(plansViewPending('ready', 3, false), false)
  assert.equal(plansViewPending('ready', 0, true), false)
  assert.equal(plansViewPending('error', 0, true), false)
})

test('Today shows an active session immediately and keeps one steady skeleton while home or plans are loading without hiding errors', () => {
  assert.deepEqual(dashboardLiveView('loading', true, false, 'plan-1', 'loading'), { showSkeleton: false, showContent: true, holdPlanLine: true })
  assert.deepEqual(dashboardLiveView('loading', true, false, 'plan-1', 'ready'), { showSkeleton: false, showContent: true, holdPlanLine: false })
  assert.deepEqual(dashboardLiveView('loading', true, false, 'plan-1', 'error'), { showSkeleton: false, showContent: true, holdPlanLine: false })
  assert.deepEqual(dashboardLiveView('loading', true, false, null, 'loading'), { showSkeleton: false, showContent: true, holdPlanLine: false })
  assert.deepEqual(dashboardLiveView('loading', false, true, null, 'loading'), { showSkeleton: true, showContent: false, holdPlanLine: false })
  assert.deepEqual(dashboardLiveView('ready', false, true, null, 'loading'), { showSkeleton: true, showContent: false, holdPlanLine: false })
  assert.deepEqual(dashboardLiveView('ready', false, false, null, 'ready'), { showSkeleton: false, showContent: true, holdPlanLine: false })
  assert.deepEqual(dashboardLiveView('ready', false, false, null, 'error'), { showSkeleton: false, showContent: true, holdPlanLine: false })
  assert.deepEqual(dashboardLiveView('error', false, true, null, 'loading'), { showSkeleton: false, showContent: false, holdPlanLine: false })
})

test('finish transition keeps the neutral result geometry for empty+submitting+finish and confirmed handoff without masking live session, discard, or errors', () => {
  const handoff = { hasLiveSession: false, closureStatus: 'ready' as const, closureIntentAction: null, completedAction: 'finish' as const, hideSaved: true, activeStatus: 'ready' as const }
  assert.equal(finishTransitionView(handoff), 'handoff')
  assert.equal(finishTransitionView({ ...handoff, activeStatus: 'empty' }), 'handoff')
  assert.equal(finishTransitionView({ ...handoff, closureStatus: 'submitting', closureIntentAction: 'finish', completedAction: null, hideSaved: false, activeStatus: 'empty' }), 'saving')
  assert.equal(finishTransitionView({ ...handoff, hasLiveSession: true, closureStatus: 'submitting', closureIntentAction: 'finish', completedAction: null, hideSaved: false, activeStatus: 'ready' }), 'none')
  assert.equal(finishTransitionView({ ...handoff, closureStatus: 'submitting', closureIntentAction: 'discard', completedAction: null, hideSaved: false, activeStatus: 'empty' }), 'none')
  assert.equal(finishTransitionView({ ...handoff, closureStatus: 'submitting', closureIntentAction: 'finish', completedAction: null, hideSaved: false, activeStatus: 'loading' }), 'none')
  assert.equal(finishTransitionView({ ...handoff, closureStatus: 'closure_unconfirmed' }), 'none')
  assert.equal(finishTransitionView({ ...handoff, completedAction: 'discard' }), 'none')
  assert.equal(finishTransitionView({ ...handoff, completedAction: null }), 'none')
  assert.equal(finishTransitionView({ ...handoff, hasLiveSession: true }), 'none')
  assert.equal(finishTransitionView({ ...handoff, hideSaved: false }), 'none')
  assert.equal(finishTransitionView({ ...handoff, activeStatus: 'error' }), 'none')
  assert.equal(finishTransitionView({ ...handoff, activeStatus: 'cache-miss' }), 'none')
  assert.equal(finishTransitionView({ ...handoff, activeStatus: 'loading' }), 'none')
})

test('Today hides as few rows as keep the names in sight from passing each other', () => {
  // Exercises by letter in the order they stand, the cut ones after the line.
  const hidden = (from: string, to: string, unseen = '') => {
    const [was, now] = [from, to].map((list) => ({ order: list.replace('|', ''), cut: list.split('|')[1] ?? '' }))
    const rows = [...now!.order].map((key) => ({ from: was!.order.indexOf(key), turned: was!.cut.includes(key) !== now!.cut.includes(key) }))
    return rowsToHide(rows, [...now!.order].map((key) => unseen.includes(key))).flatMap((hide, at) => hide ? [now!.order[at]] : []).join('')
  }
  const [min14, min20, min30, min81] = ['S|RPCKHEB', 'SRPC|KHEB', 'SRPCKE|HB', 'SRPCKHEB']
  assert.deepEqual([hidden(min81!, min14!), hidden(min14!, min20!), hidden(min20!, min81!)], ['', '', ''])
  assert.deepEqual([hidden(min81!, min30!), hidden(min30!, min81!), hidden(min14!, min30!), hidden(min30!, min14!)], ['H', 'H', 'E', 'E'])
  // While E is unseen H passes nobody in sight, so one name is gone and not two.
  assert.equal(hidden(min30!, min81!, 'E'), 'E')

  // Bench Press, Incline, Dumbbell Shoulder Press, Machine Shoulder Press, Row; a superset brings Row up to Incline.
  assert.deepEqual([hidden('BIDR|M', 'BIRD|M'), hidden('BIRD|M', 'BIDR|M')], ['R', 'D'])
  assert.equal(hidden('BIRD|M', 'BIDR|M', 'R'), 'R')
  assert.equal(hidden('BIDMR', 'BIRD|M'), 'R')
  // Hiding the row that passes the most, E, would take B and D as well.
  assert.equal(hidden('ABDEF|C', 'AE|BCDF'), 'EC')
})

test('a row says its sets and group letter as they stand now, also back at the full day', () => {
  const squat = { name: 'Squat', sets: '4 × 6', kg: '110 kg' }
  const short = { ...squat, strong: '2', sets: ' × 6', countLabel: '2 of 4 sets, 6 reps' }
  assert.equal(trainRowLabel(short, 'A'), 'A, Squat, 2 of 4 sets, 6 reps, 110 kg')
  assert.equal(trainRowLabel(short), 'Squat, 2 of 4 sets, 6 reps, 110 kg')
  assert.equal(trainRowLabel(squat), 'Squat, 4 × 6, 110 kg')
  assert.equal(trainRowLabel({ ...squat, kg: null }, 'B'), 'B, Squat, 4 × 6')
  assert.equal(trainRowLabel({ ...squat, note: 'Set 2 of 4' }), 'Squat, Set 2 of 4, 4 × 6, 110 kg')
  assert.equal(trainRowLabel({ ...squat, state: 'done' }), 'Squat, 4 × 6, 110 kg, Done')
})
