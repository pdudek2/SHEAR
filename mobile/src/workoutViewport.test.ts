import assert from 'node:assert/strict'
import test from 'node:test'

import { workoutScrollTarget } from '../../src/shared/workoutViewport'

test('aligns a newly opened block even when the set was already visible', () => {
  assert.equal(workoutScrollTarget(250, 520, 660, 48, 620), 620)
  assert.equal(workoutScrollTarget(620, 520, 400, 48, 360), 360)
  assert.equal(workoutScrollTarget(620, 520, 660, 48, 620), null)
})

test('keeps the scroll position for visible sets within the same superset', () => {
  assert.equal(workoutScrollTarget(250, 520, 660, 48), null)
  assert.equal(workoutScrollTarget(250, 520, 712, 48), null)
})

test('reveals a deep set on resume when the whole block cannot fit', () => {
  const offset = workoutScrollTarget(0, 520, 930, 48, 300)
  assert.ok(offset !== null && 930 >= offset && 978 <= offset + 520)
  assert.equal(workoutScrollTarget(offset, 520, 930, 48), null)
})

test('keeps the active set above the keyboard and below the title when going back', () => {
  const down = workoutScrollTarget(500, 170, 885, 48)
  assert.ok(down !== null && 885 >= down && 933 <= down + 170)
  const up = workoutScrollTarget(500, 170, 475, 48)
  assert.ok(up !== null && 475 >= up && 523 <= up + 170)
})
