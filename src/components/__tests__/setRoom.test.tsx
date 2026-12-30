import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { springAt, TODAY_MOTION } from '../../shared/motion'
import { captureRoom, makeRoom, playRoom, settleRoom } from '../workout/setRoom'

const ROW = 44
let scroll = 0
let stack: HTMLElement
// Where a running animation shows an element, on top of its place in the layout.
const offsets = new Map<Element, number>()
const animate = vi.fn(function (this: Element, frames: Keyframe[]) {
  const from = 'translate' in frames[0]! ? Number.parseFloat(String(frames[0].translate).split(' ')[1]!) : 0
  offsets.set(this, from)
  let end = () => {}
  let stop = () => {}
  const finished = new Promise<void>((resolve, reject) => { end = resolve; stop = () => reject(new Error('cancelled')) })
  const settle = (playState: string) => { offsets.set(this, 0); animation.playState = playState }
  const animation: Travel = {
    playState: 'running', currentTime: 0, finished,
    pause: () => { animation.playState = 'paused' },
    play: () => { animation.playState = 'running' },
    finish: () => { settle('finished'); end() },
    cancel: () => { settle('idle'); stop() },
  }
  running.set(this, animation)
  return animation
})
interface Travel { playState: string; currentTime: number; finished: Promise<void>; pause(): void; play(): void; finish(): void; cancel(): void }
const running = new Map<Element, Travel>()
const box = (id: string) => stack.querySelector<HTMLElement>(`#${id}`)!
// The first and last frame of what each element was last told to do.
const cells = () => new Map(animate.mock.contexts.map((element, at) => [(element as Element).id, [animate.mock.calls[at]![0][0], animate.mock.calls[at]![0].at(-1)]] as const))
const row = (id: string) => `<div class="workout-set-row"><span id="${id}"></span></div>`

beforeEach(() => {
  scroll = 0
  offsets.clear()
  running.clear()
  animate.mockClear()
  Object.assign(HTMLElement.prototype, { animate })
  document.body.innerHTML = `<div id="stack">${row('a')}${row('b')}<button id="add" class="workout-add-set"></button><button id="next" class="workout-list-row"></button></div>`
  stack = document.querySelector('#stack')!
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const at = this === stack ? 0 : [...stack.children].findIndex(child => child.contains(this))
    return { top: at * ROW - scroll + (offsets.get(this) ?? 0) } as DOMRect
  })
})
afterEach(() => {
  settleRoom()
  vi.useRealTimers()
  vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
})
const addRow = (id: string) => box('add').insertAdjacentHTML('beforebegin', row(id))

it('opens room for a new set: only what stands below it travels, and the set fades in', () => {
  makeRoom(stack, () => addRow('c'), true)
  const moved = cells()
  expect([...moved.keys()].sort()).toEqual(['add', 'c', 'next'])
  expect(moved.get('add')).toEqual([{ translate: '0 -44px' }, { translate: '0 0px' }])
  expect(moved.get('c')).toEqual([{ opacity: 0 }, { opacity: 1 }])
})

it('leaves the button under the finger when the page scrolls with the new set', () => {
  makeRoom(stack, () => { addRow('c'); scroll = ROW }, true)
  expect([...cells().keys()]).toEqual(['c'])
})

it('closes the gap after a removed set', () => {
  makeRoom(stack, () => stack.firstElementChild!.remove(), false)
  expect(cells().get('b')).toEqual([{ translate: '0 44px' }, { translate: '0 0px' }])
})

it('turns back from where the rows are when a set is removed while room for it is still opening', () => {
  makeRoom(stack, () => addRow('c'), true)
  offsets.set(box('add'), -10)
  offsets.set(box('next'), -10)
  animate.mockClear()
  makeRoom(stack, () => box('c').parentElement!.remove(), false)
  expect(cells().get('add')).toEqual([{ translate: '0 34px' }, { translate: '0 0px' }])
})

it('only changes the sets with reduced motion', () => {
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
  makeRoom(stack, () => addRow('c'), true)
  expect(box('c')).toBeInTheDocument()
  expect(animate).not.toHaveBeenCalled()
})

const press = (type: string, pointerId = 1, target: EventTarget = box('add')) => target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pointerId }))
const states = () => ['add', 'next'].map(id => running.get(box(id))!.playState)

it('keeps what is pressed under the finger until its click, which starts from there', () => {
  makeRoom(stack, () => addRow('c'), true)
  running.get(box('add'))!.currentTime = 40
  press('pointerdown')
  expect(states()).toEqual(['paused', 'paused'])
  expect(running.get(box('add'))!.currentTime).toBe(40)
  press('pointerup')
  expect(states()).toEqual(['paused', 'paused'])

  offsets.set(box('add'), -30)
  offsets.set(box('next'), -30)
  box('add').addEventListener('click', () => makeRoom(stack, () => addRow('d'), true), { once: true })
  animate.mockClear()
  press('click')
  expect(cells().get('add')).toEqual([{ translate: '0 -74px' }, { translate: '0 0px' }])
  expect(states()).toEqual(['running', 'running'])
})

it.each(['a scroll', 'a finger lifted elsewhere', 'the window losing focus'])('moves on after %s, without a click', (end) => {
  vi.useFakeTimers()
  makeRoom(stack, () => addRow('c'), true)
  press('pointerdown')
  expect(states()).toEqual(['paused', 'paused'])
  if (end === 'a scroll') press('pointercancel')
  else if (end === 'the window losing focus') window.dispatchEvent(new Event('blur'))
  else {
    press('pointerup')
    vi.runAllTimers()
  }
  expect(states()).toEqual(['running', 'running'])
})

