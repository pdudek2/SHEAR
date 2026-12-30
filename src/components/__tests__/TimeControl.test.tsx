import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SessionCutSheet from '../SessionCutSheet'
import { TrainTimeControl } from '../TimeControl'
import { buildNextSessionRecommendation, type TodayOptions } from '../../shared/nextSessionRecommendation'
import { pickBudget } from '../../shared/sessionCut'
import { todayPick, todayScale, finishTime } from '../../shared/todayScale'
import type { TodayChoice } from '../../store/dashboardStore'
import type { ActiveWorkout } from '../../store/workoutStore'

const NOW = new Date(2026, 10, 26, 12).getTime()
const ex = (exerciseId: string, name: string, sets: number, targetReps: number, targetWeight: number) => ({ exerciseId, exerciseSource: 'global' as const, name, sets, targetReps, targetWeight })
const push = { name: 'Push Pull Legs', days: [{ name: 'Push', exercises: [ex('bench-press', 'Bench Press', 4, 6, 80), ex('ohp', 'Overhead Press', 3, 8, 45), ex('incline-bench', 'Incline Bench Press', 3, 10, 60), ex('db-lateral-raise', 'Lateral Raise', 3, 12, 10), ex('tricep-pushdown', 'Tricep Pushdown', 3, 12, 25)] }] }
const lastWorkout = (daysAgo: number) => [{ startedAt: NOW - daysAgo * 86_400_000, finishedAt: NOW - daysAgo * 86_400_000, exercises: [] }]
const lowCheckIn = { sleep: 1, mood: 1, soreness: 5, userId: 'u', date: '2026-11-26', createdAt: NOW }
const today = (options: TodayOptions = {}, state: { breakDays?: number; low?: boolean } = {}) => buildNextSessionRecommendation(
  push, 0, state.low ? lowCheckIn : null, state.breakDays ? lastWorkout(state.breakDays) : [], NOW, 'kg', { budgetMin: null, straight: true, ...options },
)

const usualDay: TodayChoice = { key: 'day', pick: null, straight: true, fullSets: false, proposals: [] }

// The scale over a stand-in for Today: the last choice is the one a Start would use.
function Scale({ start = usualDay, minimum = 14, onChoice, disabled = false, full = 54 }: { start?: TodayChoice; minimum?: number; onChoice: (choice: TodayChoice) => void; disabled?: boolean; full?: number }) {
  const [choice, setChoice] = useState(start)
  const show = (next: TodayChoice) => { onChoice(next); setChoice(next) }
  return <TrainTimeControl today={today()} minimum={minimum} usual={full} full={full} selected={pickBudget(choice.pick, NOW) ?? full} now={NOW} choice={choice} canMerge={false} disabled={disabled}
    onPick={(pick, grouped, from = choice) => show({ ...from, pick: pick?.kind === 'left' && pick.min === full ? null : pick, straight: !(grouped ?? !from.straight), proposals: [...from.proposals, { budgetMin: pickBudget(pick, NOW), mode: 'compressed' }] })}
    onBack={show} />
}

function dragScale() {
  const group = screen.getByRole('group', { name: 'Training time' })
  Object.defineProperty(group, 'setPointerCapture', { value: vi.fn(), configurable: true })
  vi.spyOn(group, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 400, top: 0, bottom: 56, width: 400, height: 56, x: 0, y: 0, toJSON: () => ({}) })
  const at = (clientX: number, clientY = 20) => ({ button: 0, isPrimary: true, clientX, clientY, pointerId: 1 })
  return {
    group,
    down: (x: number) => fireEvent.pointerDown(group, at(x)),
    move: (x: number, y?: number) => fireEvent.pointerMove(group, at(x, y)),
    up: (x: number) => fireEvent.pointerUp(group, at(x)),
    cancel: () => fireEvent.pointerCancel(group, at(0)),
  }
}
const labels = () => within(screen.getByRole('group', { name: 'Training time' })).getAllByRole('button').map((button) => button.getAttribute('aria-label'))

