import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CutList, TodayList, TrainLive, TrainWeek } from '../TrainList'
import { buildNextSessionRecommendation, type TodayOptions } from '../../shared/nextSessionRecommendation'
import { planCut } from '../../shared/sessionCut'
import { weekMeasure } from '../../shared/week'
import type { TemplateExerciseHistoryMap, WorkoutTemplate } from '../../lib/templateService'
import type { ActiveWorkout, WorkoutExercise } from '../../store/workoutStore'

const NOW = new Date(2026, 10, 26, 12).getTime()
const ex = (exerciseId: string, name: string, sets: number, targetReps: number, targetWeight: number) => ({ exerciseId, exerciseSource: 'global' as const, name, sets, targetReps, targetWeight })
const plan = (name: string, exercises: ReturnType<typeof ex>[]): WorkoutTemplate => ({ id: name, userId: 'u', name, createdAt: 1, updatedAt: 1, days: [{ id: 'day-1', name, exercises }] })
const push = plan('Push', [ex('bench-press', 'Bench Press', 4, 6, 80), ex('ohp', 'Overhead Press', 3, 8, 45), ex('incline-bench', 'Incline Bench Press', 3, 10, 60), ex('db-lateral-raise', 'Lateral Raise', 3, 12, 10), ex('tricep-pushdown', 'Tricep Pushdown', 3, 12, 25)])
const legs = plan('Legs', [ex('squat', 'Squat', 4, 6, 110), ex('romanian-dl', 'Romanian Deadlift', 3, 8, 100), ex('leg-press', 'Leg Press', 3, 10, 180), ex('leg-curl', 'Leg Curl', 3, 12, 45), ex('calf-raise', 'Calf Raise', 4, 12, 60), ex('hip-thrust', 'Hip Thrust', 3, 10, 100), ex('leg-extension', 'Leg Extension', 3, 12, 50), ex('bulgarian-split-squat', 'Bulgarian Split Squat', 3, 10, 20)])
const today = (template: WorkoutTemplate, options: TodayOptions = {}) => buildNextSessionRecommendation(template, 0, null, [], NOW, 'kg', { budgetMin: null, straight: true, ...options })
const best: TemplateExerciseHistoryMap = new Map([['global:bench-press', { bestSetWeight: 85, bestSetReps: 6 }]])
const rowTexts = () => Array.from(document.querySelectorAll('.train-fill-row')).map((row) => row.textContent)

