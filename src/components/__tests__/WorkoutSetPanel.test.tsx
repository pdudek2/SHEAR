import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import WorkoutSetPanel from '../workout/WorkoutSetPanel'
import { setPanelLine, setPanelRestLabel } from '../../shared/workoutDisplay'

const handlers = () => ({
  onAdjustSet: vi.fn(),
  onUpdateSet: vi.fn(),
  onToggleSet: vi.fn(),
  onClearSelection: vi.fn(),
  onGoToExercise: vi.fn(),
  onFinish: vi.fn(),
})

const base = {
  exerciseIndex: 1,
  exerciseName: 'Bench Press',
  title: 'Bench Press · set 3 of 4',
  setIndex: 2,
  units: 'kg' as const,
  rest: null,
  backTo: 'Back to set 3',
  nextExercise: null,
  finishing: false,
}

describe('WorkoutSetPanel', () => {
  it('takes a decimal comma, keeps a half-typed value and follows the steppers', () => {
    const on = handlers()
    const { rerender } = render(<WorkoutSetPanel {...base} {...on} set={{ weight: '90', reps: '6', done: false }} />)
    const weight = screen.getByRole('spinbutton', { name: 'Weight, Bench Press, set 3, kg' })

    fireEvent.change(weight, { target: { value: '90,' } })
    expect(on.onUpdateSet).toHaveBeenLastCalledWith(1, 2, 'weight', '90.')
    rerender(<WorkoutSetPanel {...base} {...on} set={{ weight: '90.', reps: '6', done: false }} />)
    expect(weight).toHaveValue('90.')

    fireEvent.change(weight, { target: { value: '90,25kg' } })
    expect(on.onUpdateSet).toHaveBeenLastCalledWith(1, 2, 'weight', '90.25')

    rerender(<WorkoutSetPanel {...base} {...on} set={{ weight: '92.5', reps: '6', done: false }} />)
    expect(weight).toHaveValue('92.5')
  })

  it('refuses a keystroke past the input rule and drops focus when the set changes or is logged', () => {
    const on = handlers()
    const { rerender } = render(<WorkoutSetPanel {...base} {...on} set={{ clientId: 'a', weight: '86.25', reps: '6', done: false }} />)
    const weight = screen.getByRole('spinbutton', { name: 'Weight, Bench Press, set 3, kg' })
    fireEvent.change(weight, { target: { value: '8690.25' } })
    expect(on.onUpdateSet).not.toHaveBeenCalled()
    expect(weight).toHaveValue('86.25')

    weight.focus()
    const log = screen.getByRole('button', { name: 'Log set 3 for Bench Press' })
    fireEvent.click(log)
    expect(document.activeElement).not.toBe(weight)
    log.focus()
    fireEvent.click(log)
    expect(document.activeElement).toBe(log)

    screen.getByRole('spinbutton', { name: 'Reps, Bench Press, set 3' }).focus()
    rerender(<WorkoutSetPanel {...base} {...on} setIndex={3} set={{ clientId: 'b', weight: '86.25', reps: '6', done: false }} />)
    expect(document.activeElement).toBe(document.body)
  })

  it('edits a done set without logging it and returns to the open set', () => {
    const on = handlers()
    const { rerender } = render(<WorkoutSetPanel {...base} {...on} title="Bench Press · editing set 1" setIndex={0} set={{ weight: '80', reps: '6', done: true }} />)

    expect(screen.getByText('Bench Press · editing set 1')).toBeInTheDocument()
    expect(setPanelRestLabel({ done: true }, 0)).toBe('Editing set 1')
    expect(setPanelRestLabel({ done: false }, 1)).toBe('Rest')
    expect(setPanelRestLabel(null, -1)).toBe('Rest')
    expect([false, true].map((done) => setPanelLine({ done }, 1, 'Bench Press', null, false))).toEqual([null, 'Editing set 2'])
    expect([false, true].map((done) => setPanelLine({ done }, 1, 'Bench Press', null, true))).toEqual(['Bench Press · set 2', 'Bench Press · editing set 2'])
    expect([false, true].map((done) => setPanelLine({ done }, 1, 'Leg Curl', 'B', false))).toEqual(['B · Leg Curl', 'B · Leg Curl · editing'])
    expect(setPanelLine({ done: false }, 1, 'Leg Curl', 'B', true)).toBe('B · Leg Curl · round 2')
    expect(setPanelLine(null, -1, 'Leg Curl', 'B', true)).toBe('All sets done')
    expect(setPanelLine(null, -1, 'Leg Curl', 'B', true, true)).toBe('Exercise complete')
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Weight, Bench Press, set 1, kg' }), { target: { value: '82.5' } })
    expect(on.onUpdateSet).toHaveBeenCalledWith(1, 0, 'weight', '82.5')
    expect(screen.queryByRole('button', { name: /Log set/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back to set 3' }))
    expect(on.onClearSelection).toHaveBeenCalled()

    rerender(<WorkoutSetPanel {...base} {...on} backTo={null} setIndex={0} set={{ weight: '80', reps: '6', done: true }} />)
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument()
  })

  it('logs the current set and steps its weight and reps', () => {
    const on = handlers()
    render(<WorkoutSetPanel {...base} {...on} set={{ weight: '80', reps: '6', done: false }} />)

    expect(screen.getByText('Bench Press · set 3 of 4')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Log set 3 for Bench Press' }))
    expect(on.onToggleSet).toHaveBeenCalledWith(1, 2)

    fireEvent.click(screen.getByRole('button', { name: 'Adjust weight by 2.5' }))
    expect(on.onAdjustSet).toHaveBeenLastCalledWith(1, 2, 'weight', 2.5)
    fireEvent.click(screen.getByRole('button', { name: 'Adjust weight by -2.5' }))
    expect(on.onAdjustSet).toHaveBeenLastCalledWith(1, 2, 'weight', -2.5)
    fireEvent.click(screen.getByRole('button', { name: 'Adjust reps by 1' }))
    expect(on.onAdjustSet).toHaveBeenLastCalledWith(1, 2, 'reps', 1)
    fireEvent.click(screen.getByRole('button', { name: 'Adjust reps by -1' }))
    expect(on.onAdjustSet).toHaveBeenLastCalledWith(1, 2, 'reps', -1)
  })

  it('shows pounds in the input while sending kilograms back to the workout store boundary', () => {
    const on = handlers()
    render(<WorkoutSetPanel {...base} {...on} units="lbs" set={{ weight: '60', reps: '6', done: false }} />)

    const weightInput = screen.getByRole('spinbutton', { name: 'Weight, Bench Press, set 3, lbs' })
    expect(weightInput).toHaveValue('132.3')
    fireEvent.change(weightInput, { target: { value: '100' } })
    expect(on.onUpdateSet).toHaveBeenCalledWith(1, 2, 'weight', '45.3592')

    const repsInput = screen.getByRole('spinbutton', { name: 'Reps, Bench Press, set 3' })
    expect(repsInput).toHaveValue(6)
    fireEvent.change(repsInput, { target: { value: '8' } })
    expect(on.onUpdateSet).toHaveBeenCalledWith(1, 2, 'reps', '8')

    fireEvent.click(screen.getByRole('button', { name: 'Adjust weight by 5' }))
    expect(on.onAdjustSet).toHaveBeenCalledWith(1, 2, 'weight', 5 / 2.2046226218)
  })

  it('keeps the entered kilogram precision', () => {
    render(<WorkoutSetPanel {...base} {...handlers()} set={{ weight: '82.25', reps: '6', done: false }} />)

    expect(screen.getByRole('spinbutton', { name: 'Weight, Bench Press, set 3, kg' })).toHaveValue('82.25')
  })

  it('offers the next exercise when this one is done', () => {
    const on = handlers()
    render(<WorkoutSetPanel {...base} {...on} set={null} nextExercise={{ index: 3, name: 'Row' }} />)

    fireEvent.click(screen.getByRole('button', { name: 'Go to Row' }))
    expect(on.onGoToExercise).toHaveBeenCalledWith(3)
  })

  it('offers Finish when every set is done', () => {
    const on = handlers()
    render(<WorkoutSetPanel {...base} {...on} set={null} />)

    fireEvent.click(screen.getByRole('button', { name: 'Finish workout' }))
    expect(on.onFinish).toHaveBeenCalled()
  })
})
