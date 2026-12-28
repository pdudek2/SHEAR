import assert from 'node:assert/strict'
import test from 'node:test'
import { springAt } from '../../src/shared/motion'
import { extendRest, getRest, REST_OMEGA, restRun, setRest, type RestRun } from './restClock'

const rest = (totalSec: number, startedAt = 0) => ({ startedAt, totalSec })
// What the two native animations of a run add up to.
function shown(run: RestRun, now: number) {
  const left = run.startedAt + run.totalSec * 1000 - run.at
  return run.line * Math.max(0, 1 - (now - run.at) / left) + springAt(run.lag, run.speed, REST_OMEGA, (now - run.at) / 1000).x
}
const near = (actual: number, expected: number, by = 1e-9) => assert.ok(Math.abs(actual - expected) <= by, `${actual} ≠ ${expected}`)

test('the rest line shows the time left all the way to the end of the rest, wherever it starts', () => {
  for (const at of [0, 45_000]) {
    const run = restRun(rest(60), at, null)
    for (const now of [at, 50_000, 59_999, 60_000]) near(shown(run, now), (60_000 - now) / 60_000)
  }
  near(shown(restRun(rest(60), 300_000, null), 300_000), 0)
  // A clock set back never shows more than a full rest.
  near(restRun(rest(60, 10_000), 5_000, null).line, 1)
})

test('added time fills the line up from where it is, also when it is added again on the way', () => {
  let run = restRun(rest(60), 0, null)
  let now = 48_000
  for (const totalSec of [90, 120, 150]) {
    const before = shown(run, now)
    const speed = springAt(run.lag, run.speed, REST_OMEGA, (now - run.at) / 1000).v
    run = restRun(rest(totalSec), now, run)
    near(shown(run, now), before)
    near(run.speed, speed)
    let last = before
    for (const next of [15, 30, 45, 60].map((ms) => shown(run, now + ms))) {
      assert.ok(next > last && next < 1 - now / (totalSec * 1000), `${last} → ${next}`)
      last = next
    }
    now += 60
  }
  near(shown(run, now + 440), 1 - (now + 440) / 150_000, 0.001)
  near(shown(run, 150_000), 0)
})

test('a new rest fills the line up from the one before, and a finished one is empty at once', () => {
  const run = restRun(rest(120, 50_000), 50_000, restRun(rest(60), 0, null))
  near(shown(run, 50_000), 1 / 6)
  near(shown(run, 51_000), 1 - 1 / 120, 0.001)
  assert.deepEqual(restRun(rest(60), 70_000, restRun(rest(60), 0, null)), { ...rest(60), at: 70_000, line: 0, lag: 0, speed: 0 })
})

test('two quick taps on +30 s add a minute', () => {
  setRest({ sessionId: 's', startedAt: 1, totalSec: 90 })
  extendRest(30)
  extendRest(30)
  assert.deepEqual(getRest(), { sessionId: 's', startedAt: 1, totalSec: 150 })
  setRest(null)
  extendRest(30)
  assert.equal(getRest(), null)
})
