import assert from 'node:assert/strict'
import test from 'node:test'

import { addedSetScroll, EXERCISE_ROW as ROW, offsetAfterLayout, openedExerciseScroll, outOfSight } from './trainFit'

const SET = 44
const HEAD = 60
const TABLE = HEAD + 35

// A list of closed exercises, one of them open on `set` of `sets`.
function opened(open: number, { exercises = 8, sets = 4, set = 0, from = 0, viewport = 480 }) {
  const name = { y: 4 + open * ROW, height: HEAD }
  const end = name.y + TABLE + (set + 1) * SET
  const content = 4 + (exercises - 1) * ROW + TABLE + (sets + 1) * SET + 70
  const to = openedExerciseScroll(from, viewport, content, name, end)
  return { to, name, end, content, viewport, max: content - viewport }
}

test('an exercise already in sight opens without moving the list', () => {
  assert.equal(opened(2, {}).to, 0)
  assert.equal(opened(4, { from: 100 }).to, 100)
})

test('opening moves the list no further than the name and the current set need', () => {
  const low = opened(7, {})
  assert.equal(low.to, low.end + 5 - low.viewport)
  // Above the screen: down to its name, with the exercise before it.
  const high = opened(2, { from: 400 })
  assert.equal(high.to, high.name.y - ROW)
  assert.equal(opened(0, { from: 400 }).to, 0)
})

test('with the keyboard up the name and the set still fit, and a set too deep for both stays above the panel', () => {
  for (const viewport of [155, 170, 200]) for (let open = 0; open < 8; open += 1) for (const from of [0, 130, 500]) {
    const { to, name, end } = opened(open, { viewport, from })
    assert.ok(to <= name.y && end <= to + viewport, `exercise ${open} from ${from} in ${viewport}`)
  }
  const deep = opened(3, { viewport: 170, sets: 12, set: 11 })
  assert.ok(deep.end <= deep.to + deep.viewport && outOfSight(deep.to, deep.viewport, deep.name, 0.32))
})

test('opening one exercise after another never leaves the list outside its content or drifts', () => {
  let from = 0
  const rests: number[] = []
  for (const open of [7, 0, 7, 0, 4, 7, 0]) {
    const { to, max } = opened(open, { from })
    assert.ok(to >= 0 && to <= max)
    from = to
    rests.push(to)
  }
  assert.equal(rests[0], rests[2])
  assert.deepEqual([rests[1], rests[3], rests[6]], [0, 0, 0])
})

test('the header takes the name over once a third of it is cut off', () => {
  const name = { y: 200, height: 60 }
  assert.equal(outOfSight(210, 400, name, 0.32), false)
  assert.equal(outOfSight(225, 400, name, 0.32), true)
  assert.equal(outOfSight(0, 245, name, 0.32), false)
  assert.equal(outOfSight(0, 230, name, 0.32), true)
})

test('a list that gets shorter in the same frame starts from where Android has pulled it back to', () => {
  assert.equal(offsetAfterLayout(300, 600, 1000, 1400), 300)
  assert.equal(offsetAfterLayout(900, 600, 1500, 1000), 400)
  assert.equal(offsetAfterLayout(400, 644, 1000, 1600), 356)
  assert.equal(offsetAfterLayout(900, 600, 1500, 500), 0)
})

test('repeated adding keeps the button just above the panel', () => {
  // The button follows the last row; `added` is one set or one round.
  const scrolls = (rows: number, added: number, times: number) => {
    let offset = 0
    return Array.from({ length: times }, () => {
      rows += added
      const button = { y: 40 + rows * SET, height: SET }
      const next = addedSetScroll(offset, 300.4, button) ?? offset
      assert.ok(next >= offset && button.y + button.height <= next + 300.4)
      return offset = next
    })
  }
  assert.deepEqual(scrolls(2, 1, 5), [0, 0, 4, 48, 92])
  assert.deepEqual(scrolls(2, 2, 3), [0, 48, 136])
})
