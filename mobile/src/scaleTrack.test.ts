import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import type { ReactNode, Ref } from 'react'
import type { CutPick } from '../../src/shared/sessionCut'
import { TODAY_MOTION } from '../../src/shared/motion'
import { stubModules } from './__tests__/stubModules'
import type { Finger } from './ScaleTouch'

// The real scale under the real React. Only drawing and native modules are stubbed: an animation is over at once, and
// what JS sends to the UI thread waits in `queue`, so a busy JS thread is a touch it has not been told about yet.
const load = createRequire(import.meta.url)
const page = globalThis as unknown as Record<string, unknown>
const { window } = new (createRequire(new URL('../../package.json', import.meta.url))('jsdom').JSDOM)('<main></main>')
page.window = window
page.document = window.document
const React = load('react') as typeof import('react')
type Props = Record<string, unknown>
const ui = {
  props: {}, queue: [], motions: [], still: false,
} as unknown as {
  props: Record<string, Record<string, (event: unknown) => void>>; queue: (() => void)[]
  motions: { to: number; omega: number; from?: number; speed?: number }[]; mark: () => number; finger: (event: Finger) => void; still: boolean
}
const View = ({ accessibilityLabel, children, ref, ...props }: Props & { accessibilityLabel?: string; ref?: Ref<unknown> }) => {
  React.useImperativeHandle(ref, () => ({ measure: (done: (x: number, y: number, width: number) => void) => done(0, 0, 400) }), [])
  React.useLayoutEffect(() => {
    if (!accessibilityLabel) return
    ui.props[accessibilityLabel] = props as typeof ui.props[string]
    return () => { delete ui.props[accessibilityLabel] }
  })
  return typeof children === 'function' ? children({ pressed: false }) : children ?? null
}
type Motion = typeof ui.motions[number]
class Shared {
  private now: unknown
  constructor(value: unknown) { this.now = value }
  get value() { return this.now }
  set value(next) {
    const motion = (next as { motion?: Motion } | null)?.motion
    if (motion) ui.motions.push(motion)
    this.now = motion ? motion.to : next
  }
}
stubModules(/^(react-native|react-native-(reanimated|worklets|svg)|expo|expo-haptics)$|\/(icons|useReduceMotion|glide)$/, {
  View, Pressable: View, Text: View, Icon: () => null, default: { View, createAnimatedComponent: (component: unknown) => component }, __esModule: true,
  requireNativeView: () => ({ onFinger, children }: { onFinger: typeof ui.finger; children: ReactNode }) => { ui.finger = onFinger; return children },
  StyleSheet: { create: (styles: object) => styles }, AppState: {}, AndroidHaptics: {}, Platform: { OS: 'android', Version: 36 },
  performAndroidHapticsAsync: async () => {}, useReduceMotion: () => ui.still,
  glide: (to: number, omega: number, options = {}) => ({ motion: { to, omega, ...options } }),
  useSharedValue: (value: unknown) => React.useState(() => new Shared(value))[0],
  useEvent: (handler: unknown) => React.useState(() => handler)[0],
  useAnimatedStyle: (style: () => { transform: [{ translateX: number }] }) => { ui.mark = () => style().transform[0].translateX },
  scheduleOnUI: (run: () => void) => { ui.queue.push(run) },
})
const { createRoot } = load('react-dom/client')
const { flushSync } = load('react-dom')
const { TrainTimeControl } = load('./TimeControl') as typeof import('./TimeControl')
const { MARK } = load('./scaleMark') as typeof import('./scaleMark')

const FULL = 81
type Choice = { pick: CutPick }
let min = FULL
let picks: number[] = []
function Today({ disabled = false }: { disabled?: boolean }) {
  const [choice, setChoice] = React.useState<Choice>({ pick: null })
  const shown = choice.pick?.kind === 'left' ? choice.pick.min : FULL
  React.useLayoutEffect(() => { min = shown }, [shown])
  return React.createElement(TrainTimeControl<Choice>, {
    compact: false, minimum: 14, usual: FULL, full: FULL, selected: shown, choice, now: 0, passed: false, disabled,
    today: { compression: { estimateSec: shown * 60, fits: true } } as never, onOpen: () => {},
    onPick: (pick) => { picks.push(pick?.kind === 'left' ? pick.min : FULL); setChoice({ pick }) }, onBack: setChoice,
  }) as ReactNode
}

