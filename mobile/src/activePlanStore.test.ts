import assert from 'node:assert/strict'
import test from 'node:test'

import { activePlanEpoch, localActivePlan, publishActivePlan, withdrawActivePlan } from './activePlanStore'

test('a refused save drops only its own plan, a later choice stays, and plans are read again after either', () => {
  const refused = { templateId: 'a', dayId: 'pull', setAt: 10 }
  const later = { templateId: 'b', dayId: null, setAt: 30 }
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

test('a new plan moves the epoch, so Train waits for plans that contain it', () => {
  const before = activePlanEpoch()
  publishActivePlan('user-1', { templateId: 'new', dayId: null, setAt: 50 }, true)
  assert.equal(activePlanEpoch(), before + 1)
  assert.deepEqual(localActivePlan('user-1'), { templateId: 'new', dayId: null, setAt: 50 })
  withdrawActivePlan('user-2', null)
  assert.deepEqual(localActivePlan('user-1'), { templateId: 'new', dayId: null, setAt: 50 })
})
