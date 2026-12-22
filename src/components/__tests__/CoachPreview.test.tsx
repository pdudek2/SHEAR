import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import CoachPreview from '../CoachPreview'

vi.mock('../../lib/userExercisesService', () => ({ getUserExercises: async () => [] }))
vi.mock('../../lib/templateService', () => ({ createTemplate: vi.fn() }))

it('keeps rapid Coach exercise picks and removals in order within one render', async () => {
  const plan = { name: 'Strength', summary: 'Weekly plan', days: [{ name: 'Upper', exercises: [] }] }
  render(<MemoryRouter><CoachPreview initial={plan} uid="user-1" units="kg" onBusy={vi.fn()} close={vi.fn()} context={null}/></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: 'Edit plan' }))
  fireEvent.click(screen.getByRole('button', { name: 'Add exercise' }))
  const sheet = within(await screen.findByRole('dialog'))
  const options = sheet.getAllByRole('button', { pressed: false })
  act(() => { options[0].click(); options[1].click(); options[2].click(); options[1].click() })
  expect(options.slice(0, 3).map(button => button.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'true'])
  fireEvent.click(sheet.getByRole('button', { name: 'Add 2' }))
  expect(screen.getByText(/2 exercises · 6 sets/)).toBeInTheDocument()
})