let root: { render: (node: ReactNode) => void; unmount: () => void }
const draw = (disabled = false) => flushSync(() => root.render(React.createElement(Today, { disabled })))
const work = () => { for (const run of ui.queue.splice(0)) run() }
// The middle of the line, 0–400. The points 14, 20, 30 and 81 rest at 50, 150, 250 and 350.
const mark = () => ui.mark() + MARK / 2
const finger = (at: number, phase: Finger['phase'] = 'move', id = 0) => ui.finger({ finger: id, at, phase })
let time = 0
const tell = (name: string, x: number, after = 10) => {
  time += after
  const touch = { identifier: '0', pageX: x, pageY: 0, timestamp: time }
  flushSync(() => ui.props.Duration![name]!({ currentTarget: { measureInWindow: (done: (left: number) => void) => done(0) }, nativeEvent: { ...touch, changedTouches: [touch] } }))
}
const grab = (x: number) => { finger(x); tell('onResponderGrant', x); work() }
const speeds = () => ui.motions.filter(({ omega }) => omega === TODAY_MOTION.mark).map(({ speed }) => speed)

beforeEach(() => {
  ui.still = false
  picks = []
  root = createRoot(window.document.querySelector('main'))
  draw()
  work()
  ui.motions = []
})
afterEach(() => root.unmount())

test('the mark goes on with the finger while JS is busy, and only JS chooses the day', () => {
  grab(340)
  for (const at of [320, 290, 262]) { finger(at); assert.equal(mark(), at) }
  assert.deepEqual([min, picks], [FULL, []])
  tell('onResponderMove', 262)
  assert.deepEqual([min, picks], [30, [30]])
  finger(240)
  work()
  assert.equal(mark(), 240)
})

test('a touch JS has not taken for a drag leaves the mark alone', () => {
  finger(340)
  finger(200)
  finger(200, 'cancel')
  work()
  assert.equal(mark(), 350)
  finger(250)
  finger(250, 'up')
  assert.equal(mark(), 350)
})

test('a drag JS notices late starts where the finger is by then', () => {
  finger(340)
  finger(300)
  tell('onResponderGrant', 340)
  finger(260)
  work()
  assert.equal(mark(), 260)
  assert.equal(ui.motions[0]!.from, 90)
})

test('the mark rests under the choice with the speed of the finger, whatever it touches next', () => {
  grab(340)
  finger(260)
  tell('onResponderMove', 260)
  finger(240, 'up')
  assert.equal(mark(), 240)
  finger(60)
  assert.equal(mark(), 240)
  tell('onResponderRelease', 240)
  work()
  assert.deepEqual([mark(), min, speeds()], [250, 30, [-8000]])
  finger(60)
  assert.equal(mark(), 250)
})

test('a drag over before JS began it does not lead the mark again', () => {
  finger(340)
  finger(250)
  finger(250, 'up')
  tell('onResponderGrant', 340)
  work()
  finger(60)
  assert.equal(mark(), 250)
  tell('onResponderRelease', 250)
  work()
  assert.deepEqual([mark(), min], [250, 30])
})

test('a drag taken away gives the mark and the day back', () => {
  grab(340)
  finger(250)
  tell('onResponderMove', 250)
  finger(20, 'cancel')
  assert.equal(mark(), 250)
  tell('onResponderTerminate', 20)
  work()
  assert.deepEqual([mark(), min], [350, FULL])
})

test('another finger and a scale locked by Start do not move the mark', () => {
  grab(340)
  finger(300)
  finger(60, 'move', 1)
  finger(60, 'up', 1)
  assert.equal(mark(), 300)
  draw(true)
  work()
  finger(120)
  assert.equal(mark(), 300)
})

test('with motion reduced the mark is under the finger and at rest without gliding', () => {
  ui.still = true
  draw()
  work()
  grab(300)
  assert.equal(mark(), 300)
  finger(120)
  assert.equal(mark(), 120)
  finger(120, 'up')
  tell('onResponderRelease', 120)
  work()
  assert.deepEqual([mark(), min, ui.motions], [150, 20, []])
})
