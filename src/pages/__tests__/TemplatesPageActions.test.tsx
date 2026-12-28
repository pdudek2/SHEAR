import { createElement, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TemplateWorkoutLaunch } from '../../hooks/useTemplateWorkoutLaunch'
import type { WorkoutTemplate } from '../../lib/templateService'
import { useDashboardStore } from '../../store/dashboardStore'
import TemplatesPage from '../TemplatesPage'

const templates: WorkoutTemplate[] = [
  {
    id: 'template-a',
    userId: 'user-1',
    name: 'Plan A',
    createdAt: 1,
    updatedAt: 2,
    days: [
      {
        name: 'Day A',
        exercises: [{
          exerciseId: 'squat',
          exerciseSource: 'global',
          name: 'Squat',
          sets: 3,
          targetReps: 5,
          targetWeight: 100,
        }],
      },
      {
        name: 'Day A2',
        exercises: [{
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: 3,
          targetReps: 8,
          targetWeight: 80,
        }],
      },
    ],
  },
  {
    id: 'template-b',
    userId: 'user-1',
    name: 'Plan B',
    createdAt: 1,
    updatedAt: 2,
    days: [{ name: 'Day B', exercises: [] }],
  },
]

vi.mock('../../lib/workoutService', () => ({ getRecentWorkouts: async () => [] }))
vi.mock('../../hooks/useUserExercises', () => ({ useUserExercises: () => ({ exercises: [] }) }))
vi.mock('../../store/profileStore', () => ({ useProfileStore: () => ({ profile: { units: 'kg', activePlan: { templateId: 'template-a', dayId: null, setAt: 1 } }, refreshActivePlan: mocks.refresh }) }))

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  getTemplates: vi.fn(),
  deleteTemplate: vi.fn(),
  navigate: vi.fn(),
  requestTemplateLaunch: vi.fn(),
  confirmTemplateLaunch: vi.fn(),
  cancelTemplateLaunch: vi.fn(),
  retryTemplateLaunch: vi.fn(),
  dismissTemplateLaunchError: vi.fn(),
  launchState: {} as TemplateWorkoutLaunch,
  user: { uid: 'user-1' },
}))

vi.mock('../../store/authStore', () => ({
  useAuthStore: Object.assign(
    () => ({ user: mocks.user }),
    { getState: () => ({ user: mocks.user }) },
  ),
}))
vi.mock('../../lib/templateService', () => ({
  getTemplates: mocks.getTemplates,
  deleteTemplate: mocks.deleteTemplate,
}))
vi.mock('../../hooks/useTemplateWorkoutLaunch', () => ({
  useTemplateWorkoutLaunch: () => mocks.launchState,
}))
vi.mock('../../components/ConfirmDialog', () => ({
  default: ({ onConfirm, onCancel }: { onConfirm: () => void, onCancel: () => void }) => (
    <div>
      <button type="button" onClick={onConfirm}>Potwierdź usunięcie</button>
      <button type="button" onClick={onCancel}>Cancel usunięcie</button>
    </div>
  ),
}))
vi.mock('../../components/TemplateLaunchConfirmDialog', () => ({ default: () => null }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    Link: ({ to, children, ...props }: { to: string; children?: ReactNode } & Record<string, unknown>) => (
      <a href={to} {...props}>{children}</a>
    ),
    useNavigate: () => mocks.navigate,
  }
})
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('framer-motion', () => {
  // One component per tag: a fresh function per access would remount every motion subtree on each render.
  const components = new Map<string, (props: { children?: ReactNode } & Record<string, unknown>) => ReactNode>()
  return {
    useReducedMotion: () => true,
    useDragControls: () => ({ start: () => undefined }),
    useIsPresent: () => true,
    AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
    motion: new Proxy({}, {
      get: (_target, tag: string | symbol) => {
        if (typeof tag !== 'string') return undefined
        if (!components.has(tag)) components.set(tag, ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
          for (const key of ['initial', 'animate', 'exit', 'transition', 'whileTap', 'drag', 'dragControls', 'dragListener', 'dragConstraints', 'dragElastic', 'dragMomentum', 'onDragEnd']) delete props[key]
          return createElement(tag, props, children)
        })
        return components.get(tag)
      },
    }),
  }
})

