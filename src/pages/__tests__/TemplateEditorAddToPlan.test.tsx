import { createElement, type ReactNode } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import TemplateEditorPage from '../TemplateEditorPage'

const mocks = vi.hoisted(() => ({ getTemplate: vi.fn() }))

vi.mock('../../store/profileStore', () => ({ useProfileStore: () => ({ profile: { units: 'kg' } }) }))
vi.mock('../../store/authStore', () => {
  const state = { user: { uid: 'user-1' } }
  return { useAuthStore: Object.assign(() => state, { getState: () => state }) }
})
vi.mock('../../lib/userExercisesService', () => ({ getUserExercises: async () => [], createUserExercise: vi.fn() }))
vi.mock('../../lib/templateService', () => ({ createTemplate: vi.fn(), getTemplate: mocks.getTemplate, updateTemplate: vi.fn() }))
vi.mock('../../components/ExercisePicker', () => ({ default: () => null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('framer-motion', () => ({
  useReducedMotion: () => true,
  useIsPresent: () => true,
  useMotionValue: () => ({ get: () => 0, set: () => undefined, jump: () => undefined, stop: () => undefined }),
  useTransform: () => undefined,
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
  motion: new Proxy({}, {
    get: (made: Record<string, unknown>, tag: string | symbol) => {
      if (typeof tag !== 'string') return undefined
      return made[tag] ??= ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
        for (const key of ['initial', 'animate', 'exit', 'transition', 'whileTap']) delete props[key]
        return createElement(tag, props, children)
      }
    },
  }),
}))

const row = (exerciseId: string, name: string) => ({ exerciseId, exerciseSource: 'global' as const, name, sets: 3, targetReps: 10, targetWeight: 0 })
const PLAN = {
  id: 'ppl',
  userId: 'user-1',
  name: 'Push Pull Legs',
  createdAt: 1,
  updatedAt: 1,
  editBaseline: 'base',
  days: [
    { id: 'push', name: 'Push', exercises: [row('bench-press', 'Bench Press')] },
    { id: 'legs', name: 'Legs', exercises: [row('squat', 'Squat'), row('hip-thrust', 'Hip Thrust')] },
  ],
}
const HIP_THRUST = { exerciseId: 'hip-thrust', name: 'Hip Thrust', source: 'global' }
const BULGARIAN = { exerciseId: 'bulgarian-split-squat', name: 'Bulgarian Split Squat', source: 'global' }

function renderEditor(addExercise: object) {
  const router = createMemoryRouter([
    { path: '/templates/:id/edit', element: <TemplateEditorPage /> },
    { path: '/templates', element: <p>Plans list</p> },
  ], { initialEntries: [{ pathname: '/templates/ppl/edit', state: { addExercise } }] })
  render(<RouterProvider router={router} />)
  return router
}

const tab = (name: RegExp) => screen.getByRole('tab', { name })
const rowNames = () => Array.from(document.querySelectorAll('.pe-lift b'), (node) => node.textContent)

describe('TemplateEditorPage opened by Add to plan', () => {
  let replaceState: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    vi.mocked(toast.error).mockReset()
    vi.mocked(toast.message).mockReset()
    mocks.getTemplate.mockReset()
    mocks.getTemplate.mockResolvedValue(PLAN)
    replaceState = vi.spyOn(window.history, 'replaceState')
  })
  afterEach(() => replaceState.mockRestore())

  it.each(['immediately', 'later', 'after retry'])('adds the exercise to the chosen day once, unsaved, and still guards leaving when the plan loads %s', async (timing) => {
    let resolve: (plan: typeof PLAN) => void = () => undefined
    if (timing === 'later') mocks.getTemplate.mockReturnValue(new Promise((done) => { resolve = done }))
    if (timing === 'after retry') mocks.getTemplate.mockRejectedValueOnce(new Error('offline'))
    const router = renderEditor({ ...BULGARIAN, dayId: 'legs' })
    if (timing === 'after retry') {
      const error = await screen.findByRole('alert')
      expect(router.state.location.pathname).toBe('/templates/ppl/edit')
      expect(screen.queryByTestId('template-save-dock')).not.toBeInTheDocument()
      expect(replaceState).not.toHaveBeenCalled()
      fireEvent.click(within(error).getByRole('button', { name: 'Try again' }))
    }
    if (timing === 'later') await act(async () => resolve(PLAN))

    expect(await screen.findByText('Bulgarian Split Squat')).toBeInTheDocument()
    expect(tab(/^Day 2: Legs/)).toHaveAttribute('aria-selected', 'true')
    expect(rowNames()).toEqual(['Squat', 'Hip Thrust', 'Bulgarian Split Squat'])
    expect(screen.getByTestId('template-save-dock')).toHaveAttribute('data-state', 'dirty')
    expect(replaceState).toHaveBeenCalledTimes(1)
    expect(replaceState.mock.calls[0]![0]).toMatchObject({ usr: null })

    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Push Pull Legs 2' } })
    expect(rowNames()).toEqual(['Squat', 'Hip Thrust', 'Bulgarian Split Squat'])
    expect(replaceState).toHaveBeenCalledTimes(1)

    await act(() => router.navigate('/templates'))
    expect(screen.getByRole('dialog', { name: 'Leave editor?' })).toBeInTheDocument()
    expect(screen.queryByText('Plans list')).not.toBeInTheDocument()
  })

  it('does not expose the previous plan when opening the next one fails', async () => {
    const router = renderEditor({ ...HIP_THRUST, dayId: 'legs' })
    expect(await screen.findByDisplayValue(PLAN.name)).toBeInTheDocument()
    mocks.getTemplate.mockRejectedValueOnce(new Error('offline'))
    await act(() => router.navigate('/templates/other/edit'))
    expect(screen.queryByDisplayValue(PLAN.name)).not.toBeInTheDocument()
    expect(screen.queryByTestId('template-save-dock')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back to plans' }))
    expect(await screen.findByText('Plans list')).toBeInTheDocument()
  })

  it('adds nothing when the day already holds the exercise, and says so', async () => {
    renderEditor({ ...HIP_THRUST, dayId: 'legs' })

    expect(await screen.findByText('Hip Thrust')).toBeInTheDocument()
    expect(tab(/^Day 2: Legs/)).toHaveAttribute('aria-selected', 'true')
    expect(rowNames()).toEqual(['Squat', 'Hip Thrust'])
    expect(toast.message).toHaveBeenCalledWith('These exercises are already in this day.')
    expect(document.querySelector('[data-testid="template-save-dock"][data-state="dirty"]')).toBeNull()
  })

  it('adds nothing to a day the plan no longer has', async () => {
    renderEditor({ ...BULGARIAN, dayId: 'gone' })

    expect(await screen.findByText('Bench Press')).toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledWith('That day is no longer in this plan.')
    expect(screen.queryByText('Bulgarian Split Squat')).not.toBeInTheDocument()
    expect(document.querySelector('[data-testid="template-save-dock"][data-state="dirty"]')).toBeNull()
  })
})
