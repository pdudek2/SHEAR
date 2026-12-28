import { test } from 'node:test'
import assert from 'node:assert/strict'
import { settleSpeed, springAt, TODAY_MOTION } from '../../src/shared/motion'
import { catchUp } from './scaleMark'

// The mark's place every millisecond, for finger events [time, place]; the last one is the finger up.
function trace(rest: number, events: [number, number][]) {
  let hand = events[0]![1], gap = 0
  let from = 0, speed = 0, since = 0
  const places: number[] = []
  const up = events.at(-1)![0]
  events = events.slice(1)
  for (let t = 0; t <= up; t++) {
    const now = springAt(from, speed, TODAY_MOTION.catch, (t - since) / 1000)
    gap = now.x
    for (const [, at] of events.filter(([time]) => time === t)) {
      const start = catchUp(hand, gap, at, at === events[0]![1])
      hand = at
      if (start === null) continue
      gap = from = start
      speed = settleSpeed(from, now.v, TODAY_MOTION.catch)
      since = t
    }
    places.push(hand + gap)
  }
  const at = hand + gap - rest
  const v = settleSpeed(at, 10_000, TODAY_MOTION.mark)
  for (let t = 0; t <= 600; t++) places.push(rest + springAt(at, v, TODAY_MOTION.mark, t / 1000).x)
  return places
}

test('a flick whose last move was predicted past the finger never takes the mark past the chosen time', () => {
  // The recorded 14 → 30 as a busy JS thread got it: a predicted move to 293 dp, the finger lifted at 253.
  const places = trace(253, [[0, 63], [110, 158], [240, 293], [257, 253]])
  assert.ok(Math.max(...places) <= 253.01, `went to ${Math.max(...places)}`)
  assert.ok(Math.abs(places.at(-1)! - 253) < 0.5)
})
test('the finger up behind a predicted move never takes the mark back past where it began', () => {
  // The recorded 30 → 14: a move predicted half a step past 60 dp, and the finger lifted there before the next frame.
  const flick: [number, number][] = [[0, 241.5], [33, 151], [64, 15], [65, 60]]
  const back = trace(60, flick)
  const there = trace(-60, flick.map(([time, place]) => [time, -place]))
  for (const [places, way] of [[back, -1], [there, 1]] as const) {
    const wrong = places.findIndex((place, t) => t > 0 && (place - places[t - 1]!) * way < -0.01)
    assert.equal(wrong, -1, `at ${wrong} ms it went from ${places[wrong - 1]} to ${places[wrong]}`)
    assert.ok(Math.abs(places.at(-1)! - 60 * -way) < 0.5)
  }
})
test('the mark goes along with an ordinary drag, and a grab does not make it jump', () => {
  assert.equal(catchUp(100, 0, 112, false), null)
  assert.equal(catchUp(100, 0, 88, false), null)
  assert.equal(catchUp(100, -30, 110, false), null)
  // Turned back towards the mark at 70, then past it.
  assert.equal(catchUp(100, -30, 90, false), -20)
  assert.equal(catchUp(100, -30, 60, false), 0)
  assert.equal(catchUp(100, 0, 112, true), -12)
  assert.equal(catchUp(100, -30, 200, false), -130)
})
