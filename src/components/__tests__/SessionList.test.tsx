import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GroupBlock, SessionTimeLine } from '../workout/SessionList'
import WorkoutExerciseLedgerItem from '../workout/WorkoutExerciseLedgerItem'
import type { ActiveWorkout, WorkoutExercise } from '../../store/workoutStore'

const getExerciseSessions = vi.hoisted(() => vi.fn())
vi.mock('../../lib/exerciseDetailService', () => ({ getExerciseSessions }))

const member = (exerciseId: string, name: string, done: number, total: number): WorkoutExercise => ({
  clientId: exerciseId, exerciseId, exerciseSource: 'global', name, group: 'g1',
  sets: Array.from({ length: total }, (_, index) => ({ clientId: `${exerciseId}-${index}`, weight: '70', reps: '8', done: index < done })),
})

describe('session list', () => {
  it('shows a pair in rounds with the rest between them, no cut rounds, set removal and one Add round', async () => {
    const session: ActiveWorkout = {
      sessionId: 's', startedAt: 1,
      exercises: [member('leg-curl', 'Leg Curl', 1, 2), member('hip-abduction', 'Hip Abduction', 0, 2)],
      compression: {
        v: 1, budgetMin: null, mode: 'compressed', shortRest: false, estimateMin: 10, fullEstimateMin: 14, factor: 1, samples: 0, calibration: 'none', readiness: null,
        exercises: [
          { dayExerciseIndex: 0, exerciseId: 'leg-curl', exerciseSource: 'global', plannedSets: 3, sets: 2 },
          { dayExerciseIndex: 1, exerciseId: 'hip-abduction', exerciseSource: 'global', plannedSets: 3, sets: 2 },
        ],
      },
    }
    const on = { onSelect: vi.fn(), onToggle: vi.fn(), onRemove: vi.fn(), onRemoveSet: vi.fn(), onAddRound: vi.fn() }
    const targets = session.exercises.map(exercise => ({ ...exercise, sets: 3, targetWeight: 45, targetReps: 12 }))
    getExerciseSessions.mockResolvedValueOnce([{ startedAt: 1, sets: [{ weight: 55, reps: 6 }] }]).mockRejectedValueOnce(new Error('offline'))
    render(<GroupBlock session={session} indices={[0, 1]} currentIndex={1} panelSet={0} units="kg" userId="u" targets={targets} userExercises={new Map()} drawnSetId={null} {...on} />)

    expect(screen.getByRole('region', { name: 'Superset' })).toBeInTheDocument()
    expect(await screen.findByText('Last / Target')).toBeInTheDocument()
    const rows = screen.getAllByRole('button', { name: /^\d[AB],/ })
    expect(rows.map((row) => row.getAttribute('aria-label')?.split(',')[0])).toEqual(['1A', '1B', '2A', '2B'])
    expect(rows[0]).toHaveAccessibleName(/last 55 × 6/)
    expect(rows[1]).toHaveAccessibleName(/target 45 × 12, today 70 × 8/)
    expect(rows[0]).toHaveAccessibleName(/logged$/)
    expect(rows[1]).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByText(/^rest \d:\d\d$/)).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'Superset' })).toBeInTheDocument()
    expect(screen.queryByText(/cut today|3A/)).toBeNull()

    fireEvent.click(rows[2]!)
    expect(on.onSelect).toHaveBeenCalledWith(0, 1)
    fireEvent.click(screen.getByRole('button', { name: 'Remove set 1B for Hip Abduction' }))
    expect(on.onRemoveSet).toHaveBeenCalledWith(1, 0)
    expect(screen.getAllByRole('button', { name: /^Unmark set/ })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Unmark set 1A for Leg Curl' }))
    expect(on.onToggle).toHaveBeenCalledWith(0, 0)
    fireEvent.click(screen.getByRole('button', { name: 'Mark set 2B for Hip Abduction' }))
    expect(on.onToggle).toHaveBeenCalledWith(1, 1)
    expect(on.onSelect).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'More for Hip Abduction' }))
    expect(on.onRemove).toHaveBeenCalledWith(1)
    fireEvent.click(screen.getByRole('button', { name: /Add round/ }))
    expect(on.onAddRound).toHaveBeenCalledWith([0, 1], screen.getByRole('button', { name: 'Add round' }))
  })

  it('keeps one desktop panel through the rounds, after the last set too, and follows the current set', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const pair = (done: number[]) => ({ sessionId: 's', startedAt: 1, exercises: [member('leg-curl', 'Leg Curl', done[0]!, 2), member('hip-abduction', 'Hip Abduction', done[1]!, 2)] })
    const props = (session: ActiveWorkout, currentIndex: number, panelSet: number) => ({
      session, indices: [0, 1], currentIndex, panelSet, units: 'kg' as const, userExercises: new Map(), drawnSetId: null,
      inlinePanel: <button type="button">Log set</button>, onSelect: vi.fn(), onToggle: vi.fn(), onRemove: vi.fn(), onRemoveSet: vi.fn(), onAddRound: vi.fn(),
    })
    const { rerender } = render(<GroupBlock {...props(pair([0, 0]), 0, 0)} />)
    const log = screen.getByRole('button', { name: 'Log set' })
    log.focus()
    expect(scroll).not.toHaveBeenCalled()
    // A browser drops focus from a node moved in the DOM, which jsdom does not; the panel must never be moved.
    const moves = new MutationObserver(() => undefined)
    moves.observe(log.closest('.workout-set-list')!, { childList: true })

    rerender(<GroupBlock {...props(pair([1, 0]), 1, 0)} />)
    expect(screen.getByRole('button', { name: 'Log set' })).toBe(log)
    expect(document.activeElement).toBe(log)
    expect(moves.takeRecords().flatMap((record) => [...record.removedNodes])).not.toContain(log.parentElement)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(scroll.mock.contexts[0]).toBe(screen.getByRole('button', { name: /^1B,/ }).parentElement)

    rerender(<GroupBlock {...props(pair([2, 2]), 1, -1)} />)
    expect(screen.getByRole('button', { name: 'Log set' })).toBe(log)
    expect(screen.getByRole('button', { name: /^2B,/ }).parentElement!.nextElementSibling).toContainElement(log)
  })

  it('offers the current member its progression hint, which applies to that member', () => {
    const onApply = vi.fn()
    const session: ActiveWorkout = { sessionId: 's', startedAt: 1, exercises: [member('leg-curl', 'Leg Curl', 1, 2), member('hip-abduction', 'Hip Abduction', 0, 2)] }
    render(<GroupBlock session={session} indices={[0, 1]} currentIndex={1} panelSet={0} units="kg" userExercises={new Map()} drawnSetId={null}
      hint={{ suggestion: { label: '45 kg, aim for 10 reps', weight: 45, reps: 10 }, onApply, onDismiss: vi.fn() }}
      onSelect={vi.fn()} onToggle={vi.fn()} onRemove={vi.fn()} onRemoveSet={vi.fn()} onAddRound={vi.fn()} />)

    expect(screen.getByText('45 kg, aim for 10 reps')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onApply).toHaveBeenCalledOnce()
  })

  it('keeps one button for the name of an exercise, closed by its target or progress and open with its sets', () => {
    const exercise = { ...member('squat', 'Squat', 0, 4), group: undefined }
    const onOpen = vi.fn()
    const item = (open: boolean, done: number) => (
      <WorkoutExerciseLedgerItem exerciseClientId="squat" exerciseIndex={2} open={open} onOpen={onOpen} panelSetIndex={open ? done : -1}
        fallbackExercise={{ ...exercise, sets: exercise.sets.map((set, index) => ({ ...set, done: index < done })) }}
        hintDismissed hintKey="" suggestion={null} units="kg" drawnSetId={null} onAddSet={vi.fn()} onApplySuggestion={vi.fn()}
        onDismissSuggestion={vi.fn()} onRemoveExercise={vi.fn()} onRemoveSet={vi.fn()} onSelectSet={vi.fn()} onToggleSet={vi.fn()} />
    )
    const { rerender } = render(item(false, 0))
    const name = screen.getByRole('button')
    expect(name).toHaveTextContent('Squat4 × 8 · 70 kg')
    rerender(item(false, 2))
    expect(name).toHaveTextContent('Squat2 of 4 sets')
    name.focus()
    fireEvent.click(name)
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(2)

    rerender(item(true, 2))
    expect(screen.getByRole('heading', { name: 'Squat' })).toContainElement(name)
    expect(name).toHaveFocus()
    expect(name).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(name)
    expect(onOpen).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'More for Squat' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Edit set/ })).toHaveLength(4)
  })

  it('opens a closed pair on its first open set in round order', () => {
    const session: ActiveWorkout = { sessionId: 's', startedAt: 1, exercises: [member('leg-curl', 'Leg Curl', 1, 2), member('hip-abduction', 'Hip Abduction', 0, 2)] }
    const onOpen = vi.fn()
    render(<GroupBlock open={false} onOpen={onOpen} session={session} indices={[0, 1]} currentIndex={5} panelSet={-1} units="kg" userExercises={new Map()} drawnSetId={null}
      onSelect={vi.fn()} onToggle={vi.fn()} onRemove={vi.fn()} onRemoveSet={vi.fn()} onAddRound={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Superset: Leg Curl and Hip Abduction. Open' }))
    expect(onOpen).toHaveBeenCalledWith(1)
    expect(screen.queryByRole('region', { name: 'Superset' })).toBeNull()
  })

  it('names the time the rest takes beside one Shorten action, Change after a cut, and nothing once every set is logged', () => {
    const now = new Date(2026, 10, 26, 12).getTime()
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const open = (done: number): ActiveWorkout => ({ sessionId: 's', startedAt: now - 10 * 60_000, exercises: [{ ...member('leg-curl', 'Leg Curl', done, 3), group: undefined }] })
    const onOpen = vi.fn()
    const view = render(<SessionTimeLine session={open(1)} userExercises={new Map()} onOpen={onOpen} />)
    expect(document.querySelector('.time-control-value')).toHaveTextContent(/^~\d+ min left · 2 sets$/)
    const shorten = screen.getByRole('button', { name: 'Shorten' })
    expect(shorten).toHaveAttribute('aria-haspopup', 'dialog')
    fireEvent.click(shorten)
    expect(onOpen).toHaveBeenCalledTimes(1)

    const cut = { atMin: 10, leftMin: 15, estimateMin: 5, clock: false, count: 1, only: true, pace: 'cold' as const }
    view.rerender(<SessionTimeLine session={{ ...open(1), compression: { v: 1, budgetMin: null, mode: 'compressed', shortRest: false, estimateMin: 5, fullEstimateMin: 8, factor: 1, samples: 0, calibration: 'none', readiness: null, exercises: [], cut } }} userExercises={new Map()} onOpen={onOpen} />)
    expect(document.querySelector('.time-control-value')).toHaveTextContent(/^~\d+ min left · finish by \d/)
    expect(screen.getByRole('button', { name: 'Change' })).toBeInTheDocument()

    view.rerender(<SessionTimeLine session={open(3)} userExercises={new Map()} onOpen={onOpen} />)
    expect(document.querySelector('.time-control')).toBeNull()
    vi.restoreAllMocks()
  })
})
