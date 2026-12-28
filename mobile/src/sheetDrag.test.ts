import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldDismissSheet } from '../../src/shared/motion'
import { letGo } from './sheetDrag'

// 480 px down in 200 ms at 440 dpi, as recorded: Android put the last move some 17 px ahead of the finger.
const down = [0, 40, 80, 120, 160, 200, 240, 280, 320, 360, 400, 440, 497].map((y, i) => ({ t: i * 16.7, y: y / 2.75 }))
const lifted = { t: 208, y: 480 / 2.75 }
const dismisses = (track: typeof down, up: typeof lifted) => {
  const { moved, speed } = letGo(track, up)
  return shouldDismissSheet(moved, speed)
}

test('a pull down closes the sheet although the finger lifts short of the last move', () => {
  assert.equal(dismisses(down, lifted), true)
  assert.ok(letGo(down, lifted).speed > 500)
})

test('a throw back up keeps the sheet, as does a short pull that stopped before the finger lifted', () => {
  assert.equal(dismisses([...down, { t: 217, y: 130 }, { t: 233, y: 105 }], { t: 241, y: 103 }), false)
  assert.equal(dismisses(down.slice(0, 6), { t: 400, y: 200 / 2.75 }), false)
})