describe('TrainTimeControl', () => {
  it('keeps the full day reachable while editing a shorter duration, including below the minimum', () => {
    expect(todayScale(14, 54, 30)).toEqual([14, 20, 30, 54])
    expect(todayScale(14, 54, 7)).toEqual([7, 20, 30, 54])
    expect(todayScale(14, 54, 51)).toEqual([14, 20, 51, 54])
    expect(todayScale(12, 12, 7)).toEqual([7, 12])
    expect(todayScale(12, 12, 12)).toEqual([12])
  })

  it('ends at the whole plan after a break, with the lighter day as a point that an own time never replaces', () => {
    expect(todayScale(14, 64, 44, 44)).toEqual([14, 20, 30, 44, 64])
    expect(todayScale(14, 64, 50, 44)).toEqual([14, 20, 44, 50, 64])
    expect(todayScale(14, 40, 29, 29)).toEqual([14, 20, 29, 40])
    expect(todayScale(12, 30, 12, 12)).toEqual([12, 30])
    expect(todayScale(12, 30, 8, 12)).toEqual([8, 12, 30])
  })

  it('cuts from the lighter day up to its length and from the whole plan above it', () => {
    const left = (min: number) => ({ kind: 'left' as const, min })
    const clock = { kind: 'clock' as const, at: NOW + 50 * 60_000 }
    expect(todayPick(left(30), NOW, 44, 64)).toEqual({ pick: left(30), fullSets: false })
    expect(todayPick(left(44), NOW, 44, 64)).toEqual({ pick: null, fullSets: false })
    expect(todayPick(left(50), NOW, 44, 64)).toEqual({ pick: left(50), fullSets: true })
    expect(todayPick(left(64), NOW, 44, 64)).toEqual({ pick: null, fullSets: true })
    expect(todayPick(left(90), NOW, 64, 64)).toEqual({ pick: null, fullSets: true })
    expect(todayPick(clock, NOW, 44, 64)).toEqual({ pick: clock, fullSets: true })
    expect(todayPick(clock, NOW, 54, 64)).toEqual({ pick: clock, fullSets: false })
  })

  it('accepts a deadline after midnight within the four-hour launch limit', () => {
    const now = new Date(2026, 10, 26, 23, 45).getTime()
    expect(pickBudget(finishTime('00:15', now), now)).toBe(30)
    expect(finishTime('23:44', now)).toBeNull()
    expect(finishTime('03:46', now)).toBeNull()
  })

  it('edits a duration without applying a cancelled or invalid budget', () => {
    const onPick = vi.fn()
    render(<TrainTimeControl today={today()} minimum={14} usual={54} full={54} selected={54} now={NOW} choice={usualDay} canMerge={false}
      onPick={onPick} onBack={vi.fn()} />)
    const open = screen.getByRole('button', { name: 'Edit 54 minutes' })
    fireEvent.click(open)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '241' } })
    expect(screen.getByText('Apply')).toBeDisabled()
    fireEvent.click(screen.getByText('Cancel'))
    expect(onPick).not.toHaveBeenCalled()
    fireEvent.click(open)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '7' } })
    fireEvent.click(screen.getByText('Apply'))
    expect(onPick).toHaveBeenCalledWith({ kind: 'left', min: 7 }, false)
  })

  it('captures pointer once on drag and keeps keyboard activation working right after dragging', () => {
    const onPick = vi.fn()
    render(<TrainTimeControl today={today()} minimum={14} usual={54} full={54} selected={54} now={NOW} choice={usualDay} canMerge={false}
      onPick={onPick} onBack={vi.fn()} />)
    const group = screen.getByRole('group', { name: 'Training time' })
    const setPointerCapture = vi.fn()
    Object.defineProperty(group, 'setPointerCapture', { value: setPointerCapture, configurable: true })
    vi.spyOn(group, 'getBoundingClientRect').mockReturnValue({
      left: 0, right: 400, top: 0, bottom: 56, width: 400, height: 56, x: 0, y: 0, toJSON: () => ({}),
    })

    fireEvent.pointerDown(group, { button: 0, isPrimary: true, clientX: 350, pointerId: 1 })
    fireEvent.pointerMove(group, { isPrimary: true, clientX: 220, pointerId: 1 })
    fireEvent.pointerMove(group, { isPrimary: true, clientX: 20, pointerId: 1 })
    fireEvent.pointerUp(group, { isPrimary: true, clientX: 20, pointerId: 1 })

    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenLastCalledWith({ kind: 'left', min: 14 }, undefined, usualDay)

    // Touch drag produces no button click; keyboard Enter (detail === 0) on another stop must work immediately.
    onPick.mockClear()
    const thirty = screen.getByRole('button', { name: 'Select 30 minutes' })
    thirty.focus()
    fireEvent.click(thirty, { detail: 0 })
    expect(onPick).toHaveBeenCalledWith({ kind: 'left', min: 30 })
  })

  it('previews every time on the way and counts the drag as one choice', () => {
    const onChoice = vi.fn()
    render(<Scale onChoice={onChoice} />)
    const hand = dragScale()
    hand.down(350)
    for (const x of [250, 150, 50, 60, 150, 250]) hand.move(x)
    expect(onChoice.mock.calls.map(([choice]) => pickBudget(choice.pick, NOW))).toEqual([30, 20, 14, 20, 30])
    hand.up(250)
    expect(onChoice.mock.lastCall![0].proposals).toEqual([{ budgetMin: 30, mode: 'compressed' }])
    expect(screen.getByRole('button', { name: 'Edit 30 minutes' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('returns to the exact choice it started from, by dragging back or when the system cancels the drag', () => {
    const own: TodayChoice = { ...usualDay, pick: { kind: 'left', min: 7 }, straight: false, proposals: [{ budgetMin: 7, mode: 'compressed' }] }
    const onChoice = vi.fn()
    render(<Scale start={own} onChoice={onChoice} />)
    const before = labels()
    const hand = dragScale()
    hand.down(50)
    hand.move(150)
    // The scale stays put under the finger, so 7 is still there to go back to.
    expect(labels()).toEqual(['Select 7 minutes', 'Edit 20 minutes', 'Select 30 minutes', 'Select 54 minutes'])
    // Passing a time that needs no supersets does not turn them off for the rest of the drag.
    hand.move(350)
    hand.move(250)
    expect(onChoice.mock.lastCall![0].straight).toBe(false)
    hand.move(50)
    expect(onChoice.mock.lastCall![0]).toEqual(own)
    hand.move(250)
    hand.cancel()
    expect(onChoice.mock.lastCall![0]).toEqual(own)
    expect(labels()).toEqual(before)
  })

  it('brings the mark straight to its time after a fast release, and straight back after a cancelled drag', async () => {
    const choose = (min: number): TodayChoice => ({ ...usualDay, pick: { kind: 'left', min } })
    const frame = () => act(() => new Promise<void>((done) => { requestAnimationFrame(() => done()) }))
    const { container, unmount } = render(<Scale start={choose(14)} onChoice={vi.fn()} />)
    // Percent of the scale: 14 is at 12.5, 20 at 37.5, 30 at 62.5.
    const place = (from = container) => 50 + parseFloat(from.querySelector<HTMLElement>('.today-scale-mark i')!.style.transform.slice('translateX('.length) || '0')
    const settle = async (from?: HTMLElement) => {
      const places: number[] = []
      for (let i = 0; i < 40; i += 1) { await frame(); places.push(place(from)) }
      return places
    }
    let hand = dragScale()
    hand.down(50)
    hand.move(150)
    await frame()
    await frame()
    hand.move(250)
    hand.up(250)
    const thrown = await settle()
    expect(Math.max(...thrown)).toBeLessThan(62.6)
    expect(thrown.at(-1)).toBeCloseTo(62.5, 0)
    unmount()

    const back = render(<Scale start={choose(30)} onChoice={vi.fn()} />).container
    hand = dragScale()
    hand.down(250)
    hand.move(150)
    await frame()
    hand.move(50)
    await frame()
    const left = place(back)
    hand.cancel()
    const returned = await settle(back)
    expect(left).toBeLessThan(62)
    expect(Math.min(...returned)).toBeGreaterThan(left - 0.1)
    expect(Math.max(...returned)).toBeLessThan(62.6)
    expect(returned.at(-1)).toBeCloseTo(62.5, 0)
  })

  // A touch is first captured by the label under the finger, and taking it over makes that label lose it.
  it('keeps the drag when it takes the finger over from the label, and ends it when the scale itself loses the finger', () => {
    const onChoice = vi.fn()
    render(<Scale onChoice={onChoice} />)
    const hand = dragScale()
    const label = screen.getByText('54')
    Object.defineProperty(hand.group, 'setPointerCapture', { value: () => { fireEvent.lostPointerCapture(label, { pointerId: 1 }) }, configurable: true })
    hand.down(350)
    hand.move(250)
    expect(screen.getByRole('button', { name: 'Edit 30 minutes' })).toBeInTheDocument()
    fireEvent.lostPointerCapture(label, { pointerId: 1 })
    hand.move(50)
    expect(onChoice.mock.calls.map(([choice]) => pickBudget(choice.pick, NOW))).toEqual([30, 14])
    fireEvent.lostPointerCapture(hand.group, { pointerId: 1 })
    expect(onChoice.mock.lastCall![0]).toEqual(usualDay)
    hand.move(250)
    expect(onChoice).toHaveBeenCalledTimes(3)
  })

  it('does not take a mouse released outside the scale for a drag when it comes back', () => {
    const onChoice = vi.fn()
    render(<Scale onChoice={onChoice} />)
    const hand = dragScale()
    hand.down(350)
    fireEvent.pointerMove(hand.group, { isPrimary: true, clientX: 250, clientY: 20, pointerId: 1, pointerType: 'mouse', buttons: 0 })
    expect(onChoice).not.toHaveBeenCalled()
  })

  it('leaves a mostly vertical move to the page', () => {
    const onChoice = vi.fn()
    render(<Scale onChoice={onChoice} />)
    const hand = dragScale()
    hand.down(310)
    hand.move(290, 80)
    hand.cancel()
    expect(onChoice).not.toHaveBeenCalled()
  })

  it('does not open the editor or pick again when the release also clicks', () => {
    const onChoice = vi.fn()
    render(<Scale onChoice={onChoice} />)
    const hand = dragScale()
    hand.down(350)
    hand.move(250)
    hand.up(250)
    onChoice.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Edit 30 minutes' }), { detail: 1 })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onChoice).not.toHaveBeenCalled()
  })

  it('stops changing the day once a start has taken it', () => {
    const onChoice = vi.fn()
    const view = render(<Scale onChoice={onChoice} />)
    const hand = dragScale()
    hand.down(350)
    hand.move(250)
    view.rerender(<Scale onChoice={onChoice} disabled />)
    onChoice.mockClear()
    hand.move(50)
    hand.up(50)
    expect(onChoice).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Edit 30 minutes' })).toBeInTheDocument()
  })

  it('follows the day when its length changes under the finger', () => {
    const onChoice = vi.fn()
    const view = render(<Scale onChoice={onChoice} />)
    const hand = dragScale()
    hand.down(350)
    hand.move(250)
    view.rerender(<Scale onChoice={onChoice} full={56} />)
    hand.move(350)
    expect(onChoice.mock.lastCall![0].pick).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit 56 minutes' })).toBeInTheDocument()
  })
})

describe('SessionCutSheet', () => {
  // What a tap checks is time the test moves; the page's own clock stands still.
  let now = NOW
  let page = 1_000
  beforeEach(() => {
    now = NOW
    page = 1_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    vi.spyOn(performance, 'now').mockImplementation(() => page)
  })
  afterEach(() => { vi.restoreAllMocks() })

  // Bench and Pulldown logged, four exercises of three sets open, 31 minutes in.
  const startedAt = NOW - 31 * 60_000
  const workout = (rows: readonly (readonly [string, string, number, number])[]): ActiveWorkout => ({
    sessionId: 's', startedAt,
    exercises: rows.map(([exerciseId, name, total, logged], at) => ({
      clientId: exerciseId, exerciseId, exerciseSource: 'global' as const, name,
      sets: Array.from({ length: total }, (_, index) => ({ clientId: `${exerciseId}-${index}`, weight: '50', reps: '10', done: index < logged, ...(index < logged ? { completedAt: startedAt + (4 + 3.4 * (at * 4 + index)) * 60_000 } : {}) })),
    })),
  })
  const midway = workout([['bench-press', 'Bench Press', 4, 4], ['lat-pulldown', 'Lat Pulldown', 3, 3], ['seated-cable-row', 'Seated Cable Row', 3, 0], ['db-lateral-raise', 'Lateral Raise', 3, 0], ['db-curl', 'Dumbbell Curl', 3, 0], ['tricep-pushdown', 'Tricep Pushdown', 3, 0]])
  const fresh = workout([['bench-press', 'Bench Press', 4, 0], ['lat-pulldown', 'Lat Pulldown', 3, 0]])

  function open(session = midway) {
    const calls = { onCut: vi.fn(), onFinish: vi.fn(), onDiscard: vi.fn(), onClose: vi.fn() }
    const ui = (active: ActiveWorkout) => <SessionCutSheet session={active} userExercises={new Map()} disabled={false} {...calls} />
    const view = render(ui(session))
    return { ...calls, update: (active: ActiveWorkout) => view.rerender(ui(active)) }
  }
  const sheet = () => screen.getByRole('dialog', { name: /Adjust time|Nothing more fits/ })
  const press = (name: string | RegExp) => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
    Object.defineProperty(event, 'timeStamp', { value: page })
    fireEvent(screen.getByRole('button', { name }), event)
  }
  const times = () => within(screen.getByRole('group', { name: 'Time left' })).getAllByRole('button').map((button) => button.getAttribute('aria-label'))
  const type = (label: string, value: string) => {
    fireEvent.change(screen.getByLabelText(label, { selector: 'input' }), { target: { value } })
    press('Preview changes')
  }

  it('previews a shorter rest, keeps supersets a choice, and cuts with one tap', () => {
    const { onCut, onClose } = open()
    expect(sheet()).toHaveTextContent('7 sets logged · ~30 min of work')
    expect(times()).toEqual(['Select 10 minutes', 'Select 15 minutes', 'Select 20 minutes', 'Edit 30 minutes'])
    expect(screen.getByRole('status')).toHaveTextContent('Remaining sets12')
    expect(screen.getByRole('button', { name: 'Choose a shorter time' })).toBeDisabled()

    press('Select 15 minutes')
    expect(screen.getByRole('status')).toHaveTextContent('Remaining sets127')
    fireEvent.click(screen.getByRole('switch', { name: 'Supersets' }))
    expect(screen.getByText('Circuit')).toBeInTheDocument()
    press('Shorten workout')
    expect(onCut).toHaveBeenCalledExactlyOnceWith({ leftMin: 15, clock: false, straight: false }, NOW)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('takes exact minutes or a finish time from the editor back to the same preview', () => {
    const { onCut } = open()
    press('Edit 30 minutes')
    type('Time available', '12')
    expect(times()).toContain('Edit 12 minutes')
    press(/^Time available, switch/)
    expect(times()).toContain('Edit finish time 12:12')
    press('Edit finish time 12:12')
    press('Five minutes later')
    expect(screen.getByLabelText('Finish by', { selector: 'input' })).toHaveValue('12:17')
    press('Cancel')
    expect(times()).toContain('Edit finish time 12:12')
    press('Shorten workout')
    expect(onCut).toHaveBeenCalledExactlyOnceWith({ leftMin: 12, clock: true, straight: true }, NOW)
  })

  it('gives a cancelled drag its earlier choice back and holds the times under the finger', () => {
    open()
    press('Select 15 minutes')
    const scale = screen.getByRole('group', { name: 'Time left' })
    Object.defineProperty(scale, 'setPointerCapture', { value: vi.fn(), configurable: true })
    vi.spyOn(scale, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 400, top: 0, bottom: 56, width: 400, height: 56, x: 0, y: 0, toJSON: () => ({}) })
    const at = (clientX: number) => ({ button: 0, isPrimary: true, clientX, clientY: 20, pointerId: 1 })
    const button = screen.getByRole('button', { name: 'Shorten workout' })
    fireEvent.pointerDown(scale, at(150))
    fireEvent.pointerMove(scale, at(50))
    expect(times()).toEqual(['Edit 10 minutes', 'Select 15 minutes', 'Select 20 minutes', 'Select 30 minutes'])
    fireEvent.pointerMove(scale, at(350))
    expect(screen.getByRole('button', { name: 'Choose a shorter time' })).toBe(button)
    fireEvent.pointerCancel(scale, at(350))
    expect(times()).toContain('Edit 15 minutes')
  })

  it('shows a preview that ran out of date instead of carrying it out, and lets no late tap through', () => {
    const { onCut, onClose } = open()
    press(/^Time available, switch/)
    press('Select finish time 12:15')
    now += 6 * 60_000
    press('Shorten workout')
    expect(onCut).not.toHaveBeenCalled()
    const changed = screen.getByRole('status').textContent
    page += 299
    press(/^(Shorten workout|Use ~\d+ min instead)$/)
    expect(onCut).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(changed!)
    page += 1
    press(/^(Shorten workout|Use ~\d+ min instead)$/)
    expect(onCut).toHaveBeenCalledExactlyOnceWith({ leftMin: 9, clock: true, straight: true }, now)
  })

  it('does not silently add a set as rest runs down under a pending tap', ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    onTestFinished(() => { vi.useRealTimers() })
    const session = workout([
      ['bench-press', 'Bench Press', 4, 1], ['ohp', 'Overhead Press', 3, 0],
      ['incline-bench', 'Incline Bench Press', 3, 0], ['db-lateral-raise', 'Lateral Raise', 3, 0], ['tricep-pushdown', 'Tricep Pushdown', 3, 0],
    ])
    session.exercises[0]!.sets[0]!.completedAt = now - 75_000
    const { onCut } = open(session)
    press(/^Edit \d+ minutes$/)
    type('Time available', '14')
    const remaining = () => sheet().querySelector('.session-cut-total b')!.textContent
    expect(remaining()).toBe('5')
    now += 15_000
    act(() => vi.advanceTimersByTime(15_000))
    page += 500
    expect(remaining()).toBe('5')
    press('Shorten workout')
    expect(onCut).not.toHaveBeenCalled()
    expect(remaining()).toBe('6')
    page += 500
    press('Shorten workout')
    expect(onCut).toHaveBeenCalledOnce()
  })

  it('never cuts for a finish time that has passed', () => {
    const { onCut } = open()
    press(/^Time available, switch/)
    press('Select finish time 12:10')
    now += 20 * 60_000
    press('Shorten workout')
    expect(onCut).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('That time has passed.')
    page += 300
    press('Choose a new time')
    expect(screen.getByRole('dialog', { name: 'Finish by' })).toBeInTheDocument()
  })

  it('holds a tap that was on its way when a set came in from elsewhere', () => {
    const { onCut, update } = open()
    press('Select 15 minutes')
    update(workout([['bench-press', 'Bench Press', 4, 4], ['lat-pulldown', 'Lat Pulldown', 3, 3], ['seated-cable-row', 'Seated Cable Row', 3, 1], ['db-lateral-raise', 'Lateral Raise', 3, 0], ['db-curl', 'Dumbbell Curl', 3, 0], ['tricep-pushdown', 'Tricep Pushdown', 3, 0]]))
    press('Shorten workout')
    expect(onCut).not.toHaveBeenCalled()
  })

  it('offers what is logged, or a discard with nothing logged, when even the shortest rest is too long', () => {
    const { onCut, onFinish, onDiscard } = open(fresh)
    press(/^Edit \d+ minutes$/)
    type('Time available', '1')
    expect(sheet()).toHaveTextContent(/No sets logged · Minimum ~\d+ min/)
    press('Discard workout')
    expect(onDiscard).toHaveBeenCalledOnce()
    press(/^Use ~\d+ min instead$/)
    expect(onCut).toHaveBeenCalledExactlyOnceWith({ leftMin: 1, clock: false, straight: true }, NOW)
    expect(onFinish).not.toHaveBeenCalled()
  })

  it('saves the logged sets without a cut once nothing more fits', () => {
    const { onCut, onFinish, onClose } = open(workout([['bench-press', 'Bench Press', 4, 4], ['ohp', 'Overhead Press', 3, 0], ['incline-bench', 'Incline Bench Press', 3, 0], ['db-lateral-raise', 'Lateral Raise', 3, 0], ['tricep-pushdown', 'Tricep Pushdown', 3, 0]]))
    press(/^Edit \d+ minutes$/)
    type('Time available', '1')
    expect(screen.getByRole('dialog', { name: 'Nothing more fits' })).toHaveTextContent('4 of 16 sets logged')
    expect(Array.from(document.querySelectorAll('.cut-row')).map((row) => row.textContent)).toEqual(['Bench Press4 sets'])
    press('Save 4 sets and finish')
    expect(onFinish).toHaveBeenCalledOnce()
    expect(onCut).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledOnce()
  })
})
