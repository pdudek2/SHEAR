import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { trackPress } from '../press'

let stop: () => void
const element = (selector: string) => document.querySelector<HTMLElement>(selector)!
const pressed = () => [...document.querySelectorAll('[data-pressed]')].map(({ id }) => id)
const touch = { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 100 }

beforeEach(() => {
  document.body.innerHTML = '<div id="scale"><button id="time"><span>30</span></button></div><button id="other"></button><button id="off" disabled></button><p id="text"></p>'
  stop = trackPress()
})
afterEach(() => stop())

it('shows the press from the first touch until the finger lifts, and leaves the action to the click', () => {
  const action = vi.fn()
  element('#time').addEventListener('click', action)
  expect(fireEvent.pointerDown(element('span'), touch)).toBe(true)
  expect(pressed()).toEqual(['time'])
  // The finger rolls a little and the browser gives the touch to what it landed on.
  fireEvent(element('span'), new Event('gotpointercapture', { bubbles: true }))
  fireEvent.pointerMove(element('span'), { ...touch, clientX: 104 })
  expect(pressed()).toEqual(['time'])
  expect(action).not.toHaveBeenCalled()
  fireEvent.pointerUp(element('span'), touch)
  expect(pressed()).toEqual([])
  fireEvent.click(element('#time'))
  expect(action).toHaveBeenCalledOnce()
})

it.each<[string, () => void]>([
  ['the page scrolls or the system takes the touch', () => fireEvent.pointerCancel(element('#time'), touch)],
  ['the finger moves away', () => fireEvent.pointerMove(element('#time'), { ...touch, clientY: 112 })],
  ['a drag takes the finger over', () => fireEvent(element('#scale'), new Event('gotpointercapture', { bubbles: true }))],
  ['the app goes to the background', () => fireEvent.blur(window)],
])('ends for good when %s', (_, leave) => {
  fireEvent.pointerDown(element('#time'), touch)
  leave()
  expect(pressed()).toEqual([])
  fireEvent.pointerMove(element('#time'), touch)
  expect(pressed()).toEqual([])
})

it('follows one pointer, on controls that can act', () => {
  for (const id of ['#off', '#text']) fireEvent.pointerDown(element(id), touch)
  fireEvent.pointerDown(element('#time'), { ...touch, pointerType: 'mouse', button: 2 })
  expect(pressed()).toEqual([])
  fireEvent.pointerDown(element('#time'), touch)
  fireEvent.pointerDown(element('#other'), { ...touch, pointerId: 2, isPrimary: false })
  fireEvent.pointerUp(element('#other'), { ...touch, pointerId: 2, isPrimary: false })
  expect(pressed()).toEqual(['time'])
})

it('ends for a mouse only once it leaves the control', () => {
  const mouse = { ...touch, pointerType: 'mouse' }
  fireEvent.pointerDown(element('#time'), mouse)
  fireEvent.pointerMove(element('#time'), { ...mouse, clientX: 140 })
  expect(pressed()).toEqual(['time'])
  fireEvent.pointerMove(element('#text'), mouse)
  expect(pressed()).toEqual([])
})
