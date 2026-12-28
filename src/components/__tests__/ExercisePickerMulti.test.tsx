import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ExercisePicker from '../ExercisePicker'
import type { Exercise } from '../../data/exercises'
import type { UserExerciseInput } from '../../lib/userExercisesService'

// Framer takes requestAnimationFrame when it loads. From here on a panel moves only in `settle`.
vi.hoisted(() => { vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] }) })
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(2000) })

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

  describe('closing', () => {
    let errors: ReturnType<typeof vi.spyOn>
    beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => undefined) })
    afterEach(() => { errors.mockRestore() })
    const panels = () => screen.queryAllByRole('dialog', { hidden: true })
    const tap = (name: string) => act(async () => { fireEvent.click(within(screen.queryByRole('dialog') ?? document.body).getByRole('button', { name })) })
    const search = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Search exercises' }), { target: { value } })
    function Harness({ many }: { many?: boolean }) {
      const [open, setOpen] = useState(false)
      const [mine, setMine] = useState<Exercise[]>([])
      const close = () => setOpen(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open</button>
          <ExercisePicker
            open={open}
            onSelect={close}
            onSelectMany={many ? close : undefined}
            onClose={close}
            userExercisesState={{ status: 'success', data: mine }}
            onRetryUserExercises={() => undefined}
            onCreate={async (input) => {
              const exercise = { id: 'own', ...input } as Exercise
              setMine([exercise])
              return exercise
            }}
          />
        </>
      )
    }
    async function expectGone() {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(document.body.style.overflow).toBe('')
      await settle()
      expect(panels()).toEqual([])
      expect(errors).not.toHaveBeenCalled()
    }

    it('takes away the list once and opens it again empty', async () => {
      render(<Harness />)
      await tap('Open')
      const sheet = screen.getByRole('dialog', { name: 'Add exercise' })
      await settle()
      search('Sled push')
      await tap('Close')
      expect(panels()).toEqual([sheet])
      await expectGone()
      await tap('Open')
      expect(screen.getByRole('textbox', { name: 'Search exercises' })).toHaveValue('')
    })

    it('after a new exercise shows no list again, even before the first one has left', async () => {
      render(<Harness />)
      await tap('Open')
      const sheet = screen.getByRole('dialog', { name: 'Add exercise' })
      search('Sled push')
      await tap('Create “Sled push”')
      const form = screen.getByRole('dialog', { name: 'Add custom exercise' })
      await tap('Add exercise')
      expect(panels()).toEqual([sheet, form])
      // Opened again on its way out, it is that same list.
      await tap('Open')
      expect(screen.getByRole('dialog')).toBe(sheet)
      expect(panels()).toEqual([sheet, form])
      await settle()
      expect(panels()).toEqual([sheet])
      await tap('Close')
      expect(panels()).toEqual([sheet])
      await expectGone()
    })

    it('leaves one list after the form was closed, reopened and saved and the exercise was looked at', async () => {
      render(<Harness many />)
      await tap('Open')
      search('Sled push')
      for (const name of ['Create “Sled push”', 'Close form', 'Create “Sled push”', 'Add exercise', 'Open exercise Sled push', 'Back']) {
        await settle()
        await tap(name)
      }
      const sheet = screen.getByRole('dialog', { name: 'Add exercises' })
      await tap('Add 1 exercise')
      expect(panels()).toEqual([sheet])
      await expectGone()
    })
  })
})
