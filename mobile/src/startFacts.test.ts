import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

import { LaunchJournal } from './launchJournal'
import { forgetReads, recallRead } from './scopedRead'
import { createStartFacts, markLogged, startPlan, unloggedAtStart } from './startFacts'
import { parseTemplate, type LaunchResult, type WorkoutTemplate } from './workoutLaunch'
import { WorkoutLaunchController } from './workoutLaunchController'

const squat = { exerciseId: 'squat', exerciseSource: 'global' as const }
const bench = { exerciseId: 'bench', exerciseSource: 'global' as const }
const plan = { id: 'plan-a', userId: 'owner', name: 'Plan', days: [] } as unknown as WorkoutTemplate
const result = (sessionId = 'mine', kind: LaunchResult['kind'] = 'started') => ({ kind, session: { sessionId, startedAt: 1, exercises: [] } }) as unknown as LaunchResult

// Squat was never logged, bench was, and any other exercise cannot be confirmed.
const facts = () => createStartFacts('owner', async () => plan, async (_uid, id, _source, onUnlogged) => {
  if (id === 'squat') onUnlogged()
  return id === 'bench' ? { bestSetWeight: 60, bestSetReps: 5 } : null
})
async function read(start: ReturnType<typeof facts>) {
  start.follow('starting')
  await start.readTemplate('owner', 'plan-a')
  for (const id of ['squat', 'bench', 'offline']) await start.readBest('owner', id, 'global')
}

beforeEach(forgetReads)

test('a started session opens with its confirmed plan and never-logged exercises, and nothing else does', async () => {
  const start = facts()
  await read(start)
  assert.equal(unloggedAtStart('owner', 'mine', squat), false)
  start.keep(result())

  assert.equal(startPlan('owner', 'mine'), plan)
  assert.equal(unloggedAtStart('owner', 'mine', squat), true)
  assert.equal(unloggedAtStart('owner', 'mine', bench), false)
  assert.equal(unloggedAtStart('owner', 'mine', { ...squat, exerciseId: 'offline' }), false)
  assert.equal(unloggedAtStart('owner', 'mine', { ...squat, exerciseSource: 'user' }), false)
  for (const [uid, sessionId] of [['owner', 'other'], ['stranger', 'mine']] as const) {
    assert.equal(startPlan(uid, sessionId), null)
    assert.equal(unloggedAtStart(uid, sessionId, squat), false)
  }

  markLogged('owner', 'squat', 'global')
  assert.equal(unloggedAtStart('owner', 'mine', squat), false)
})

test('a read that found results leaves no trace when no start called the exercise unlogged', () => {
  markLogged('owner', 'bench', 'global')
  assert.equal(recallRead('unlogged:owner:global:bench'), undefined)
})

test('a second press during a start neither loses its facts nor revives ones read before a change', async () => {
  const template = parseTemplate('plan-a', 'owner', { userId: 'owner', name: 'Plan', updatedAt: 1, days: [
    { name: 'Legs', exercises: [{ ...squat, name: 'Squat', sets: 2, targetReps: 5, targetWeight: 100 }] },
  ] })
  for (const changed of [false, true]) {
    const files = new Map<string, string>()
    const journal = new LaunchJournal({
      read: async (uid, slot) => files.get(`${uid}:${slot}`) ?? null, write: async (uid, slot, value) => { files.set(`${uid}:${slot}`, value) },
    })
    const start = createStartFacts('owner', async () => template, async (_uid, _id, _source, onUnlogged) => { onUnlogged(); return null })
    const sessions: string[] = []
    const press = () => controller.launch({ kind: 'template', selection: { templateId: 'plan-a', dayIndex: 0 }, snapshot: template }, () => true)
    let again: Promise<void> | undefined
    const controller: WorkoutLaunchController = new WorkoutLaunchController('owner', journal, {
      readActive: async () => { if (changed) forgetReads(); again = press(); return null },
      isClosed: async () => false,
      claim: async (_uid, session) => ({ kind: 'started', session }),
      readTemplate: start.readTemplate, readBest: start.readBest, createId: () => `id-${changed}`, now: () => 1,
    }, ({ status }) => start.follow(status), (started) => { start.keep(started); sessions.push(started.session.sessionId) })
    await controller.load()
    await press()
    await again
    assert.deepEqual(sessions, [`id-${changed}`])
    assert.equal(startPlan('owner', sessions[0]!), changed ? null : template)
    assert.equal(unloggedAtStart('owner', sessions[0]!, squat), !changed)
  }
})

test('a change of account, results or plans drops what the start read, also when it lands during the start', async () => {
  const start = facts()
  await read(start)
  start.keep(result())
  forgetReads()
  assert.equal(startPlan('owner', 'mine'), null)
  assert.equal(unloggedAtStart('owner', 'mine', squat), false)

  await read(start)
  forgetReads()
  start.keep(result())
  assert.equal(startPlan('owner', 'mine'), null)
  assert.equal(unloggedAtStart('owner', 'mine', squat), false)
})

test('a workout already running elsewhere and a retry that reads no history take nothing from an earlier start', async () => {
  const start = facts()
  await read(start)
  start.keep(result('mine', 'existing'))
  assert.equal(startPlan('owner', 'mine'), null)
  assert.equal(unloggedAtStart('owner', 'mine', squat), false)

  start.follow('retry')
  start.follow('starting')
  await start.readTemplate('owner', 'plan-a')
  start.keep(result())
  assert.equal(startPlan('owner', 'mine'), plan)
  assert.equal(unloggedAtStart('owner', 'mine', squat), false)
})
