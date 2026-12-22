import assert from 'node:assert/strict'
import test from 'node:test'

import { workoutScrollTarget } from './workoutViewport'

test('reveals a deep set on resume and leaves a visible set in place', () => {
  const offset = workoutScrollTarget(0, 160, 680, 930, 48)
  assert.ok(offset !== null && 930 - offset >= 160 && 978 - offset <= 680)
  assert.equal(workoutScrollTarget(offset, 160, 680, 930 - offset, 48), null)
})

test('keeps the active set above the keyboard and below the sticky header when going back', () => {
  const down = workoutScrollTarget(500, 160, 330, 545, 48)
  assert.ok(down !== null && 545 + 500 - down >= 160 && 593 + 500 - down <= 330)
  const up = workoutScrollTarget(500, 160, 330, 135, 48)
  assert.ok(up !== null && 135 + 500 - up >= 160 && 183 + 500 - up <= 330)
})