it('holds on while a field gives up focus between the press and its click', () => {
  makeRoom(stack, () => addRow('c'), true)
  press('pointerdown')
  press('pointerup')
  box('next').dispatchEvent(new FocusEvent('blur'))
  expect(states()).toEqual(['paused', 'paused'])
})

it('follows the last finger down, also when the end of an earlier one never came', () => {
  vi.useFakeTimers()
  makeRoom(stack, () => addRow('c'), true)
  press('pointerdown', 1)
  press('pointerdown', 2)
  press('pointerup', 1)
  vi.runAllTimers()
  expect(states()).toEqual(['paused', 'paused'])
  press('pointerup', 2)
  vi.runAllTimers()
  expect(states()).toEqual(['running', 'running'])
})

it.each(['the rows arrive', 'the workout closes under a finger'])('listens to nothing once %s', async (end) => {
  vi.useFakeTimers()
  makeRoom(stack, () => addRow('c'), true)
  if (end === 'the rows arrive') running.forEach(travel => travel.finish())
  else {
    press('pointerdown')
    press('pointerup')
    settleRoom()
    expect(states()).toEqual(['idle', 'idle'])
  }
  await Promise.allSettled(['add', 'next'].map(id => running.get(box(id))!.finished))
  expect(vi.getTimerCount()).toBe(0)

  press('pointerdown')
  press('pointerup')
  expect(vi.getTimerCount()).toBe(0)
})

describe('opening another exercise', () => {
  const item = (id: string, sets = '') => `<div class="workout-item" id="${id}-item"><div class="workout-item-head"><button id="${id}"></button></div>${sets && `<div class="workout-item-body" id="${id}-body">${sets}</div>`}</div>`
  const show = (open: string) => {
    for (const id of ['x', 'y', 'z']) {
      const block = box(`${id}-item`)
      block.querySelector('.workout-item-body:not([inert])')?.remove()
      if (id === open) block.insertAdjacentHTML('beforeend', `<div class="workout-item-body" id="${id}-body">${row(`${id}1`)}${row(`${id}2`)}</div>`)
    }
  }
  const switchTo = (open: string) => {
    const room = captureRoom(stack)
    animate.mockClear()
    show(open)
    playRoom(room!, true)
  }
  beforeEach(() => {
    stack.innerHTML = item('x') + item('y') + item('z')
    show('x')
    // Heads and sets stand one under another, each a row tall; a body starts with its first set.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const lines = [...stack.querySelectorAll('button, .workout-item-body:not([inert]) .workout-set-row > span')]
      const line = lines.find((element) => element === this || this.contains(element))
      return { top: (line ? lines.indexOf(line) : 0) * ROW - scroll + (offsets.get(this) ?? 0), height: this.matches('.workout-item-body') ? 2 * ROW : ROW } as DOMRect
    })
  })

  it('carries the sets with their name and uncovers them down to the row that makes room', () => {
    switchTo('y')
    const moved = cells()
    // y stood under x and its two sets; z right under it.
    for (const id of ['y', 'y1', 'y2']) expect(moved.get(id)).toEqual([{ translate: '0 88px' }, { translate: '0 0px' }])
    expect(moved.has('x')).toBe(false)
    expect(moved.has('z')).toBe(false)
    const [uncovered] = animate.mock.contexts.flatMap((element, at) => element === box('y-body') ? [animate.mock.calls[at]![0]] : [])
    expect(uncovered![0]).toEqual({ clipPath: 'inset(-100vh -10px 0px)' })
  })

  it('lets the closed sets fade under their name, out of reach, and then takes them away', async () => {
    switchTo('y')
    const left = box('x-body')
    expect(left.parentElement).toBe(box('x-item'))
    expect(left).toHaveAttribute('inert')
    running.get(left)!.finish()
    await running.get(left)!.finished
    await Promise.resolve()
    expect(left.isConnected).toBe(false)
  })

  it('lets the last tap win from the place and speed of the one before', () => {
    switchTo('y')
    const at = 90
    const way = springAt(88, 0, TODAY_MOTION.rows, at / 1000)
    running.get(box('y'))!.currentTime = at
    offsets.set(box('y'), way.x)
    switchTo('z')
    // y is where x left it, z two rows higher than under the open y; y keeps coming at the speed it had.
    const frames = animate.mock.calls[animate.mock.contexts.indexOf(box('y'))]![0]
    expect(Number.parseFloat(String(frames[0]!.translate).split(' ')[1]!)).toBeCloseTo(way.x, 1)
    const next = springAt(way.x, way.v, TODAY_MOTION.rows, 0.015).x
    expect(Number.parseFloat(String(frames[1]!.translate).split(' ')[1]!)).toBeCloseTo(next, 1)
    for (const [index, frame] of frames.slice(1).entries()) {
      expect(Number.parseFloat(String(frame.translate).split(' ')[1]!)).toBeLessThanOrEqual(Number.parseFloat(String(frames[index]!.translate).split(' ')[1]!))
    }
  })

  it('glides over a scroll of the page instead of jumping with it', () => {
    const room = captureRoom(stack)
    animate.mockClear()
    scroll = 30
    playRoom(room!, true)
    expect(cells().get('x1')).toEqual([{ translate: '0 30px' }, { translate: '0 0px' }])
  })
})
