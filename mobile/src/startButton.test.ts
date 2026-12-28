import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import type { ReactNode } from 'react'
import { stubModules } from './__tests__/stubModules'
import type { Finger } from './ScaleTouch'

// The real button under the real React. A fade stays where it began until `settle`, and Pressable speaks only when a
// test lets it, so a busy JS thread is a touch it has not told about yet.
const load = createRequire(import.meta.url)
const page = globalThis as unknown as Record<string, unknown>
const { window } = new (createRequire(new URL('../../package.json', import.meta.url))('jsdom').JSDOM)('<main></main>')
page.window = window
page.document = window.document
const React = load('react') as typeof import('react')
type Fade = { fade: number }
let fades: (() => void)[] = []
class Shared {
  private now: unknown
  private run = 0
  constructor(value: unknown) { this.now = value }
  get value() { return this.now }
  set value(next) {
    const run = ++this.run
    if (typeof (next as Fade | null)?.fade !== 'number') { this.now = next; return }
    fades.push(() => { if (run === this.run) this.now = (next as Fade).fade })
  }
}
const ui = {} as { finger: (event: Finger) => void; press: Record<'onPress' | 'onPressIn' | 'onPressOut', () => void>; shade: () => number; still: boolean }
stubModules(/^(react-native|react-native-reanimated|expo)$|\/useReduceMotion$/, {
  __esModule: true, default: { View: () => null, createAnimatedComponent: (component: unknown) => component },
  Pressable: ({ children, ...props }: typeof ui.press & { children: ReactNode }) => { ui.press = props; return children },
  requireNativeView: () => ({ onFinger, children }: { onFinger: typeof ui.finger; children: ReactNode }) => { ui.finger = onFinger; return children },
  ReduceMotion: {}, useReduceMotion: () => ui.still, withTiming: (fade: number) => ({ fade }),
  useSharedValue: (value: unknown) => React.useState(() => new Shared(value))[0],
  useEvent: (handler: unknown) => React.useState(() => handler)[0],
  useAnimatedStyle: (style: () => { opacity: number; transform?: unknown }) => { if (!style().transform) ui.shade = () => style().opacity / 0.12 },
})
const { createRoot } = load('react-dom/client')
const { flushSync } = load('react-dom')
const { StartButton } = load('./StartButton') as typeof import('./StartButton')

let root: { render: (node: ReactNode) => void; unmount: () => void }
let starts = 0
const draw = (disabled = false) => flushSync(() => root.render(React.createElement(StartButton, { disabled, busy: false, onPress: () => { starts++ }, style: null, children: null })))
const finger = (phase: Finger['phase'], id = 0) => ui.finger({ finger: id, at: 40, phase })
const settle = () => { for (const end of fades.splice(0)) end() }

beforeEach(() => {
  ui.still = false
  starts = 0
  fades = []
  root = createRoot(window.document.querySelector('main'))
  draw()
})
afterEach(() => root.unmount())

test('the button answers the finger while JS is busy, and only Pressable starts the workout', () => {
  finger('move')
  assert.equal(ui.shade(), 1)
  ui.press.onPressIn()
  finger('up')
  settle()
  assert.equal(ui.shade(), 1)
  ui.press.onPressOut()
  settle()
  assert.deepEqual([ui.shade(), starts], [0, 0])
  ui.press.onPress()
  assert.equal(starts, 1)
})

test('a finger that slid off, still down, does not hold the button', () => {
  finger('move')
  ui.press.onPressIn()
  finger('move')
  ui.press.onPressOut()
  finger('move')
  settle()
  assert.equal(ui.shade(), 0)
  ui.press.onPressIn()
  assert.equal(ui.shade(), 1)
})

test('a touch over or taken away before JS heard of it lets go, also when JS hears of it late', () => {
  for (const phase of ['up', 'cancel'] as const) {
    finger('move')
    finger(phase)
    assert.equal(ui.shade(), 1)
    settle()
    assert.equal(ui.shade(), 0)
    ui.press.onPressIn()
    ui.press.onPressOut()
    settle()
    assert.equal(ui.shade(), 0)
  }
})

test('a disabled button and a second finger get no early answer', () => {
  finger('move', 1)
  assert.equal(ui.shade(), 0)
  draw(true)
  finger('move')
  draw()
  finger('move')
  assert.equal(ui.shade(), 0)
  finger('up')
  finger('move')
  assert.equal(ui.shade(), 1)
})

test('with motion reduced the button lets go at once', () => {
  ui.still = true
  draw()
  finger('move')
  assert.equal(ui.shade(), 1)
  finger('up')
  assert.equal(ui.shade(), 0)
})
