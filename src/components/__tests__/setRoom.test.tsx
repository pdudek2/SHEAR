import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeRoom, settleRoom } from '../workout/setRoom'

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
const cells = () => new Map(animate.mock.contexts.map((element, at) => [(element as Element).id, animate.mock.calls[at]![0]] as const))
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
  expect(moved.get('add')).toEqual([{ translate: '0 -44px' }, { translate: '0 0' }])
  expect(moved.get('c')).toEqual([{ opacity: 0 }, { opacity: 1 }])
})

it('leaves the button under the finger when the page scrolls with the new set', () => {
  makeRoom(stack, () => { addRow('c'); scroll = ROW }, true)
  expect([...cells().keys()]).toEqual(['c'])
})

it('closes the gap after a removed set', () => {
  makeRoom(stack, () => stack.firstElementChild!.remove(), false)
  expect(cells().get('b')).toEqual([{ translate: '0 44px' }, { translate: '0 0' }])
})

it('turns back from where the rows are when a set is removed while room for it is still opening', () => {
  makeRoom(stack, () => addRow('c'), true)
  offsets.set(box('add'), -10)
  offsets.set(box('next'), -10)
  animate.mockClear()
  makeRoom(stack, () => box('c').parentElement!.remove(), false)
  expect(cells().get('add')).toEqual([{ translate: '0 34px' }, { translate: '0 0' }])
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
  expect(cells().get('add')).toEqual([{ translate: '0 -74px' }, { translate: '0 0' }])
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
