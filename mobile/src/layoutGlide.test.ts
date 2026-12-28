import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import type { AnimationObject } from 'react-native-reanimated'
import { stubModules } from './__tests__/stubModules'

stubModules(/^react-native-reanimated$/, { defineAnimation: (_to: number, create: () => unknown) => create() })
const { layoutGlide } = createRequire(import.meta.url)('./layoutGlide') as typeof import('./layoutGlide')

test('a moved row is shown at its target before its animation ends, however late a frame comes', () => {
  const steady = Array<number>(60).fill(16)
  for (const gaps of [steady, [500, ...steady], [6, 16, 400, ...steady], [16, 16, 90, 16, 700, ...steady]]) {
    const row = layoutGlide(44, 24) as unknown as AnimationObject<number>
    row.onStart(row, 0, 1000, undefined as never)
    let now = 1000
    let shown = 0
    // Reanimated drops the frame in which the animation ends.
    for (const gap of [0, ...gaps]) {
      if (row.onFrame(row, now += gap)) break
      shown = row.current as number
    }
    assert.equal(shown, 44, `gaps ${gaps.slice(0, 5)}`)
    assert.ok(now - 1000 < 1300 && row.onFrame(row, now), 'it ends')
  }
})
