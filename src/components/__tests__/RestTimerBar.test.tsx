import { act, cleanup, render, screen } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import RestTimerBar from '../workout/RestTimerBar'

const START = 1_000_000
const animate = vi.fn<(frames: Keyframe[], options: KeyframeAnimationOptions) => { cancel: () => void }>(() => ({ cancel: vi.fn() }))
const vibrate = vi.fn()
let shown = 1

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
  animate.mockClear()
  vibrate.mockClear()
  shown = 1
  vi.stubGlobal('DOMMatrixReadOnly', class { a = shown })
  Object.assign(HTMLElement.prototype, { animate, getAnimations: () => [] })
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const name of ['animate', 'getAnimations']) Reflect.deleteProperty(HTMLElement.prototype, name)
  Reflect.deleteProperty(navigator, 'vibrate')
})

const bar = (rest: { startedAt: number; totalSec: number }, onSkip = vi.fn()) => <RestTimerBar rest={rest} onAddTime={vi.fn()} onSkip={onSkip} label="Rest" />
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
const lineRuns = () => animate.mock.calls.filter(([frames]) => 'transform' in frames.at(-1)!)

it('counts whole seconds on the second and empties the line once, up to the end of the rest', () => {
  const onSkip = vi.fn()
  render(bar({ startedAt: START - 400, totalSec: 3 }, onSkip))
  expect(screen.getByText('0:03')).toBeInTheDocument()
  pass(599)
  expect(screen.getByText('0:03')).toBeInTheDocument()
  pass(1)
  expect(screen.getByText('0:02')).toBeInTheDocument()
  pass(2_000)
  expect(screen.getByText('Ready — time for the next set')).toBeInTheDocument()

  expect(lineRuns()).toHaveLength(1)
  expect(lineRuns()[0]![0].at(-1)).toMatchObject({ transform: 'scaleX(0)' })
  expect(lineRuns()[0]![1]).toMatchObject({ duration: 2_600 })
  expect(vibrate).toHaveBeenCalledTimes(1)
  pass(3_500)
  expect(onSkip).toHaveBeenCalledTimes(1)
})

it('fills the line up from where it is when time is added, and ends with the longer rest', () => {
  const { rerender } = render(bar({ startedAt: START, totalSec: 60 }))
  pass(45_000)
  shown = 0.25
  rerender(bar({ startedAt: START, totalSec: 90 }))
  expect(screen.getByText('0:45')).toBeInTheDocument()
  const [frames, options] = lineRuns().at(-1)!
  expect(frames).toHaveLength(3)
  expect(frames[0]).toMatchObject({ transform: 'scaleX(0.25)' })
  expect(frames[2]).toMatchObject({ transform: 'scaleX(0)' })
  expect(options).toMatchObject({ duration: 45_000 })
})

it('returns to the time that is left, and stays quiet when the rest ended meanwhile', () => {
  render(bar({ startedAt: START, totalSec: 60 }))
  vi.setSystemTime(START + 20_000)
  act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  expect(screen.getByText('0:40')).toBeInTheDocument()
  expect(lineRuns().at(-1)![1]).toMatchObject({ duration: 40_000 })

  vi.setSystemTime(START + 300_000)
  act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  expect(screen.getByText('Ready — time for the next set')).toBeInTheDocument()
  expect(vibrate).not.toHaveBeenCalled()
})

it.each(['its first render', 'a tick', 'the return to the page'])('ends also when the rest runs out right after %s read the clock', (read) => {
  const end = START + 1_000
  const Slow = () => {
    useLayoutEffect(() => { if (read === 'its first render') vi.setSystemTime(end) }, [])
    return null
  }
  if (read === 'its first render') vi.setSystemTime(end - 1)
  render(<>{bar({ startedAt: START, totalSec: 1 })}<Slow /></>)
  const now = read === 'its first render' ? null : vi.spyOn(Date, 'now').mockReturnValue(end).mockReturnValueOnce(end - 1)
  if (read === 'the return to the page') {
    // The line reads the clock first.
    now!.mockReturnValueOnce(end - 1)
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
  }
  pass(1_100)
  expect(screen.getByText('Ready — time for the next set')).toBeInTheDocument()
  expect(vibrate).toHaveBeenCalledTimes(1)
})

it('counts the next rest from its own start, whatever the one before it left behind', () => {
  const onSkip = vi.fn()
  const { rerender } = render(bar({ startedAt: START, totalSec: 1 }, onSkip))
  pass(1_000)
  expect(vibrate).toHaveBeenCalledTimes(1)
  pass(2_000)
  rerender(bar({ startedAt: START + 1_500, totalSec: 60 }, onSkip))
  pass(0)
  expect(screen.getByText('0:59')).toBeInTheDocument()
  pass(3_500)
  expect(screen.getByText('0:55')).toBeInTheDocument()
  expect(onSkip).not.toHaveBeenCalled()
  // One that ran out unseen ends quietly.
  rerender(bar({ startedAt: START - 60_000, totalSec: 60 }, onSkip))
  pass(0)
  expect(screen.getByText('Ready — time for the next set')).toBeInTheDocument()
  expect(vibrate).toHaveBeenCalledTimes(1)
})
