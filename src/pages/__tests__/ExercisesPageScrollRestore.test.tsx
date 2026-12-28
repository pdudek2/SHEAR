import { act, fireEvent, render, screen } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from 'firebase/auth'
import ExercisesPage from '../ExercisesPage'
import { clearUserExercisesCache } from '../../hooks/useUserExercises'
import { useAuthStore } from '../../store/authStore'
import { useDashboardStore } from '../../store/dashboardStore'
import { useProfileStore } from '../../store/profileStore'
import type { WorkoutTemplate } from '../../lib/templateService'
import type { WorkoutSummary } from '../../lib/workoutService'

const mocks = vi.hoisted(() => ({
  getTemplates: vi.fn(),
  getRecentWorkouts: vi.fn(),
  getUserExercises: vi.fn(),
  navigate: vi.fn(),
}))

vi.mock('../../lib/templateService', () => ({
  getTemplates: mocks.getTemplates,
}))

vi.mock('../../lib/workoutService', () => ({
  getRecentWorkouts: mocks.getRecentWorkouts,
}))

vi.mock('../../lib/userProfile', () => ({
  getProfile: vi.fn(async () => null),
  saveActivePlan: vi.fn(async () => undefined),
}))

vi.mock('../../lib/userExercisesService', () => ({
  getUserExercises: mocks.getUserExercises,
  createUserExercise: vi.fn(),
  updateUserExercise: vi.fn(),
  deleteUserExercise: vi.fn(),
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => mocks.navigate }
})

