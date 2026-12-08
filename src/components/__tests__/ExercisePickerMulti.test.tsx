import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import ExercisePicker from '../ExercisePicker'
import type { Exercise } from '../../data/exercises'
import type { UserExerciseInput } from '../../lib/userExercisesService'

// Stands for a page that failed to load: the way back must not depend on it.
vi.mock('../../pages/ExerciseDetailPage', () => ({
  ExerciseDetail: ({ id }: { id: string }) => <section aria-label="Exercise page"><h2>{id}</h2><p>Could not load exercise</p></section>,
}))

describe('ExercisePicker with several picks', () => {
  it('ticks exercises across categories, opens one and comes back with them kept, and adds them in tap order', async () => {
    const onSelectMany = vi.fn()
    render(
      <ExercisePicker
        open
        onSelect={() => undefined}
        onSelectMany={onSelectMany}
        onClose={() => undefined}
        userExercisesState={{ status: 'success', data: [] }}
        onRetryUserExercises={() => undefined}
      />,
    )
    const dialog = screen.getByRole('dialog', { name: 'Add exercises' })
    expect(screen.queryByRole('button', { name: /^Add \d/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: /^Pull-up/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Legs' }))
    fireEvent.click(screen.getByRole('button', { name: /^Squat/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: /^Barbell Row/ }))
    expect(screen.getByRole('button', { name: /^Pull-up/ })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: /^Pull-up/ }))
    expect(screen.getByRole('button', { name: /^Barbell Row/ })).toHaveTextContent('Barbell · Back, Biceps')

    // The exercise opens inside the sheet and its Back returns to the same search, filter and ticks.
    fireEvent.change(screen.getByRole('textbox', { name: 'Search exercises' }), { target: { value: 'row' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open exercise Barbell Row' }))
    const page = await screen.findByRole('region', { name: 'Exercise page' })
    expect(within(page).getByRole('heading', { name: 'barbell-row' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add 2 exercises' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('textbox', { name: 'Search exercises' })).toHaveValue('row')
    expect(screen.getByRole('button', { name: 'Back', pressed: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Barbell Row/ })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 exercises' }))
    expect(onSelectMany).toHaveBeenCalledWith([
      expect.objectContaining({ exerciseId: 'squat', source: 'global' }),
      expect.objectContaining({ exerciseId: 'barbell-row', source: 'global' }),
    ])
    // A sheet reopened during its exit animation keeps its state, so the picks are cleared with the add.
    expect(dialog).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Add \d/ })).not.toBeInTheDocument()
  })

  it('creates a missing exercise from the typed name and comes back with it chosen', async () => {
    const onSelect = vi.fn()
    const onSelectMany = vi.fn()
    const created: UserExerciseInput[] = []
    function Harness({ many }: { many: boolean }) {
      const [mine, setMine] = useState<Exercise[]>([])
      return (
        <ExercisePicker
          open
          onSelect={onSelect}
          onSelectMany={many ? onSelectMany : undefined}
          onClose={() => undefined}
          userExercisesState={{ status: 'success', data: mine }}
          onRetryUserExercises={() => undefined}
          onCreate={async (input) => {
            created.push(input)
            const exercise = { id: `own-${created.length}`, ...input } as Exercise
            setMine((current) => [exercise, ...current])
            return exercise
          }}
        />
      )
    }

    const view = render(<Harness many={false} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search exercises' }), { target: { value: ' Zercher squat ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create “Zercher squat”' }))
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Zercher squat')
    fireEvent.click(screen.getByRole('button', { name: /^(Add|Save)/ }))
    await vi.waitFor(() => expect(onSelect).toHaveBeenCalledWith('own-1', 'Zercher squat', 'user'))
    expect(created[0]).toMatchObject({ name: 'Zercher squat', equipment: 'barbell' })
    view.unmount()

    render(<Harness many />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search exercises' }), { target: { value: 'Jefferson curl' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create “Jefferson curl”' }))
    fireEvent.click(screen.getByRole('button', { name: /^(Add|Save)/ }))
    expect(await screen.findByRole('button', { name: /^Jefferson curl/ })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 exercise' }))
    expect(onSelectMany).toHaveBeenCalledWith([expect.objectContaining({ exerciseId: 'own-2', source: 'user' })])
  })
})
