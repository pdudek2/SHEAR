import assert from 'node:assert/strict'
import test from 'node:test'

import { workoutScrollTarget } from '../../src/shared/workoutViewport'
import { addedSetReveal, offsetAfterLayout, rowHiddenAfterReveal } from './trainFit'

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

test('marks a newly revealed off-screen row as visible right away instead of flashing SetPanel', () => {
  const target = workoutScrollTarget(0, 500, 620, 48, 600)
  assert.equal(target, 600)
  assert.equal(rowHiddenAfterReveal(0, 500, 620, 48, null), true)
  assert.equal(rowHiddenAfterReveal(0, 500, 620, 48, target), false)
})

test('another exercise opens at the top in its first frame, also when the list gets shorter under a scrolled screen', () => {
  const VIEWPORT = 600
  // What Android does in one frame: sizes the list over the old content, then lays out the new one, each time pulling the list
  // back to its end, and only then moves it with the anchor.
  const firstFrame = (from: number, before: number, content: number, block: number, row: number, grown = 0) => {
    const viewport = VIEWPORT + grown
    const within = (offset: number, height: number) => Math.min(Math.max(0, height - viewport), Math.max(0, offset))
    const start = offsetAfterLayout(from, viewport, before, content)
    const push = (workoutScrollTarget(start, viewport, row, 48, block) ?? start) - start
    return within(within(within(from, before), content) + push, content)
  }
  assert.equal(firstFrame(0, 635, 1000, 92, 220), 92)
  assert.equal(firstFrame(300, 1000, 1400, 0, 40), 0)
  assert.equal(firstFrame(900, 1500, 1000, 300, 340), 300)
  assert.equal(firstFrame(900, 1500, 500, 0, 40), 0)
  // The panel stops naming the hidden set, so the list grows while it is scrolled to its end.
  assert.equal(firstFrame(400, 1000, 1600, 300, 340, 44), 300)
  assert.equal(firstFrame(900, 1500, 939, 260, 300, 44), 260)
  // A long exercise whose current set lies below the first screen shows that set.
  const deep = firstFrame(900, 1500, 1800, 300, 1300)
  assert.ok(1300 >= deep && 1348 <= deep + VIEWPORT)
})

test('repeated adding keeps the button just above the panel, also when the panel grows to name a hidden set', () => {
  const ROW = 44
  const NAME_LINE = 50
  // The current set is the first of `rows`; the button follows the last. `added` is one set or one round.
  const scrolls = (rows: number, added: number, times: number) => {
    let offset = 0
    let viewport = 300.4
    const row = { y: 40, height: ROW }
    return Array.from({ length: times }, () => {
      rows += added
      const button = { y: 40 + rows * ROW, height: ROW }
      let step = addedSetReveal(offset, viewport, button, row, viewport < 300)
      if (step.nameRow) {
        assert.equal(step.scrollTo, null)
        viewport -= NAME_LINE
        step = addedSetReveal(offset, viewport, button, row, true)
      }
      assert.equal(step.nameRow, false)
      const next = step.scrollTo ?? offset
      assert.ok(next >= offset && button.y + button.height <= next + viewport)
      offset = next
      return offset
    })
  }
  assert.deepEqual(scrolls(2, 1, 5), [0, 0, 4, 48, 142])
  assert.deepEqual(scrolls(2, 2, 3), [0, 48, 186])
})