vi.mock('framer-motion', () => ({
  useMotionValue: () => ({ get: () => 0, set: () => undefined, jump: () => undefined, stop: () => undefined }),
  useTransform: () => undefined,
  useIsPresent: () => true,
  useReducedMotion: () => true,
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
  motion: new Proxy({}, {
    get: (target: Record<string, unknown>, tag: string | symbol) => {
      if (typeof tag !== 'string') return undefined
      return target[tag] ??= ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
        for (const key of Object.keys(props)) if (/^(initial|animate|exit|transition|layout|while)/.test(key)) delete props[key]
        return createElement(tag, props, children)
      }
    },
  }),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const samplePlan: WorkoutTemplate = {
  id: 'plan-1',
  userId: 'user-1',
  name: 'Upper Lower',
  createdAt: 1,
  updatedAt: 2,
  days: [{
    id: 'day-1',
    name: 'Lower',
    exercises: [{ exerciseId: 'hip-thrust', exerciseSource: 'global', name: 'Hip Thrust', sets: 3, targetReps: 10, targetWeight: 80 }],
  }],
}

const sampleWorkout: WorkoutSummary = {
  id: 'w-1',
  startedAt: Date.now() - 86_400_000,
  finishedAt: Date.now() - 82_800_000,
  materialized: true,
  label: 'Lower',
  exercises: [{
    exerciseId: 'hip-thrust',
    exerciseSource: 'global',
    name: 'Hip Thrust',
    sets: [{ weight: 80, reps: 10 }],
  }],
}

describe('ExercisesPage scroll restoration on Back', () => {
  let scrollToSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    clearUserExercisesCache()
    useAuthStore.getState().setUser({ uid: 'user-1' } as User)
    useDashboardStore.getState().clearSnapshot()
    useProfileStore.getState().setProfile('user-1', {
      displayName: 'Patryk', weeklyGoal: 3, primaryGoal: 'strength', units: 'kg', createdAt: 1,
    })
    mocks.getTemplates.mockReset()
    mocks.getRecentWorkouts.mockReset()
    mocks.getUserExercises.mockReset()
    mocks.navigate.mockReset()
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 })
    scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    window.history.replaceState({ key: 'lib-entry-1' }, '')
  })

  afterEach(() => {
    scrollToSpy.mockRestore()
  })

  it('restores remembered 2651 px scroll immediately on warm Back before async rereads resolve, without jumping again later', async () => {
    useDashboardStore.getState().setSnapshot('user-1', { workouts: [sampleWorkout], streak: 1 })
    useDashboardStore.getState().setPlans('user-1', [samplePlan])
    mocks.getTemplates.mockResolvedValueOnce([samplePlan])
    mocks.getRecentWorkouts.mockResolvedValueOnce([sampleWorkout])
    mocks.getUserExercises.mockResolvedValueOnce([])

    const first = render(<ExercisesPage />)
    await act(async () => { await Promise.resolve() })
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 2651 })
    const hipThrustBtn = screen.getAllByRole('button', { name: 'Open exercise Hip Thrust' })[0]!
    fireEvent.click(hipThrustBtn)
    first.unmount()

    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 })
    const slowPlans = deferred<WorkoutTemplate[]>()
    const slowWorkouts = deferred<WorkoutSummary[]>()
    const slowUserEx = deferred<never[]>()
    mocks.getTemplates.mockReturnValueOnce(slowPlans.promise)
    mocks.getRecentWorkouts.mockReturnValueOnce(slowWorkouts.promise)
    mocks.getUserExercises.mockReturnValueOnce(slowUserEx.promise)
    scrollToSpy.mockClear()

    render(<ExercisesPage />)

    expect(scrollToSpy).toHaveBeenCalledTimes(1)
    const call = scrollToSpy.mock.calls[0]!
    expect(typeof call[0] === 'number' ? call[1] : (call[0] as ScrollToOptions).top).toBe(2651)

    await act(async () => {
      slowPlans.resolve([samplePlan])
      slowWorkouts.resolve([sampleWorkout])
      slowUserEx.resolve([])
    })
    expect(scrollToSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps the list usable during a slow cold read, cancels scroll restore on manual scroll, and clears state on account switch', async () => {
    mocks.getTemplates.mockResolvedValueOnce([samplePlan])
    mocks.getRecentWorkouts.mockResolvedValueOnce([sampleWorkout])
    mocks.getUserExercises.mockResolvedValueOnce([])

    const first = render(<ExercisesPage />)
    await act(async () => { await Promise.resolve() })
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search exercises' }), { target: { value: 'Hip' } })
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 2651 })
    fireEvent.click(screen.getAllByRole('button', { name: 'Open exercise Hip Thrust' })[0]!)
    first.unmount()

    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 })
    useDashboardStore.setState({ plans: null, workouts: [], ready: false })
    const slowPlans = deferred<WorkoutTemplate[]>()
    const slowWorkouts = deferred<WorkoutSummary[]>()
    mocks.getTemplates.mockReturnValueOnce(slowPlans.promise)
    mocks.getRecentWorkouts.mockReturnValueOnce(slowWorkouts.promise)
    mocks.getUserExercises.mockResolvedValueOnce([])
    scrollToSpy.mockClear()

    const second = render(<ExercisesPage />)
    expect(screen.getByRole('searchbox', { name: 'Search exercises' })).toHaveValue('Hip')
    expect(screen.getAllByRole('button', { name: 'Open exercise Hip Thrust' }).length).toBeGreaterThan(0)

    fireEvent.wheel(window)
    await act(async () => {
      slowPlans.resolve([samplePlan])
      slowWorkouts.resolve([sampleWorkout])
    })
    expect(scrollToSpy).not.toHaveBeenCalled()
    second.unmount()

    useDashboardStore.getState().clearSnapshot()
    useAuthStore.getState().setUser({ uid: 'user-2' } as User)
    mocks.getTemplates.mockResolvedValueOnce([])
    mocks.getRecentWorkouts.mockResolvedValueOnce([])
    mocks.getUserExercises.mockResolvedValueOnce([])
    render(<ExercisesPage />)
    expect(screen.getByRole('searchbox', { name: 'Search exercises' })).toHaveValue('')
  })

  it('restores saved Library filters when window.history.state.key rotated via usr.visitKey, and resets on a fresh entry', async () => {
    mocks.getTemplates.mockResolvedValue([samplePlan])
    mocks.getRecentWorkouts.mockResolvedValue([sampleWorkout])
    mocks.getUserExercises.mockResolvedValue([])

    const first = render(<ExercisesPage />)
    await act(async () => { await Promise.resolve() })
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search exercises' }), { target: { value: 'Hip' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Open exercise Hip Thrust' })[0]!)
    first.unmount()

    window.history.replaceState({ key: 'lib-entry-rotated', usr: { visitKey: 'lib-entry-1' } }, '')
    const returned = render(<ExercisesPage />)
    expect(screen.getByRole('searchbox', { name: 'Search exercises' })).toHaveValue('Hip')
    returned.unmount()

    window.history.replaceState({ key: 'lib-entry-fresh', usr: null }, '')
    render(<ExercisesPage />)
    expect(screen.getByRole('searchbox', { name: 'Search exercises' })).toHaveValue('')
  })
})
