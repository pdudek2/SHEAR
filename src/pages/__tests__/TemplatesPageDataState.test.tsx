import { createElement, type ReactNode } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TemplatesPage from '../TemplatesPage'
import { useDashboardStore } from '../../store/dashboardStore'

vi.mock('../../lib/workoutService', () => ({ getRecentWorkouts: async () => [] }))
vi.mock('../../hooks/useUserExercises', () => ({ useUserExercises: () => ({ exercises: [], state: { status: 'success' } }) }))
vi.mock('../../store/profileStore', () => ({ useProfileStore: () => ({ profile: { units: 'kg', activePlan: { templateId: 'template-a', dayId: null, setAt: 1 } }, refreshActivePlan: mocks.refresh }) }))

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  getTemplates: vi.fn(),
  navigate: vi.fn(),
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
  deleteTemplate: vi.fn(),
}))
vi.mock('../../hooks/useTemplateWorkoutLaunch', () => ({
  useTemplateWorkoutLaunch: () => ({
    pendingLaunch: null,
    launchOperation: null,
    launchingTemplateId: null,
    requestTemplateLaunch: vi.fn(),
    confirmTemplateLaunch: vi.fn(),
    cancelTemplateLaunch: vi.fn(),
    retryTemplateLaunch: vi.fn(),
    dismissTemplateLaunchError: vi.fn(),
  }),
}))
vi.mock('../../components/BottomSheet', () => ({
  default: ({ children }: { children: ReactNode }) => <div role="dialog">{children}</div>,
}))
vi.mock('../../components/ConfirmDialog', () => ({ default: () => null }))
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
        delete props.initial
        delete props.animate
        delete props.exit
        delete props.transition
        delete props.whileTap
        return createElement(tag, props, children)
      }
    },
  }),
}))

describe('TemplatesPage data states', () => {
  beforeEach(() => {
    useDashboardStore.getState().clearSnapshot()
    mocks.getTemplates.mockReset()
    mocks.navigate.mockReset()
  })

  it('renders cached plans immediately on warm return without skeleton flash and surfaces a failed refresh', async () => {
    const plan = {
      id: 'template-a',
      userId: 'user-1',
      name: 'Upper Lower',
      createdAt: 1,
      updatedAt: 2,
      days: [{ name: 'Upper', exercises: [] }],
    }
    useDashboardStore.getState().setPlans('user-1', [plan])
    let rejectRefresh!: (error: Error) => void
    mocks.getTemplates.mockReturnValueOnce(new Promise((_, reject) => { rejectRefresh = reject }))

    render(<TemplatesPage />)

    expect(screen.getByText('Upper Lower')).toBeInTheDocument()
    expect(screen.queryByText('Loading plans...')).not.toBeInTheDocument()

    rejectRefresh(new Error('offline'))
    expect(await screen.findByText('Could not refresh plans.')).toBeInTheDocument()
  })

  it('keeps error ahead of empty state and reaches empty only after retry succeeds', async () => {
    mocks.getTemplates
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([])

    render(<TemplatesPage />)

    expect(await screen.findByText('Could not load plans')).toBeInTheDocument()
    expect(screen.queryByLabelText('Plan summary')).not.toBeInTheDocument()
    expect(screen.queryByText('Your first plan')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Try a starter plan/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Your first plan')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Train sections' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Exercises' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Paste a plan' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Try a starter plan/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Day B' }))
    expect(screen.getByRole('button', { name: 'Day B' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Use this plan' })).toBeInTheDocument()
    expect(screen.getByText('Full body A/B · 2 days')).toBeInTheDocument()
    expect(mocks.getTemplates).toHaveBeenCalledTimes(2)
  })

  it('uses correct singular forms in the plan summary', async () => {
    mocks.getTemplates.mockResolvedValue([{
      id: 'template-1',
      userId: 'user-1',
      name: 'Plan testowy',
      createdAt: 1,
      updatedAt: 1,
      days: [{ name: 'Day 1', exercises: [] }],
    }])

    render(<TemplatesPage />)

    expect(await screen.findByLabelText('Plan summary')).toHaveTextContent('1 plan')
    expect(screen.getByRole('navigation', { name: 'Train sections' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Exercises' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Plan summary')).not.toHaveTextContent('1 day')
  })
})
