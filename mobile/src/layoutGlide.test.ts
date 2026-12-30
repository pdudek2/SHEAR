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

test('exercises, their edges and the list stay together when another one is opened on the way', () => {
  // Heights of three exercises and the place of the list, for each one opened.
  const layouts = [[271, 48, 48, 0], [48, 227, 48, 40], [48, 48, 447, 120]].map(([a, b, c, list]) => ({ a: a!, b: b!, c: c!, y1: a!, y2: a! + b!, list: list! }))
  type Place = keyof (typeof layouts)[number]
  const keys = Object.keys(layouts[0]!) as Place[]
  const at = { ...layouts[0]! }
  let running: Partial<Record<Place, AnimationObject<number>>> = {}
  let now = 1000
  const open = (index: number) => {
    const before = running
    running = {}
    for (const key of keys) {
      const animation = layoutGlide(layouts[index]![key], 24) as unknown as AnimationObject<number>
      animation.onStart(animation, at[key], now, before[key] as never)
      running[key] = animation
    }
  }
  const frames = (count: number) => {
    for (let i = 0; i < count; i += 1) {
      now += 8
      const from = { ...at }
      for (const key of keys) if (!running[key]!.onFrame(running[key]!, now)) at[key] = running[key]!.current as number
      assert.ok(Math.abs(at.y1 - at.a) < 0.3 && Math.abs(at.y2 - at.a - at.b) < 0.3, 'no gap and no overlap')
      assert.ok(keys.every((key) => Math.abs(at[key] - from[key]) < 40), 'no jump')
    }
  }
  open(1)
  frames(9)
  open(2)
  frames(5)
  open(0)
  frames(4)
  open(2)
  frames(80)
  assert.deepEqual(at, layouts[2])
})
