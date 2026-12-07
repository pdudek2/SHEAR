import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SessionCutSheet from '../SessionCutSheet'
import { TrainTimeControl, TrainTimeSheet } from '../TimeControl'
import { buildNextSessionRecommendation, type TodayOptions } from '../../shared/nextSessionRecommendation'
import { CUT_STEP_MS, finishByClock } from '../../shared/sessionCut'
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
  it.each([
    ['the plan as written', today(), null, '~54 min · 16 sets', 'Shorten'],
    ['a shorter day', today({ budgetMin: 30 }), 30, '~30 min · 9 of 16 sets', 'Change'],
    ['a time the day does not fit', today({ budgetMin: 10 }), 10, 'Doesn’t fit in 10 min', 'Change'],
    ['the first workout after a break', today({}, { breakDays: 40 }), null, '~33 min · 10 of 16 sets', 'Change'],
    ['a low check-in from an older app', today({}, { low: true }), null, '~38 min · 11 of 16 sets', 'Change'],
    ['Full sets after a break', today({ fullSets: true }, { breakDays: 40 }), null, '~54 min · 16 sets', 'Change'],
  ])('reads %s', (_, plan, budgetMin, value, action) => {
    const onOpen = vi.fn()
    render(<TrainTimeControl today={plan} plannedSets={16} budgetMin={budgetMin} passed={false} onOpen={onOpen} />)
    expect(document.querySelector('.time-control-value')).toHaveTextContent(value)
    const button = screen.getByRole('button', { name: action })
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    fireEvent.click(button)
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(document.body).not.toHaveTextContent(/rough day/i)
  })
})

describe('TrainTimeSheet', () => {
  beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(NOW) })
  afterEach(() => { vi.restoreAllMocks() })

  const on = () => ({ onPick: vi.fn(), onGrouped: vi.fn(), onFullSets: vi.fn(), onSkip: vi.fn(), onStart: vi.fn(), onClose: vi.fn() })
  const sheet = (props: Partial<ComponentProps<typeof TrainTimeSheet>>, handlers = on()) => {
    render(
      <TrainTimeSheet
        today={today()} plannedSets={16} pick={null} budgetMin={null} passed={false} grouped={false} canMerge={false} fullSets={false}
        startLabel="Start Push" skipping={false} preview={<p>preview</p>} {...handlers} {...props}
      />,
    )
    return { handlers, dialog: screen.getByRole('dialog', { name: 'Shorten' }) }
  }

  it('offers the session\'s times before a start, and only Start for the plan as written', () => {
    const { handlers, dialog } = sheet({})
    expect(dialog).toHaveTextContent('~54 min · 16 sets')
    const times = within(dialog).getByRole('radiogroup', { name: 'Time today' })
    expect(within(times).getAllByRole('radio').map((option) => [option.textContent, option.getAttribute('aria-checked')])).toEqual([['Usual', 'true'], ['30 min', 'false'], ['20 min', 'false'], ['15 min', 'false'], ['10 min', 'false']])
    expect(within(dialog).queryByRole('switch')).toBeNull()
    expect(within(dialog).queryByText('preview')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Skip today' })).toBeNull()

    fireEvent.click(within(dialog).getByRole('radio', { name: '20 min' }))
    expect(handlers.onPick).toHaveBeenLastCalledWith({ kind: 'left', min: 20 })
    const end = finishByClock(null, NOW, today().compression.fullEstimateSec)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Five minutes later' }))
    expect(handlers.onPick).toHaveBeenLastCalledWith({ kind: 'clock', at: end + CUT_STEP_MS })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start Push' }))
    expect(handlers.onStart).toHaveBeenCalledTimes(1)
  })

  it('shows what a shorter day keeps, with Supersets when grouping would change it', () => {
    const { handlers, dialog } = sheet({ today: today({ budgetMin: 30 }), pick: { kind: 'left', min: 30 }, budgetMin: 30, canMerge: true })
    expect(within(dialog).getByRole('status')).toHaveTextContent('~30 min · 9 of 16 sets · Same weights')
    expect(within(dialog).getByText('preview')).toBeInTheDocument()
    expect(within(dialog).getByRole('radio', { name: '30 min' })).toHaveAttribute('aria-checked', 'true')
    const supersets = within(dialog).getByRole('switch', { name: 'Supersets' })
    expect(supersets).not.toBeChecked()
    fireEvent.click(supersets)
    expect(handlers.onGrouped).toHaveBeenCalledWith(true)
  })

  it('offers Skip today beside Start only when the day does not fit the time', () => {
    const { handlers, dialog } = sheet({ today: today({ budgetMin: 10 }), pick: { kind: 'left', min: 10 }, budgetMin: 10 })
    expect(within(dialog).getByRole('status')).toHaveTextContent('Doesn’t fit in 10 min. The shortest version takes ~14 min.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Skip today' }))
    expect(handlers.onSkip).toHaveBeenCalledTimes(1)
    expect(within(dialog).getByRole('button', { name: 'Start Push' })).toBeInTheDocument()
  })

  it.each([
    ['after a break', { breakDays: 40 }, '~33 min · 10 sets'],
    ['on a low check-in from an older app', { low: true }, '~38 min · 11 sets'],
  ])('keeps Full sets as the way back to the plan %s, without naming a rough day', (_, state, description) => {
    const { handlers, dialog } = sheet({ today: today({}, state) })
    expect(dialog).toHaveTextContent(description)
    const fullSets = within(dialog).getByRole('switch', { name: 'Full sets' })
    expect(fullSets).not.toBeChecked()
    fireEvent.click(fullSets)
    expect(handlers.onFullSets).toHaveBeenCalledWith(true)
    expect(dialog).not.toHaveTextContent(/rough day/i)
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
    expect(within(sheet).getAllByRole('radio').map((option) => option.textContent)).toEqual(['20 min', '15 min', '10 min'])
    expect(sheet.querySelector('.train-fill')).toBeNull()

    fireEvent.click(within(sheet).getByRole('radio', { name: '15 min' }))
    expect(within(sheet).getByRole('status')).toHaveTextContent('~14 min · 7 of 12 sets left · Same weights')
    expect(within(sheet).queryByRole('group')).toBeNull()
    expect(sheet.querySelector('.train-fill-row[data-state="cut"]')).toHaveTextContent('Seated Cable Row3 sets')
    expect(sheet).not.toHaveTextContent('Skipped today')

    fireEvent.click(within(sheet).getByRole('switch', { name: 'Supersets' }))
    expect(within(sheet).getByRole('group', { name: 'Circuit, 3 rounds' })).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Shorten the rest' }))
    expect(onCut).toHaveBeenCalledWith({ leftMin: 15, clock: false, straight: false }, NOW)
  })
})
