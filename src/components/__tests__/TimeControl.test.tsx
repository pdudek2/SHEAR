import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SessionCutSheet from '../SessionCutSheet'
import { TrainTimeControl } from '../TimeControl'
import { buildNextSessionRecommendation, type TodayOptions } from '../../shared/nextSessionRecommendation'
import { pickBudget } from '../../shared/sessionCut'
import { todayPick, todayScale, finishTime } from '../../shared/todayScale'
import type { ActiveWorkout } from '../../store/workoutStore'

const NOW = new Date(2026, 10, 26, 12).getTime()
const ex = (exerciseId: string, name: string, sets: number, targetReps: number, targetWeight: number) => ({ exerciseId, exerciseSource: 'global' as const, name, sets, targetReps, targetWeight })
const push = { name: 'Push Pull Legs', days: [{ name: 'Push', exercises: [ex('bench-press', 'Bench Press', 4, 6, 80), ex('ohp', 'Overhead Press', 3, 8, 45), ex('incline-bench', 'Incline Bench Press', 3, 10, 60), ex('db-lateral-raise', 'Lateral Raise', 3, 12, 10), ex('tricep-pushdown', 'Tricep Pushdown', 3, 12, 25)] }] }
const lastWorkout = (daysAgo: number) => [{ startedAt: NOW - daysAgo * 86_400_000, finishedAt: NOW - daysAgo * 86_400_000, exercises: [] }]
const lowCheckIn = { sleep: 1, mood: 1, soreness: 5, userId: 'u', date: '2026-11-26', createdAt: NOW }
const today = (options: TodayOptions = {}, state: { breakDays?: number; low?: boolean } = {}) => buildNextSessionRecommendation(
  push, 0, state.low ? lowCheckIn : null, state.breakDays ? lastWorkout(state.breakDays) : [], NOW, 'kg', { budgetMin: null, straight: true, ...options },
)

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
    render(<TrainTimeControl today={today()} minimum={14} usual={54} full={54} selected={54} now={NOW} pick={null} grouped={false} canMerge={false}
      onPick={onPick} />)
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
    render(<TrainTimeControl today={today()} minimum={14} usual={54} full={54} selected={54} now={NOW} pick={null} grouped={false} canMerge={false}
      onPick={onPick} />)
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
    expect(onPick).toHaveBeenLastCalledWith({ kind: 'left', min: 14 })

    // Touch drag produces no button click; keyboard Enter (detail === 0) on another stop must work immediately.
    onPick.mockClear()
    const thirty = screen.getByRole('button', { name: 'Select 30 minutes' })
    thirty.focus()
    fireEvent.click(thirty, { detail: 0 })
    expect(onPick).toHaveBeenCalledWith({ kind: 'left', min: 30 })
  })
})

describe('SessionCutSheet', () => {
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(NOW) })
  afterEach(() => { vi.restoreAllMocks() })

  it('is the same Shorten sheet in a session: times shorter than the work left, exercises apart until Supersets, the cut struck with its sets', () => {
    // Bench and Pulldown logged, four exercises of three sets open, 31 minutes in.
    const startedAt = NOW - 31 * 60_000
    const session: ActiveWorkout = {
      sessionId: 's', startedAt,
      exercises: ([['bench-press', 'Bench Press', 4, 4], ['lat-pulldown', 'Lat Pulldown', 3, 3], ['seated-cable-row', 'Seated Cable Row', 3, 0], ['db-lateral-raise', 'Lateral Raise', 3, 0], ['db-curl', 'Dumbbell Curl', 3, 0], ['tricep-pushdown', 'Tricep Pushdown', 3, 0]] as const).map(([exerciseId, name, total, logged], at) => ({
        clientId: exerciseId, exerciseId, exerciseSource: 'global' as const, name,
        sets: Array.from({ length: total }, (_, index) => ({ clientId: `${exerciseId}-${index}`, weight: '50', reps: '10', done: index < logged, ...(index < logged ? { completedAt: startedAt + (4 + 3.4 * (at * 4 + index)) * 60_000 } : {}) })),
      })),
    }
    const onCut = vi.fn()
    render(<SessionCutSheet session={session} userExercises={new Map()} disabled={false} onCut={onCut} onFinish={vi.fn()} onClose={vi.fn()} />)
    const sheet = screen.getByRole('dialog', { name: 'Shorten' })
    expect(sheet).toHaveTextContent('~29 min of work left · 12 sets')
    expect(within(sheet).getAllByRole('radio').map((option) => option.textContent)).toEqual(['10 min', '15 min', '20 min'])
    expect(sheet.querySelector('.session-cut-scope')).toHaveTextContent('Bench Press4 sets')
    expect(sheet.querySelector('.train-fill')).toBeNull()

    fireEvent.click(within(sheet).getByRole('radio', { name: '15 min' }))
    expect(within(sheet).getByRole('status')).toHaveTextContent('~14 min · 7 of 12 sets left · Same weights')
    expect(within(sheet).queryByRole('group')).toBeNull()
    expect(sheet.querySelector('.train-fill-row[data-state="cut"]')).toHaveTextContent('Seated Cable Row3 sets')
    expect(sheet).not.toHaveTextContent('Skipped today')

    fireEvent.click(within(sheet).getByRole('switch', { name: 'Supersets' }))
    expect(within(sheet).getByRole('group', { name: 'Circuit' })).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Shorten the rest' }))
    expect(onCut).toHaveBeenCalledWith({ leftMin: 15, clock: false, straight: false }, NOW)
  })
})