describe('TodayList', () => {
  it('lists the plan as written with links and no cut line, the logged weight before the plan\'s', () => {
    const onOpen = vi.fn()
    render(<TodayList template={push} dayIndex={0} today={today(push)} best={best} units="kg" onOpen={onOpen} />)
    expect(rowTexts()).toEqual(['Bench Press4 × 685 kg', 'Overhead Press3 × 845 kg', 'Incline Bench Press3 × 1060 kg', 'Lateral Raise3 × 1210 kg', 'Tricep Pushdown3 × 1225 kg'])
    expect(document.querySelector('.train-fill-seam')).toBeNull()
    expect(document.querySelector('.train-fill b, .today-previous-sets')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Overhead Press/ }))
    expect(onOpen).toHaveBeenCalledWith(push.days[0]!.exercises[1])
  })

  it('bolds a changed set count and strikes cut exercises under the line, as rows that are not links', () => {
    const view = render(<TodayList template={legs} dayIndex={0} today={today(legs, { budgetMin: 30 })} best={null} units="kg" onOpen={vi.fn()} />)
    // 30 minutes keep six of the eight exercises: Hip Thrust and Bulgarian Split Squat go.
    expect(screen.getAllByRole('button').map((row) => row.textContent)).toEqual(['Squat42 × 6', 'Romanian Deadlift32 × 8', 'Leg Press32 × 10', 'Leg Curl31 × 12', 'Calf Raise41 × 12', 'Leg Extension31 × 12'])
    expect(Array.from(document.querySelectorAll('.train-fill-sets b')).map((count) => count.textContent)).toEqual(['2', '2', '2', '1', '1', '1'])
    expect(screen.getByRole('button', { name: 'Squat 2 of 4 sets, 6 reps' })).toBeVisible()
    const seam = document.querySelector('.train-fill-seam')!
    const cut = Array.from(document.querySelectorAll('[data-state="cut"]'))
    expect(cut.map((row) => [row.tagName, row.textContent, row.querySelector('svg')])).toEqual([['DIV', 'Hip Thrust3 × 10', null], ['DIV', 'Bulgarian Split Squat3 × 10', null]])
    expect(seam.compareDocumentPosition(cut[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('button', { name: /Leg Extension/ }).compareDocumentPosition(seam) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Without today's version, as the plan preview in a session: the day as written, every exercise in plan order.
    view.rerender(<TodayList template={legs} dayIndex={0} today={null} best={best} units="kg" />)
    expect(rowTexts()).toEqual(['Squat4 × 6110 kg', 'Romanian Deadlift3 × 8100 kg', 'Leg Press3 × 10180 kg', 'Leg Curl3 × 1245 kg', 'Calf Raise4 × 1260 kg', 'Hip Thrust3 × 10100 kg', 'Leg Extension3 × 1250 kg', 'Bulgarian Split Squat3 × 1020 kg'])
    expect(document.querySelectorAll('[data-state], .train-fill b, .today-previous-sets')).toHaveLength(0)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('marks a superset the way the session does: a named group and a letter per member', () => {
    render(<TodayList template={push} dayIndex={0} today={today(push, { budgetMin: 30, straight: false })} best={null} units="kg" onOpen={vi.fn()} />)
    const group = screen.getByRole('group', { name: 'Superset' })
    expect(group.querySelector('.workout-group-title')).toHaveTextContent(/^Superset$/)
    expect(within(group).getAllByRole('button').map((row) => row.textContent)).toEqual(['AIncline Bench Press32 × 10', 'BTricep Pushdown32 × 12'])
    expect(within(group).getByRole('button', { name: /Incline Bench Press 2 of 3 sets, 10 reps/ })).toBeVisible()
    // Fewer sets everywhere, no exercise cut: no line.
    expect(screen.getAllByRole('button')).toHaveLength(5)
    expect(document.querySelector('.train-fill-seam')).toBeNull()
  })

  it('rearranges on a time change, and is a list without links as a preview', () => {
    const view = render(<TodayList template={push} dayIndex={0} today={today(push)} best={null} units="kg" />)
    expect(screen.queryByRole('button')).toBeNull()
    const press = screen.getByText('Overhead Press').closest('.train-fill-row')
    view.rerender(<TodayList template={push} dayIndex={0} today={today(push, { budgetMin: 10 })} best={null} units="kg" />)
    expect(rowTexts()).toEqual(['Bench Press42 × 6', 'Overhead Press3 × 8', 'Incline Bench Press3 × 10', 'Lateral Raise3 × 12', 'Tricep Pushdown3 × 12'])
    expect(document.querySelectorAll('[data-state="cut"]')).toHaveLength(4)
    expect(screen.getByText('Overhead Press').closest('.train-fill-row')).toBe(press)
  })
})

describe('TodayList while the time moves', () => {
  it('changes a shown set count in place, without fading it in again', () => {
    const at = (budgetMin: number) => <TodayList template={legs} dayIndex={0} today={today(legs, { budgetMin })} best={null} units="kg" onOpen={vi.fn()} />
    const view = render(at(45))
    const count = () => screen.getByRole('button', { name: /^Calf Raise/ }).querySelector('.train-fill-sets b')!
    const shown = count()
    const before = shown.textContent
    view.rerender(at(30))
    expect(count().textContent).not.toBe(before)
    expect(count()).toBe(shown)
  })
})

describe('TrainLive', () => {
  const exercise = (exerciseId: string, name: string, done: number, total: number, group?: string): WorkoutExercise => ({
    clientId: exerciseId, exerciseId, exerciseSource: 'global', name, ...(group ? { group } : {}),
    sets: Array.from({ length: total }, (_, index) => ({ clientId: `${exerciseId}-${index}`, weight: '50', reps: '8', done: index < done })),
  })
  const session = (exercises: WorkoutExercise[]): ActiveWorkout => ({ sessionId: 's', startedAt: NOW, exercises })

  it('shows the logged sets as a progress bar, done exercises with a check and the current one on its next set', () => {
    const onOpen = vi.fn()
    render(<TrainLive session={session([exercise('bench-press', 'Bench Press', 4, 4), exercise('ohp', 'Overhead Press', 1, 3), exercise('incline-bench', 'Incline Bench Press', 0, 3)])} units="lbs" onOpen={onOpen} />)
    const bar = screen.getByRole('progressbar', { name: 'Sets done' })
    expect(bar).toHaveAttribute('aria-valuenow', '5')
    expect(bar).toHaveAttribute('aria-valuemax', '10')
    expect(bar).toHaveAttribute('aria-valuetext', '5 of 10 sets')
    const rows = screen.getAllByRole('button')
    expect(rows.map((row) => [row.textContent, row.getAttribute('data-state')])).toEqual([
      ['Bench Press4 × 8110.2 lbsDone', 'done'], ['Overhead PressSet 2 of 33 × 8110.2 lbs', null], ['Incline Bench Press3 × 8110.2 lbs', null],
    ])
    fireEvent.click(rows[1]!)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('points at the member the session takes next in a superset, also when a cut left an exercise between its members', () => {
    render(<TrainLive session={session([exercise('leg-curl', 'Leg Curl', 1, 2, 'g1'), exercise('squat', 'Squat', 0, 3), exercise('hip-abduction', 'Hip Abduction', 0, 2, 'g1')])} units="kg" onOpen={vi.fn()} />)
    const group = screen.getByRole('group', { name: 'Superset' })
    expect(within(group).getAllByRole('button').map((row) => row.textContent)).toEqual(['ALeg Curl2 × 850 kg', 'BHip AbductionSet 1 of 22 × 850 kg'])
    expect(screen.getAllByRole('button').map((row) => row.textContent).at(-1)).toBe('Squat3 × 850 kg')
  })

  it('names no current set once every set is logged', () => {
    render(<TrainLive session={session([exercise('bench-press', 'Bench Press', 2, 2), exercise('ohp', 'Overhead Press', 3, 3)])} units="kg" onOpen={vi.fn()} />)
    expect(screen.queryByText(/^Set \d/)).toBeNull()
    expect(document.querySelectorAll('[data-state="done"]')).toHaveLength(2)
  })
})

describe('CutList', () => {
  // Bench and Pulldown logged, four exercises of three sets open, 31 minutes in.
  const startedAt = NOW - 31 * 60_000
  const session: ActiveWorkout = {
    sessionId: 's', startedAt,
    exercises: ([['bench-press', 'Bench Press', 4, 4], ['lat-pulldown', 'Lat Pulldown', 3, 3], ['seated-cable-row', 'Seated Cable Row', 3, 0], ['db-lateral-raise', 'Lateral Raise', 3, 0], ['db-curl', 'Dumbbell Curl', 3, 0], ['tricep-pushdown', 'Tricep Pushdown', 3, 0]] as const).map(([exerciseId, name, total, logged], at) => ({
      clientId: exerciseId, exerciseId, exerciseSource: 'global' as const, name,
      sets: Array.from({ length: total }, (_, index) => ({ clientId: `${exerciseId}-${index}`, weight: '50', reps: '10', done: index < logged, ...(index < logged ? { completedAt: startedAt + (4 + 3.4 * (at * 4 + index)) * 60_000 } : {}) })),
    })),
  }
  const list = (leftMin: number, straight: boolean) => render(<CutList session={session} plan={planCut(session, { leftMin, clock: false, straight }, NOW, new Map())} />)

  it('shows the open sets that stay, a lower count in bold, and the exercise that goes struck with its sets under the line', () => {
    list(10, true)
    expect(Array.from(document.querySelectorAll('.train-fill-row')).map((row) => [row.textContent, row.getAttribute('data-state')])).toEqual([
      ['Lateral Raise2 sets', null], ['Dumbbell Curl2 sets', null], ['Tricep Pushdown1 set', null], ['Seated Cable Row3 sets', 'cut'],
    ])
    expect(Array.from(document.querySelectorAll('.train-fill-sets b')).map((count) => count.textContent)).toEqual(['2', '2', '1'])
    expect(document.querySelectorAll('.train-fill-seam')).toHaveLength(1)
    expect(document.body).not.toHaveTextContent('Skipped today')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('puts the exercises a cut groups into one marked circuit', () => {
    list(15, false)
    expect(within(screen.getByRole('group', { name: 'Circuit' })).getAllByText(/3 sets$/).map((row) => row.parentElement!.textContent)).toEqual(['ALateral Raise3 sets', 'BDumbbell Curl3 sets', 'CTricep Pushdown3 sets'])
    expect(document.querySelector('[data-state="cut"]')).toHaveTextContent('Seated Cable Row3 sets')
  })
})

describe('TrainWeek', () => {
  it('shows the week once: the days that have a workout and the count against the goal', () => {
    const now = new Date(NOW)
    const workout = (day: number) => ({ startedAt: new Date(2026, 10, day, 18).getTime(), finishedAt: new Date(2026, 10, day, 19).getTime(), exercises: [] })
    render(<TrainWeek week={weekMeasure([workout(24), workout(17)], now, () => 0)} goal={3} />)
    const week = screen.getByRole('group', { name: 'This week' })
    expect(week).toHaveTextContent('1 of 3 workouts')
    expect(screen.getAllByText(/1 of 3/)).toHaveLength(1)
    expect(Array.from(week.querySelectorAll('.train-days span')).map((day) => `${day.textContent}${day.getAttribute('data-done') === 'true' ? '✓' : ''}${day.getAttribute('data-today') === 'true' ? '*' : ''}`).join(' ')).toBe('M T✓ W T* F S S')
  })
})
