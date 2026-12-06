import assert from 'node:assert/strict'
import test from 'node:test'

import type { ActivePlan } from '../../src/shared/activePlan'
import { activateCreatedPlan, activePlanEpoch, localActivePlan, publishActivePlan, resetActivePlan, withdrawActivePlan } from './activePlanStore'

test('a refused save drops only its own plan, a later choice stays, and plans are read again after either', () => {
  const refused = { templateId: 'a', dayId: 'pull', setAt: 10 }
  const later = { templateId: 'b', dayId: null, setAt: 30 }
  resetActivePlan('user-1')
  publishActivePlan('user-1', refused)
  const before = activePlanEpoch()
  publishActivePlan('user-1', later)
  assert.equal(activePlanEpoch(), before)
  withdrawActivePlan('user-1', refused)
  assert.equal(localActivePlan('user-1'), later)
  assert.equal(activePlanEpoch(), before + 1)
  withdrawActivePlan('user-1', later)
  assert.equal(localActivePlan('user-1'), null)
  assert.equal(localActivePlan('user-2'), null)
})

test('a new plan moves the epoch; another account can neither withdraw it nor move the epoch', () => {
  resetActivePlan('user-1')
  const before = activePlanEpoch()
  publishActivePlan('user-1', { templateId: 'new', dayId: null, setAt: 50 }, true)
  assert.equal(activePlanEpoch(), before + 1)
  withdrawActivePlan('user-2', { templateId: 'new', dayId: null, setAt: 50 })
  withdrawActivePlan('user-2', null)
  publishActivePlan('user-2', { templateId: 'late', dayId: null, setAt: 70 }, true)
  assert.deepEqual(localActivePlan('user-1'), { templateId: 'new', dayId: null, setAt: 50 })
  assert.equal(activePlanEpoch(), before + 1)
})

test('a change of account drops an unsaved choice, also when the same account signs in again', () => {
  resetActivePlan('user-1')
  publishActivePlan('user-1', { templateId: 'a', dayId: 'pull', setAt: 10 })
  resetActivePlan('')
  publishActivePlan('user-1', { templateId: 'late', dayId: null, setAt: 20 })
  resetActivePlan('user-1')
  assert.equal(localActivePlan('user-1'), null)
})

const refusal = () => Object.assign(new Error('denied'), { code: 'firestore/permission-denied' })

function activation(stored: ActivePlan | null, saves: Array<'refuse' | 'accept'>) {
  const saved: ActivePlan[] = []
  let read!: () => void
  const readStarted = new Promise<void>((resolve) => { read = resolve })
  let release!: () => void
  const readDone = new Promise<void>((resolve) => { release = resolve })
  const done = activateCreatedPlan('user-1', 'new', {
    save: async (plan) => { saved.push(plan); if (saves.shift() === 'refuse') throw refusal() },
    readStored: async () => { read(); await readDone; return stored },
    now: () => 100,
  })
  return { saved, readStarted, release, done }
}

test('a refused new plan is saved once more past the stored stamp and stays shown', async () => {
  resetActivePlan('user-1')
  const run = activation({ templateId: 'old', dayId: null, setAt: 500 }, ['refuse', 'accept'])
  await run.readStarted
  run.release()
  await run.done
  assert.deepEqual(run.saved.map((plan) => plan.setAt), [100, 501])
  assert.deepEqual(localActivePlan('user-1'), { templateId: 'new', dayId: null, setAt: 501 })
})

test('a choice made while the refusal is checked is not overwritten by the retry', async () => {
  resetActivePlan('user-1')
  const chosen = { templateId: 'old', dayId: 'legs', setAt: 600 }
  const run = activation(chosen, ['refuse', 'accept'])
  await run.readStarted
  publishActivePlan('user-1', chosen)
  run.release()
  await run.done
  assert.equal(run.saved.length, 1)
  assert.equal(localActivePlan('user-1'), chosen)
})

test('a new plan refused twice leaves Train, so it shows what is stored', async () => {
  resetActivePlan('user-1')
  const run = activation({ templateId: 'old', dayId: null, setAt: 500 }, ['refuse', 'refuse'])
  await run.readStarted
  const epoch = activePlanEpoch()
  run.release()
  await assert.rejects(run.done)
  assert.equal(run.saved.length, 2)
  assert.equal(localActivePlan('user-1'), null)
  assert.equal(activePlanEpoch(), epoch + 1)
})
