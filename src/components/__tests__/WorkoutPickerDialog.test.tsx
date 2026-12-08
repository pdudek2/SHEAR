import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import WorkoutPickerDialog from '../WorkoutPickerDialog'
import type { WorkoutTemplate } from '../../lib/templateService'

const row = (name: string) => ({ exerciseId: name, exerciseSource: 'global' as const, name, sets: 3, targetReps: 8, targetWeight: 50 })
const plan = (id: string, name: string, days: [string, string[]][]): WorkoutTemplate => ({
  id, userId: 'u', name, createdAt: 1, updatedAt: 1,
  days: days.map(([day, exercises], index) => ({ id: `day-${index + 1}`, name: day, exercises: exercises.map(row) })),
})

it('a row tap chooses the day at once, with Empty workout first, the current one marked, an empty day off and Close choosing nothing', () => {
  const on = { onChoose: vi.fn(), onCancel: vi.fn(), onEdit: vi.fn(), onEmpty: vi.fn() }
  render(
    <WorkoutPickerDialog
      templates={[plan('split', 'Upper / Lower', [['Upper A', ['Bench Press']], ['Lower A', ['Squat']], ['Rest', []]]), plan('solo', 'Plan siłowy', [['Dzień 1', ['Squat']]])]}
      selected={{ templateId: 'split', dayIndex: 0 }}
      {...on}
    />,
  )
  const picker = screen.getByRole('dialog', { name: 'Choose a workout' })
  const rows = within(picker).getAllByRole('button').filter((button) => button.classList.contains('workout-picker-day'))
  expect(rows[0]).toHaveAccessibleName('Empty workout')
  fireEvent.click(rows[0]!)
  expect(on.onEmpty).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Select Upper A from plan Upper / Lower' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Select Lower A from plan Upper / Lower' })).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByRole('button', { name: 'Rest from plan Upper / Lower, no exercises' })).toBeDisabled()
  expect(picker).not.toHaveTextContent('Dzień 1')
  expect(screen.queryByRole('button', { name: /^Choose/ })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Close workout picker' }))
  expect(on.onCancel).toHaveBeenCalledTimes(1)
  expect(on.onChoose).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Select Plan siłowy' }))
  expect(on.onChoose).toHaveBeenCalledTimes(1)
  expect(on.onChoose).toHaveBeenCalledWith({ templateId: 'solo', dayIndex: 0 })
})