// Plan delete lives in the ⋯ sheet beside the edit pencil.
function clickDeletePlan(name: string) {
  fireEvent.click(within(cardFor(name)).getByRole('button', { name: `More actions for plan ${name}` }))
  fireEvent.click(screen.getByRole('button', { name: `Delete plan ${name}` }))
}

function idleLaunchState(): TemplateWorkoutLaunch {
  return {
    pendingLaunch: null,
    launchOperation: null,
    launchingTemplateId: null,
    requestTemplateLaunch: mocks.requestTemplateLaunch,
    confirmTemplateLaunch: mocks.confirmTemplateLaunch,
    cancelTemplateLaunch: mocks.cancelTemplateLaunch,
    retryTemplateLaunch: mocks.retryTemplateLaunch,
    dismissTemplateLaunchError: mocks.dismissTemplateLaunchError,
  }
}

async function renderPage() {
  render(<TemplatesPage />)
  await screen.findByRole('heading', { name: 'Plan A' })
}

function cardFor(name: string): HTMLElement {
  const card = screen.getByRole('heading', { name }).closest('article')
  if (!card) throw new Error(`Missing card for ${name}`)
  return card
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

describe('TemplatesPage launch actions', () => {
  beforeEach(() => {
    useDashboardStore.getState().clearSnapshot()
    mocks.getTemplates.mockReset()
    mocks.getTemplates.mockResolvedValue(templates)
    mocks.deleteTemplate.mockReset()
    mocks.navigate.mockReset()
    mocks.requestTemplateLaunch.mockReset()
    mocks.confirmTemplateLaunch.mockReset()
    mocks.cancelTemplateLaunch.mockReset()
    mocks.retryTemplateLaunch.mockReset()
    mocks.dismissTemplateLaunchError.mockReset()
    mocks.launchState = idleLaunchState()
  })

  it('renders one complete canonical row and launch action for every day', async () => {
    await renderPage()

    const planACard = cardFor('Plan A')
    expect(within(planACard).getAllByRole('button', {
      name: /Open Day A2? in Plan A/,
    })).toHaveLength(2)
    expect(within(cardFor('Plan B')).queryByRole('button', {
      name: 'Start Plan B',
    })).not.toBeInTheDocument()
    expect(within(cardFor('Plan B')).getByText('No exercises')).toBeInTheDocument()
    // A one-day plan shows only its plan name and no day row: its count stands once, under the name.
    expect(within(cardFor('Plan B')).queryByTestId('template-day-detail-template-b-0')).not.toBeInTheDocument()
    expect(within(cardFor('Plan B')).queryByText('Day B')).not.toBeInTheDocument()
    expect(within(cardFor('Plan B')).queryByText(/^1 day ·/)).not.toBeInTheDocument()
    expect(within(planACard).getByText(/^2 days ·/)).toBeInTheDocument()
    expect(within(cardFor('Plan B')).getByRole('button', {
      name: 'Edit Plan B to add exercises',
    })).toBeInTheDocument()
    expect(within(planACard).queryByRole('button', { name: 'Start plan Plan A' }))
      .not.toBeInTheDocument()

    const secondDayRow = within(planACard)
      .getByTestId('template-day-detail-template-a-1')

    expect(secondDayRow).toHaveTextContent('Day A2')
    expect(secondDayRow).toHaveTextContent('1 exercise')
  })

  it('launches the selected day with its exact template, index and request key', async () => {
    await renderPage()

    fireEvent.click(within(cardFor('Plan A')).getByRole('button', {
      name: 'Open Day A2 in Plan A',
    }))

    expect(mocks.requestTemplateLaunch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Start workout' }))
    expect(mocks.requestTemplateLaunch).toHaveBeenCalledTimes(1)
    expect(mocks.requestTemplateLaunch).toHaveBeenCalledWith(
      templates[0],
      1,
      'templates:template-a:detail:1',
    )
  })

  it('starts a one-day plan from its card, which stays one row while it starts', async () => {
    const solo: WorkoutTemplate = { ...templates[0]!, id: 'solo', name: 'Solo', days: [templates[0]!.days[0]!] }
    mocks.getTemplates.mockResolvedValue([solo])
    const view = render(<TemplatesPage />)
    const start = await screen.findByRole('button', { name: 'Open Solo' })
    expect(within(cardFor('Solo')).getByText('1 exercise')).toBeInTheDocument()
    expect(screen.queryByTestId('template-day-detail-solo-0')).not.toBeInTheDocument()

    fireEvent.click(start)
    fireEvent.click(screen.getByRole('button', { name: 'Start workout' }))
    expect(mocks.requestTemplateLaunch).toHaveBeenCalledWith(solo, 0, 'templates:solo:detail:0')

    mocks.launchState = {
      ...idleLaunchState(),
      launchOperation: { target: { template: solo, dayIndex: 0, requestKey: 'templates:solo:detail:0' }, replaces: null, status: 'pending', errorMessage: null },
      launchingTemplateId: 'solo',
    }
    view.rerender(<TemplatesPage />)
    const busy = screen.getByRole('button', { name: 'Open Solo' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy).toHaveTextContent(/^Solo$/)
  })

  it('shows pending copy only on the exact day control', async () => {
    mocks.launchState = {
      ...idleLaunchState(),
      launchOperation: {
        target: {
          template: templates[0],
          dayIndex: 0,
          requestKey: 'templates:template-a:detail:0',
        },
        replaces: null,
        status: 'pending',
        errorMessage: null,
      },
      launchingTemplateId: 'template-a',
    }

    await renderPage()

    const card = cardFor('Plan A')
    expect(within(card).getByTestId('template-day-detail-template-a-0'))
      .toHaveTextContent('Starting…')
    expect(within(card).getByTestId('template-day-detail-template-a-1'))
      .not.toHaveTextContent('Starting…')
    expect(cardFor('Plan B')).not.toHaveTextContent('Starting…')
  })

  it('marks the card busy and disables every launch action while one launch is pending', async () => {
    mocks.launchState = {
      ...idleLaunchState(),
      launchOperation: {
        target: {
          template: templates[0],
          dayIndex: 0,
          requestKey: 'templates:template-a:detail:0',
        },
        replaces: null,
        status: 'pending',
        errorMessage: null,
      },
      launchingTemplateId: 'template-a',
    }

    await renderPage()

    const card = cardFor('Plan A')
    expect(card).toHaveAttribute('aria-busy', 'true')
    expect(within(card).getByTestId('template-day-detail-template-a-0'))
      .toHaveTextContent('Starting…')
    expect(within(card).getByTestId('template-day-detail-template-a-1'))
      .not.toHaveTextContent('Starting…')
    screen.getAllByRole('button', { name: /Open Day/ }).forEach((button) => {
      expect(button).toBeDisabled()
    })
  })

  it('renders the retryable error in the matching card and wires retry and dismiss', async () => {
    mocks.launchState = {
      ...idleLaunchState(),
      launchOperation: {
        target: {
          template: templates[0],
          dayIndex: 0,
          requestKey: 'templates:template-a:detail:0',
        },
        replaces: { session: { sessionId: 'active-session', startedAt: 1, exercises: [] }, sessionRevision: 'revision-1' },
        status: 'error',
        errorMessage: 'Could not start the plan.',
      },
    }

    await renderPage()

    const matchingCard = cardFor('Plan A')
    const otherCard = cardFor('Plan B')
    const alert = within(matchingCard).getByRole('alert')
    expect(alert).toHaveTextContent('Could not start the plan.')
    expect(otherCard).not.toContainElement(alert)
    expect(matchingCard).toHaveAttribute('aria-describedby', alert.id)
    expect(within(matchingCard).getByTestId('template-day-detail-template-a-0'))
      .toHaveAttribute('aria-describedby', alert.id)
    expect(within(matchingCard).getByTestId('template-day-detail-template-a-1'))
      .toHaveAttribute('aria-describedby', alert.id)
    expect(within(otherCard).getByRole('button', { name: 'Edit Plan B to add exercises' }))
      .not.toHaveAttribute('aria-describedby')

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    fireEvent.click(within(alert).getByRole('button', { name: 'Close' }))

    await waitFor(() => {
      expect(mocks.retryTemplateLaunch).toHaveBeenCalledTimes(1)
      expect(mocks.dismissTemplateLaunchError).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps a failed deletion attached to its plan until retry succeeds', async () => {
    const firstDelete = deferred<void>()
    const retryDelete = deferred<void>()
    mocks.deleteTemplate
      .mockReturnValueOnce(firstDelete.promise)
      .mockReturnValueOnce(retryDelete.promise)

    await renderPage()

    clickDeletePlan('Plan A')
    fireEvent.click(screen.getByRole('button', { name: 'Potwierdź usunięcie' }))

    const pending = within(cardFor('Plan A')).getByRole('status')
    expect(pending).toHaveTextContent('Deleting plan…')
    expect(cardFor('Plan A')).toBeInTheDocument()
    expect(within(cardFor('Plan B')).getByRole('button', { name: 'Edit Plan B to add exercises' }))
      .toBeEnabled()

    firstDelete.reject(new Error('offline'))
    await act(async () => {
      await firstDelete.promise.catch(() => undefined)
    })

    const alert = await within(cardFor('Plan A')).findByRole('alert')
    expect(alert).toHaveTextContent('Could not delete the plan.')
    expect(cardFor('Plan A')).toBeInTheDocument()

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))

    expect(within(cardFor('Plan A')).getByRole('status')).toHaveTextContent('Deleting plan…')
    expect(cardFor('Plan A')).toBeInTheDocument()

    retryDelete.resolve()
    await act(async () => {
      await retryDelete.promise
    })

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Plan A' })).not.toBeInTheDocument()
    })
    expect(cardFor('Plan B')).toBeInTheDocument()
  })

  it('shows the changed plan after a retry and requires a fresh confirmation', async () => {
    mocks.deleteTemplate.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...templates[0], name: 'Updated plan' })
    await renderPage()
    clickDeletePlan('Plan A')
    fireEvent.click(screen.getByRole('button', { name: 'Potwierdź usunięcie' }))
    const alert = await within(cardFor('Plan A')).findByRole('alert')
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))

    await screen.findByRole('heading', { name: 'Updated plan' })
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    clickDeletePlan('Updated plan')
    expect(screen.getByRole('button', { name: 'Potwierdź usunięcie' })).toBeInTheDocument()
  })

  it('keeps the pending delete owner when another plan delete is attempted', async () => {
    const firstDelete = deferred<void>()
    mocks.deleteTemplate
      .mockReturnValueOnce(firstDelete.promise)
      .mockResolvedValueOnce(undefined)

    await renderPage()

    clickDeletePlan('Plan A')
    fireEvent.click(screen.getByRole('button', { name: 'Potwierdź usunięcie' }))

    const planBDelete = within(cardFor('Plan B')).getByRole('button', { name: 'More actions for plan Plan B' })
    fireEvent.click(planBDelete)
    const secondConfirm = screen.queryByRole('button', { name: 'Potwierdź usunięcie' })
    if (secondConfirm) fireEvent.click(secondConfirm)

    expect(mocks.deleteTemplate).toHaveBeenCalledTimes(1)
    expect(planBDelete).toBeDisabled()
    expect(within(cardFor('Plan B')).getByRole('button', { name: 'Edit Plan B to add exercises' }))
      .toBeEnabled()
    expect(within(cardFor('Plan A')).getByRole('status')).toHaveTextContent('Deleting plan…')
    expect(within(cardFor('Plan B')).queryByRole('status')).not.toBeInTheDocument()

    firstDelete.resolve()
    await act(async () => {
      await firstDelete.promise
    })

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Plan A' })).not.toBeInTheDocument()
    })
    const availablePlanBDelete = within(cardFor('Plan B')).getByRole('button', {
      name: 'More actions for plan Plan B',
    })
    expect(availablePlanBDelete).toBeEnabled()

    fireEvent.click(availablePlanBDelete)
    fireEvent.click(screen.getByRole('button', { name: 'Delete plan Plan B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Potwierdź usunięcie' }))

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Plan B' })).not.toBeInTheDocument()
    })
  })

  it('dismisses deletion feedback without mutating the plan', async () => {
    mocks.deleteTemplate.mockRejectedValueOnce(new Error('offline'))

    await renderPage()

    clickDeletePlan('Plan A')
    fireEvent.click(screen.getByRole('button', { name: 'Potwierdź usunięcie' }))

    await act(async () => {
      await expect(mocks.deleteTemplate.mock.results[0]?.value).rejects.toThrow('offline')
    })
    const alert = await within(cardFor('Plan A')).findByRole('alert')
    fireEvent.click(within(alert).getByRole('button', { name: 'Close' }))

    expect(within(cardFor('Plan A')).queryByRole('alert')).not.toBeInTheDocument()
    expect(cardFor('Plan A')).toBeInTheDocument()
    expect(mocks.deleteTemplate).toHaveBeenCalledTimes(1)
  })

  it('keeps an unresolved plan A delete error when plan B delete is attempted', async () => {
    mocks.deleteTemplate.mockRejectedValueOnce(new Error('offline'))

    await renderPage()

    clickDeletePlan('Plan A')
    fireEvent.click(screen.getByRole('button', { name: 'Potwierdź usunięcie' }))

    await act(async () => {
      await expect(mocks.deleteTemplate.mock.results[0]?.value).rejects.toThrow('offline')
    })

    const alert = await within(cardFor('Plan A')).findByRole('alert')
    const planBDelete = within(cardFor('Plan B')).getByRole('button', { name: 'More actions for plan Plan B' })

    expect(planBDelete).toBeDisabled()
    fireEvent.click(planBDelete)
    expect(screen.queryByRole('button', { name: 'Potwierdź usunięcie' })).not.toBeInTheDocument()
    expect(within(cardFor('Plan A')).getByRole('alert')).toBe(alert)
    expect(mocks.deleteTemplate).toHaveBeenCalledTimes(1)
  })

  it('offers the starter plan until a plan of that name exists', async () => {
    await renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'New plan' }))
    expect(screen.getByRole('button', { name: 'Use the starter plan · Full body A/B' })).toBeInTheDocument()
    cleanup()
    mocks.getTemplates.mockResolvedValue([{ ...templates[0]!, id: 'starter', name: 'Full body A/B' }, ...templates])
    await renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'New plan' }))
    expect(screen.queryByRole('button', { name: /Use the starter plan/ })).not.toBeInTheDocument()
  })

  it('shares a plan as the text a pasted plan reads back', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    await renderPage()
    fireEvent.click(within(cardFor('Plan A')).getByRole('button', { name: 'More actions for plan Plan A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Share plan' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Plan A\n\nDay A\nSquat 3x5 @100 kg\n\nDay A2\nBench Press 3x8 @80 kg'))
  })

  it('expands only the active plan by default and lets other plans open independently', async () => {
    mocks.getTemplates.mockResolvedValue([...templates, { ...templates[0]!, id: 'template-c', name: 'Plan C' }])
    await renderPage()
    const active = within(cardFor('Plan A'))
    const other = within(cardFor('Plan C'))
    expect(active.getByText('Day A')).toBeInTheDocument()
    expect(other.queryByText('Day A')).not.toBeInTheDocument()
    fireEvent.click(other.getByRole('button', { name: 'Plan C' }))
    expect(other.getByText('Day A')).toBeInTheDocument()
    fireEvent.click(active.getByRole('button', { name: 'Plan A' }))
    expect(active.queryByText('Day A')).not.toBeInTheDocument()
    expect(other.getByRole('button', { name: 'Plan C' })).toHaveAttribute('aria-expanded', 'true')
  })
})
