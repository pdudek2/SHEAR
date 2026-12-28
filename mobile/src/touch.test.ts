import { test } from 'node:test'
import assert from 'node:assert/strict'
import { touchHandlers, whenLifted } from './touch'

test('what would remove a screen waits for the last finger on it', () => {
  const touch = (fingers: number) => ({ nativeEvent: { touches: Array(fingers).fill({}) } }) as unknown as Parameters<typeof touchHandlers.onTouchStart>[0]
  let runs = 0
  const run = () => { runs += 1 }
  whenLifted(run)
  assert.equal(runs, 1)
  touchHandlers.onTouchStart(touch(1))
  whenLifted(run)
  touchHandlers.onTouchStart(touch(2))
  touchHandlers.onTouchEnd(touch(1))
  assert.equal(runs, 1)
  touchHandlers.onTouchCancel(touch(0))
  assert.equal(runs, 2)
  touchHandlers.onTouchEnd(touch(0))
  assert.equal(runs, 2)
})
