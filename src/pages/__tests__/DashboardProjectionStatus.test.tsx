import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import type { User } from 'firebase/auth'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import BottomNav from '../../components/BottomNav'
import MobileInteractionProvider from '../../components/MobileInteractionProvider'
import TopNav from '../../components/TopNav'
import { readActiveSessionBackup, writeActiveSessionBackup } from '../../lib/activeSessionBackup'
import type { WorkoutSummary } from '../../lib/workoutService'
import type { WorkoutTemplate } from '../../lib/templateService'
import { useAuthStore } from '../../store/authStore'
import { useDashboardStore } from '../../store/dashboardStore'
import { useProfileStore } from '../../store/profileStore'
import type { ActivePlan } from '../../shared/activePlan'
import { useWorkoutStore, type ActiveWorkout } from '../../store/workoutStore'
import DashboardPage from '../DashboardPage'

const mocks = vi.hoisted(() => ({
  getRecentWorkouts: vi.fn(),
  retryWorkoutMaterialization: vi.fn(),
  getTemplates: vi.fn(),
  createTemplate: vi.fn(),
  loadTemplateExerciseHistory: vi.fn(async () => new Map()),
  toastError: vi.fn(),
  saveActivePlan: vi.fn<(uid: string, plan: ActivePlan | null) => Promise<void>>(async () => undefined),
  getProfile: vi.fn(),
  navigate: vi.fn(),
  preloadRouteByPath: vi.fn(),
  requestTemplateLaunch: vi.fn(),
  retryTemplateLaunch: vi.fn(),
  launchOperation: null as null | object,
  targetUnavailable: null as null | ((target: {
    template: { id: string }
    dayIndex: number
  }, templates: never[]) => void),
  reportedReadinessEntry: null as object | null,
  readinessEntry: null as null | {
    userId: string
    date: string
    sleep: number
    mood: number
    soreness: number
    createdAt: number
  },
  activeSessionListener: null as null | ((snapshot: { session: ActiveWorkout | null }) => void),
}))

vi.mock('../../lib/userProfile', () => ({
  getProfile: mocks.getProfile,
  saveActivePlan: mocks.saveActivePlan,
}))

vi.mock('../../lib/workoutService', async () => ({
  ...await vi.importActual<typeof import('../../lib/workoutService')>('../../lib/workoutService'),
  getRecentWorkouts: mocks.getRecentWorkouts,
  retryWorkoutMaterialization: mocks.retryWorkoutMaterialization,
  calcStreak: () => 1,
  calcVolume: () => 400,
}))

vi.mock('../../lib/templateService', () => ({
  getTemplates: mocks.getTemplates,
  createTemplate: mocks.createTemplate,
  templateExerciseKey: (exerciseId: string, source: string) => `${source}:${exerciseId}`,
}))

vi.mock('../../lib/templateLaunchService', () => ({
  loadTemplateExerciseHistory: mocks.loadTemplateExerciseHistory,
}))

vi.mock('../../hooks/useTemplateWorkoutLaunch', () => ({
  useTemplateWorkoutLaunch: (_uid: string | null | undefined, onTargetUnavailable?: typeof mocks.targetUnavailable) => {
    mocks.targetUnavailable = onTargetUnavailable ?? null
    return ({
      pendingLaunch: null,
      launchOperation: mocks.launchOperation,
      launchingTemplateId: null,
      requestTemplateLaunch: mocks.requestTemplateLaunch,
      confirmTemplateLaunch: vi.fn(),
      cancelTemplateLaunch: vi.fn(),
      retryTemplateLaunch: mocks.retryTemplateLaunch,
      dismissTemplateLaunchError: vi.fn(),
    })
  },
}))

vi.mock('../../lib/activeSessionService', () => ({
  subscribeToActiveSession: (
    _uid: string,
    onChange: (snapshot: { session: ActiveWorkout | null }) => void,
  ) => {
    mocks.activeSessionListener = onChange
    return vi.fn()
  },
}))

vi.mock('../../router/pageLoaders', () => ({
  preloadRouteByPath: mocks.preloadRouteByPath,
}))

vi.mock('../../components/ReadinessWidget', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react')
  function MockReadinessWidget({
    onStateChange,
    renderSaved,
  }: {
    onStateChange?: (state: unknown) => void
    renderSaved?: (entry: NonNullable<typeof mocks.readinessEntry>) => ReactNode
  }) {
    const entry = mocks.readinessEntry
    useEffect(() => {
      if (entry && mocks.reportedReadinessEntry !== entry) {
        mocks.reportedReadinessEntry = entry
        onStateChange?.({ status: 'success', data: entry })
      }
    }, [entry, onStateChange])
    return entry
      ? renderSaved?.(entry) ?? <div data-testid="readiness-widget" />
      : <div data-testid="readiness-widget" />
  }

  return {
    default: MockReadinessWidget,
  }
})

// Train reads the user's own exercises for the time estimate; Firestore is not part of these tests.
vi.mock('../../hooks/useUserExercises', () => ({
  useUserExercises: () => ({ state: { status: 'success', data: [] }, exercises: [], retry: () => undefined, updateExercises: () => undefined }),
}))

vi.mock('../../components/TemplateLaunchConfirmDialog', () => ({ default: () => null }))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => mocks.navigate }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: mocks.toastError },
}))

vi.mock('framer-motion', () => ({
  useReducedMotion: () => true,
  useIsPresent: () => true,
  useDragControls: () => ({ start: () => undefined }),
  MotionConfig: ({ children }: { children?: ReactNode }) => <>{children}</>,
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
  // One component per tag, as in the library: a new one on each access would remount the element on every render.
  motion: new Proxy({} as Record<string, unknown>, {
    get: (made, tag: string | symbol) => {
      if (typeof tag !== 'string') return undefined
      return made[tag] ??= ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
        for (const key of Object.keys(props)) if (/^(initial|animate|exit|transition|layout|while|drag|onDrag)/.test(key)) delete props[key]
        return createElement(tag, props, children)
      }
    },
  }),
}))

const pendingWorkout: WorkoutSummary = {
  id: 'workout-pending',
  startedAt: Date.UTC(2026, 6, 11, 8),
  finishedAt: Date.UTC(2026, 6, 11, 9),
  materialized: false,
  label: 'Push day',
  exercises: [{
    exerciseId: 'bench-press',
    exerciseSource: 'global',
    name: 'Wyciskanie',
    sets: [{ weight: 80, reps: 5 }],
  }],
}

function setStoredProfile(activePlan: ActivePlan | undefined) {
  useProfileStore.getState().setProfile('user-1', {
    displayName: 'Patryk', weeklyGoal: 3, primaryGoal: 'strength', units: 'kg', createdAt: 1, ...(activePlan ? { activePlan } : {}),
  })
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

describe('Dashboard workout projection status', () => {
  beforeEach(() => {
    mocks.getRecentWorkouts.mockReset()
    mocks.retryWorkoutMaterialization.mockReset()
    mocks.getTemplates.mockReset()
    mocks.getTemplates.mockResolvedValue([])
    mocks.toastError.mockReset()
    mocks.navigate.mockReset()
    mocks.preloadRouteByPath.mockReset()
    mocks.preloadRouteByPath.mockResolvedValue(undefined)
    mocks.requestTemplateLaunch.mockReset()
    mocks.retryTemplateLaunch.mockReset()
    mocks.launchOperation = null
    mocks.targetUnavailable = null
    mocks.reportedReadinessEntry = null
    mocks.readinessEntry = null
    mocks.activeSessionListener = null
    useAuthStore.getState().setUser({ uid: 'user-1' } as User)
    mocks.saveActivePlan.mockClear()
    mocks.getProfile.mockReset()
    mocks.getProfile.mockImplementation(async () => useProfileStore.getState().profile)
    setStoredProfile(undefined)
    localStorage.clear()
    useDashboardStore.getState().clearSnapshot()
    useWorkoutStore.getState().clearWorkout()
  })

  it('accepts a delayed same-account snapshot and keeps it cached on remount', async () => {
    const request = deferred<WorkoutSummary[]>()
    const workout = { ...pendingWorkout, materialized: true }
    mocks.getRecentWorkouts.mockReturnValueOnce(request.promise)
    const first = render(<DashboardPage />)
    await waitFor(() => expect(mocks.getRecentWorkouts).toHaveBeenCalledWith('user-1', 50))

    await act(async () => request.resolve([workout]))
    expect(await screen.findByText(/Last: Push day/)).toBeInTheDocument()
    expect(useDashboardStore.getState()).toMatchObject({ uid: 'user-1', ready: true, workouts: [workout] })
    first.unmount()

    mocks.getRecentWorkouts.mockReturnValueOnce(deferred<WorkoutSummary[]>().promise)
    mocks.getTemplates.mockReturnValueOnce(deferred<WorkoutTemplate[]>().promise)
    render(<DashboardPage />)
    expect(screen.getByText(/Last: Push day/)).toBeInTheDocument()
  })

  it.each(['success', 'failure'] as const)('ignores an initial account A %s after unmount and login B', async (outcome) => {
    const requestA = deferred<WorkoutSummary[]>()
    const requestB = deferred<WorkoutSummary[]>()
    mocks.getRecentWorkouts.mockReturnValueOnce(requestA.promise).mockReturnValueOnce(requestB.promise)
    const first = render(<DashboardPage />)
    await waitFor(() => expect(mocks.getRecentWorkouts).toHaveBeenCalledWith('user-1', 50))
    first.unmount()
    act(() => {
      useDashboardStore.getState().clearSnapshot()
      useAuthStore.getState().setUser({ uid: 'user-2' } as User)
    })
    render(<DashboardPage />)
    await waitFor(() => expect(mocks.getRecentWorkouts).toHaveBeenCalledWith('user-2', 50))
    await act(async () => {
      if (outcome === 'success') requestA.resolve([pendingWorkout])
      else requestA.reject(new Error('late A failure'))
    })
    expect(useDashboardStore.getState()).toMatchObject({ uid: null, ready: false, workouts: [] })
    expect(screen.queryByText(/Push day/)).not.toBeInTheDocument()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.retryWorkoutMaterialization).not.toHaveBeenCalled()

    const workoutB = { ...pendingWorkout, id: 'workout-b', label: 'Account B workout', materialized: true }
    await act(async () => requestB.resolve([workoutB]))
    await waitFor(() => expect(screen.getByText(/Last: Account B workout/)).toBeInTheDocument())
    expect(useDashboardStore.getState()).toMatchObject({ uid: 'user-2', workouts: [workoutB] })
  })

  it('hides an old snapshot in Dashboard and TopNav and rejects an old owner write before B loads', async () => {
    const workoutA = { ...pendingWorkout, materialized: true }
    useDashboardStore.getState().setSnapshot('user-1', { workouts: [workoutA], streak: 8 })
    const requestB = deferred<WorkoutSummary[]>()
    mocks.getRecentWorkouts.mockReturnValue(requestB.promise)
    act(() => useAuthStore.getState().setUser({ uid: 'user-2' } as User))
    render(<MemoryRouter><TopNav /><DashboardPage /></MemoryRouter>)

    expect(screen.queryByText(/Push day/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Workout streak 8 days' })).not.toBeInTheDocument()
    expect(useDashboardStore.getState().setSnapshot('user-1', {
      workouts: [pendingWorkout], streak: 9,
    })).toBe(false)
    expect(useDashboardStore.getState().streak).toBe(8)
    await act(async () => requestB.resolve([]))
    expect(useDashboardStore.getState()).toMatchObject({ uid: 'user-2', ready: true, workouts: [] })
  })

  it.each(['success', 'failure'] as const)('ignores an automatic projection retry %s after an account change', async (outcome) => {
    const retryA = deferred<void>()
    const workoutB = { ...pendingWorkout, id: 'workout-b', label: 'Account B workout', materialized: true }
    mocks.getRecentWorkouts.mockResolvedValueOnce([pendingWorkout]).mockResolvedValueOnce([workoutB])
    mocks.retryWorkoutMaterialization.mockReturnValueOnce(retryA.promise)
    render(<DashboardPage />)
    await waitFor(() => expect(mocks.retryWorkoutMaterialization).toHaveBeenCalledTimes(1))

    act(() => {
      useDashboardStore.getState().clearSnapshot()
      useAuthStore.getState().setUser({ uid: 'user-2' } as User)
    })
    await waitFor(() => expect(screen.getByText(/Last: Account B workout/)).toBeInTheDocument())
    await act(async () => {
      if (outcome === 'success') retryA.resolve()
      else retryA.reject(new Error('late A retry failure'))
    })
    expect(mocks.getRecentWorkouts).toHaveBeenCalledTimes(2)
    expect(useDashboardStore.getState()).toMatchObject({ uid: 'user-2', workouts: [workoutB] })
    expect(screen.queryByText(/Push day/)).not.toBeInTheDocument()
  })

  it('ignores an in-flight retry refresh after unmount and B has loaded', async () => {
    const refreshA = deferred<WorkoutSummary[]>()
    const workoutB = { ...pendingWorkout, id: 'workout-b', label: 'Account B workout', materialized: true }
    mocks.getRecentWorkouts
      .mockResolvedValueOnce([pendingWorkout])
      .mockReturnValueOnce(refreshA.promise)
      .mockResolvedValueOnce([workoutB])
    mocks.retryWorkoutMaterialization.mockResolvedValueOnce(undefined)
    const first = render(<DashboardPage />)
    await waitFor(() => expect(mocks.getRecentWorkouts).toHaveBeenCalledTimes(2))
    first.unmount()
    act(() => {
      useDashboardStore.getState().clearSnapshot()
      useAuthStore.getState().setUser({ uid: 'user-2' } as User)
    })
    render(<DashboardPage />)
    await waitFor(() => expect(screen.getByText(/Last: Account B workout/)).toBeInTheDocument())
    await act(async () => refreshA.resolve([{ ...pendingWorkout, materialized: true }]))
    expect(useDashboardStore.getState()).toMatchObject({ uid: 'user-2', workouts: [workoutB] })
    expect(screen.queryByText(/Push day/)).not.toBeInTheDocument()
  })

  it('leaves the empty week out for a new account with no plans and no workouts', async () => {
    mocks.getRecentWorkouts.mockResolvedValue([])

    render(<DashboardPage />)

    expect(await screen.findByText('No plans yet')).toBeInTheDocument()
    expect(screen.getByText('Paste the plan from your notes, start from ours, or build your own.')).toBeInTheDocument()
    expect(screen.queryByText('0 of 3')).not.toBeInTheDocument()
    const sections = screen.getByRole('navigation', { name: 'Train sections' })
    expect(within(sections).getByRole('button', { name: 'Today' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getAllByRole('button', { name: 'Plans' })).toEqual([within(sections).getByRole('button', { name: 'Plans' })])

    // A running workout hides the sections; an empty one on the new account still leaves the way to Plans.
    act(() => useWorkoutStore.setState({ active: { sessionId: 'first', startedAt: 1, exercises: [] } }))
    expect(screen.queryByRole('navigation', { name: 'Train sections' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Plans' })).toHaveClass('train-plan-line')
  })

  it('uses the same compact goal summary when a returning user has an empty week', async () => {
    const now = Date.now()
    mocks.getRecentWorkouts.mockResolvedValue([{
      ...pendingWorkout,
      startedAt: now - 120 * 86_400_000,
      finishedAt: now - 120 * 86_400_000 + 3_600_000,
      materialized: true,
    }])

    render(<DashboardPage />)

    await waitFor(() => expect(screen.getByText('0 of 3')).toBeInTheDocument())
  })

  it('keeps the full local Sunday in the current week across the autumn DST change', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-25T12:00:00+01:00'))
    let view: ReturnType<typeof render> | undefined

    try {
      mocks.getRecentWorkouts.mockResolvedValue([
        {
          ...pendingWorkout,
          id: 'workout-saturday',
          startedAt: new Date('2026-10-24T23:30:00+02:00').getTime(),
          finishedAt: new Date('2026-10-25T00:30:00+02:00').getTime(),
          materialized: true,
        },
        {
          ...pendingWorkout,
          id: 'workout-sunday',
          startedAt: new Date('2026-10-25T23:30:00+01:00').getTime(),
          finishedAt: new Date('2026-10-25T23:59:00+01:00').getTime(),
          materialized: true,
        },
      ])

      await act(async () => {
        view = render(<DashboardPage />)
      })

      const week = screen.getByRole('group', { name: 'This week' })
      expect(within(week).getByText('2 of 3')).toBeInTheDocument()
      const doneDays = week.querySelectorAll('[data-done="true"]')
      expect(Array.from(doneDays, (day) => day.getAttribute('title'))).toEqual(['Sat', 'Sun'])
    } finally {
      view?.unmount()
      vi.useRealTimers()
    }
  })

  it('keeps the dashboard shell aligned when remote work appears and disappears', async () => {
    mocks.getRecentWorkouts.mockResolvedValue([])

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <MobileInteractionProvider>
          <TopNav />
          <DashboardPage />
          <BottomNav />
        </MobileInteractionProvider>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Start empty workout' })).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: 'Resume workout' })).not.toBeInTheDocument()

    act(() => {
      mocks.activeSessionListener?.({
        session: {
          sessionId: 'remote-session',
          startedAt: 1,
          label: 'Push',
          exercises: [],
        },
      })
    })

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Return to workout' })).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: /^Resume / })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start empty workout' })).not.toBeInTheDocument()
    expect(useWorkoutStore.getState().active?.sessionId).toBe('remote-session')

    act(() => {
      mocks.activeSessionListener?.({ session: null })
    })

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Start empty workout' })).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: 'Resume workout' })).not.toBeInTheDocument()
    expect(useWorkoutStore.getState().active).toBeNull()
  })

  it('removes the local backup when the authoritative remote session disappears', async () => {
    const session: ActiveWorkout = {
      sessionId: 'remote-session',
      startedAt: Date.now(),
      label: 'Push',
      exercises: [],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    useWorkoutStore.getState().hydrateFromDoc(session)
    writeActiveSessionBackup('user-1', session)

    render(<DashboardPage />)

    act(() => {
      mocks.activeSessionListener?.({ session: null })
    })

    await waitFor(() => {
      expect(readActiveSessionBackup('user-1')).toBeNull()
    })
  })

  it('hands off a new workout route once after its preload settles', async () => {
    const preload = deferred<void>()
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.preloadRouteByPath.mockReturnValueOnce(preload.promise)

    render(<DashboardPage />)

    const workoutCta = await screen.findByRole('button', { name: 'Start empty workout' })
    fireEvent.click(workoutCta)
    fireEvent.click(workoutCta)

    expect(screen.getByRole('button', { name: 'Opening workout…' })).toBeDisabled()
    expect(mocks.preloadRouteByPath).toHaveBeenCalledTimes(1)
    expect(mocks.preloadRouteByPath).toHaveBeenCalledWith('/workout/new')
    expect(mocks.navigate).not.toHaveBeenCalledWith('/workout/new', {
      state: { startNew: true },
    })

    await act(async () => preload.resolve())

    expect(mocks.navigate).toHaveBeenCalledTimes(1)
    expect(mocks.navigate).toHaveBeenCalledWith('/workout/new', {
      state: { startNew: true },
    })
  })

  it('does not offer a replacement workout when an explicitly started empty session exists', async () => {
    useWorkoutStore.setState({
      active: {
        sessionId: 'active-session',
        startedAt: 1,
        exercises: [],
      },
    })
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([{
      id: 'template-1',
      userId: 'user-1',
      name: 'Other plan',
      createdAt: 1,
      updatedAt: 2,
      days: [{
        name: 'Push',
        exercises: [{ exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 3, targetReps: 8, targetWeight: 60 }],
      }],
    }])

    render(<DashboardPage />)

    await screen.findByRole('heading', { name: 'Workout' })
    expect(screen.getByRole('button', { name: 'Return to workout' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /empty workout/i })).not.toBeInTheDocument()
    await waitFor(() => expect(mocks.getTemplates).toHaveBeenCalled())
    expect(screen.queryByText('Bench Press')).not.toBeInTheDocument()
  })

  it('shows the running workout with its plan line and no week, and opens the session on the Shorten sheet in one tap', async () => {
    const sets = (done: number, total: number) => Array.from({ length: total }, (_, index) => ({ clientId: `set-${index}`, weight: '50', reps: '8', done: index < done }))
    useWorkoutStore.setState({
      active: {
        sessionId: 'active-session', startedAt: Date.now() - 60_000, label: 'Push', templateId: 'template-1',
        exercises: [
          { clientId: 'a', exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: sets(3, 3) },
          { clientId: 'b', exerciseId: 'ohp', exerciseSource: 'global', name: 'Overhead Press', sets: sets(1, 3) },
        ],
      },
    })
    mocks.getRecentWorkouts.mockResolvedValue([{ ...pendingWorkout, materialized: true }])
    mocks.getTemplates.mockResolvedValue([{
      id: 'template-1', userId: 'user-1', name: 'Push Pull', createdAt: 1, updatedAt: 2,
      days: ['Push', 'Pull'].map((name) => ({ name, exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global' as const, name: 'Bench Press', sets: 3, targetReps: 8, targetWeight: 60 }] })),
    }])

    render(<DashboardPage />)

    expect(await screen.findByRole('heading', { name: 'Push' })).toBeInTheDocument()
    expect(screen.getByText(/^In progress/)).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Sets done' })).toHaveAttribute('aria-valuetext', '4 of 6 sets')
    expect(screen.getByText('Set 2 of 3')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'This week' })).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Push Pull' }))
    expect(mocks.navigate).toHaveBeenLastCalledWith('/templates')

    fireEvent.click(screen.getByRole('button', { name: /^~\d+ min left, Shorten$/ }))
    expect(mocks.navigate).toHaveBeenLastCalledWith('/workout/new', { state: { cut: 'active-session' } })
  })

  it('puts today\'s finished workout on top and the next day under it, quieter, with the week count once', async () => {
    // Today also in the first hour after midnight.
    const startedAt = Math.max(new Date().setHours(0, 0, 0, 0), Date.now() - 3_600_000)
    const done = { ...pendingWorkout, startedAt, finishedAt: startedAt + 45 * 60_000, materialized: true, templateId: 'template-1', planDayId: 'push' }
    const plan = {
      id: 'template-1', userId: 'user-1', name: 'Push Pull', createdAt: 1, updatedAt: 2,
      days: ['Push', 'Pull'].map((name) => ({ id: name.toLowerCase(), name, exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global' as const, name: 'Bench Press', sets: 3, targetReps: 8, targetWeight: 60 }] })),
    }
    mocks.getRecentWorkouts.mockResolvedValue([done])
    mocks.getTemplates.mockResolvedValue([plan])

    const first = render(<DashboardPage />)

    expect(await screen.findByRole('heading', { level: 1, name: 'Push day' })).toBeInTheDocument()
    expect(screen.getByText(/^Done · 1 set · 45 min$/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Next Pull' })).toBeInTheDocument()
    expect(document.querySelector('.train-fill')).toHaveAttribute('data-quiet')
    expect(document.querySelector('.train-plan-row')).toHaveTextContent(/^Push PullChange$/)
    expect(screen.getByRole('button', { name: 'Change workout' })).toBeEnabled()
    expect(screen.getAllByText('1 of 3')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Start Pull' })).toBeEnabled()
    first.unmount()

    // A closed week keeps the plan's name on the line, also for a one-day plan, whose name the title no longer carries.
    mocks.getRecentWorkouts.mockResolvedValue(['a', 'b', 'c'].map((id) => ({ ...done, id })))
    mocks.getTemplates.mockResolvedValue([{ ...plan, days: plan.days.slice(0, 1) }])
    render(<DashboardPage />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Week done' })).toBeInTheDocument()
    expect(document.querySelector('.train-plan-row')).toHaveTextContent(/^Push PullChange$/)
  })

  it('retries a pending workout on reconnect after a failed automatic retry', async () => {
    mocks.getRecentWorkouts
      .mockResolvedValueOnce([pendingWorkout])
      .mockResolvedValueOnce([{ ...pendingWorkout, materialized: true }])
    mocks.retryWorkoutMaterialization
      .mockRejectedValueOnce(new Error('automatic retry failed'))
      .mockResolvedValueOnce(undefined)

    render(<DashboardPage />)

    await waitFor(() => expect(mocks.retryWorkoutMaterialization).toHaveBeenCalledTimes(1))
    expect(mocks.getRecentWorkouts).toHaveBeenCalledTimes(1)

    await act(async () => window.dispatchEvent(new Event('online')))

    await waitFor(() => expect(useDashboardStore.getState().workouts[0]?.materialized).toBe(true))
    expect(mocks.retryWorkoutMaterialization).toHaveBeenNthCalledWith(2, 'workout-pending')
  })

  it('keeps the snapshot when the refresh after a successful retry fails', async () => {
    mocks.getRecentWorkouts
      .mockResolvedValueOnce([pendingWorkout])
      .mockRejectedValueOnce(new Error('refresh unavailable'))
    mocks.retryWorkoutMaterialization.mockResolvedValue(undefined)

    render(<DashboardPage />)

    await waitFor(() => expect(mocks.getRecentWorkouts).toHaveBeenCalledTimes(2))
    expect(useDashboardStore.getState().workouts).toEqual([pendingWorkout])
    expect(screen.queryByText('Could not load the dashboard')).not.toBeInTheDocument()
  })

  it('does not let an older retry refresh overwrite a newer snapshot', async () => {
    const staleRetryRefresh = deferred<WorkoutSummary[]>()
    mocks.getRecentWorkouts
      .mockResolvedValueOnce([pendingWorkout])
      .mockReturnValueOnce(staleRetryRefresh.promise)
      .mockResolvedValueOnce([])
    mocks.retryWorkoutMaterialization.mockResolvedValue(undefined)

    render(<DashboardPage />)

    await waitFor(() => expect(mocks.getRecentWorkouts).toHaveBeenCalledTimes(2))
    await act(async () => window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(useDashboardStore.getState().workouts).toEqual([]))

    await act(async () => staleRetryRefresh.resolve([pendingWorkout]))

    expect(useDashboardStore.getState().workouts).toEqual([])
  })

  it('deduplicates concurrent automatic retries and releases the workout after completion', async () => {
    const initialRetry = deferred<void>()
    mocks.getRecentWorkouts.mockResolvedValue([pendingWorkout])
    mocks.retryWorkoutMaterialization
      .mockReturnValueOnce(initialRetry.promise)
      .mockRejectedValueOnce(new Error('later retry failed'))

    render(<DashboardPage />)

    await waitFor(() => expect(mocks.retryWorkoutMaterialization).toHaveBeenCalledTimes(1))

    await act(async () => window.dispatchEvent(new Event('online')))

    expect(mocks.retryWorkoutMaterialization).toHaveBeenCalledTimes(1)

    await act(async () => initialRetry.resolve())
    await waitFor(() => expect(mocks.getRecentWorkouts.mock.calls.length).toBeGreaterThan(1))

    await act(async () => window.dispatchEvent(new Event('online')))

    await waitFor(() => expect(mocks.retryWorkoutMaterialization).toHaveBeenCalledTimes(2))
  })

  it('shows a persistent template error and reaches the empty state only after retry succeeds', async () => {
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates
      .mockRejectedValueOnce(new Error('templates offline'))
      .mockResolvedValueOnce([])

    render(<DashboardPage />)

    expect(await screen.findByText('Plans unavailable')).toBeInTheDocument()
    expect(screen.queryByText('No plans yet')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('No plans yet')).toBeInTheDocument()
    expect(mocks.getTemplates).toHaveBeenCalledTimes(2)
  })

  it('adds the starter plan from an empty Train and offers its first day', async () => {
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([])
    let stored: WorkoutTemplate | null = null
    mocks.createTemplate.mockImplementation(async (_uid: string, input: Pick<WorkoutTemplate, 'name' | 'days'>) => {
      stored = { id: 'starter', userId: 'user-1', createdAt: 1, updatedAt: 1, ...input }
      return stored
    })
    mocks.getTemplates.mockImplementation(async () => (stored ? [stored] : []))

    render(<DashboardPage />)

    expect(await screen.findByText('No plans yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Paste a plan' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Build a plan' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start empty workout' })).toHaveClass('train-choice-button')

    fireEvent.click(screen.getByRole('button', { name: 'Use the starter plan' }))

    expect(await screen.findByRole('button', { name: 'Start Day A' })).toBeInTheDocument()
    const input = mocks.createTemplate.mock.calls[0]?.[1] as Pick<WorkoutTemplate, 'name' | 'days'>
    expect(input.days.map((day) => day.name)).toEqual(['Day A', 'Day B'])
    expect(input.days.flatMap((day) => day.exercises).every((exercise) => exercise.targetWeight === 0)).toBe(true)
  })

  it('renders template data after a successful read', async () => {
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([{
      id: 'template-1',
      userId: 'user-1',
      name: 'Upper / Lower',
      createdAt: 1,
      updatedAt: 2,
      days: [{
        name: 'Upper',
        exercises: [{
          exerciseId: 'bench',
          exerciseSource: 'global' as const,
          name: 'Bench Press',
          sets: 4,
          targetReps: 8,
          targetWeight: 70,
        }],
      }],
    }])

    render(<DashboardPage />)

    // A one-day plan shows one name, the plan's, and no day count.
    expect(await screen.findByRole('button', { name: 'Start Upper / Lower' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Upper / Lower' })).toBeInTheDocument()
    expect(screen.queryByText(/Day 1 of 1/)).not.toBeInTheDocument()
    expect(screen.queryByText('Upper')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Plans' })).not.toBeInTheDocument()
    expect(screen.queryByText('No plans yet')).not.toBeInTheDocument()
  })

  it('uses the first launchable day when the first saved day is empty', async () => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      name: 'Upper / Lower',
      createdAt: 1,
      updatedAt: 2,
      days: [
        { name: 'Upper A', exercises: [] },
        {
          name: 'Lower A',
          exercises: [{
            exerciseId: 'squat',
            exerciseSource: 'global' as const,
            name: 'Back Squat',
            sets: 4,
            targetReps: 6,
            targetWeight: 90,
          }],
        },
      ],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([template])

    render(<DashboardPage />)

    const start = await screen.findByRole('button', { name: 'Start Lower A' })
    fireEvent.click(start)

    expect(mocks.requestTemplateLaunch).toHaveBeenCalledWith(
      template,
      1,
      'dashboard:template-1:selection:1',
    )
    expect(screen.queryByRole('heading', { name: 'Plans' })).not.toBeInTheDocument()
  })

  it('offers the first plan after cached plans were empty', async () => {
    useDashboardStore.getState().setPlans('user-1', [])
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([{
      id: 'template-1',
      userId: 'user-1',
      name: 'First plan',
      createdAt: 1,
      updatedAt: 2,
      days: [{
        name: 'Upper A',
        exercises: [{ exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 3, targetReps: 8, targetWeight: 60 }],
      }],
    }])

    render(<DashboardPage />)

    expect(await screen.findByRole('button', { name: 'Start First plan' })).toBeInTheDocument()
  })

  it('chooses a non-first day without launching until Start is pressed', async () => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      name: 'Upper / Lower',
      createdAt: 1,
      updatedAt: 2,
      days: [
        {
          name: 'Upper A',
          exercises: [{
            exerciseId: 'bench',
            exerciseSource: 'global' as const,
            name: 'Bench Press',
            sets: 4,
            targetReps: 8,
            targetWeight: 70,
          }],
        },
        {
          name: 'Lower A',
          exercises: [{
            exerciseId: 'squat',
            exerciseSource: 'global' as const,
            name: 'Back Squat',
            sets: 4,
            targetReps: 6,
            targetWeight: 90,
          }],
        },
      ],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([template])

    render(<DashboardPage />)

    await screen.findByText('Upper A')
    fireEvent.click(screen.getByRole('button', { name: 'Change workout' }))
    const picker = screen.getByRole('dialog', { name: 'Choose a workout' })
    fireEvent.click(within(picker).getByRole('button', {
      name: 'Select Lower A from plan Upper / Lower',
    }))

    expect(mocks.requestTemplateLaunch).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Choose a workout' })).not.toBeInTheDocument()
    expect(screen.getByText('Lower A')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Start Lower A' }))
    expect(mocks.requestTemplateLaunch).toHaveBeenCalledWith(
      template,
      1,
      'dashboard:template-1:selection:1',
    )
  })

  it('lists the weight the session will start from instead of the plan target', async () => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      name: 'Upper',
      createdAt: 1,
      updatedAt: 2,
      days: [{
        name: 'Upper A',
        exercises: [
          { exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 3, targetReps: 8, targetWeight: 80 },
          { exerciseId: 'row', exerciseSource: 'global' as const, name: 'Barbell Row', sets: 3, targetReps: 8, targetWeight: 60 },
        ],
      }],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([template])
    mocks.loadTemplateExerciseHistory.mockResolvedValueOnce(new Map([['global:bench', { bestSetWeight: 86.25, bestSetReps: 6 }]]))

    render(<DashboardPage />)

    expect(await screen.findByText('86.25 kg')).toBeInTheDocument()
    expect(screen.queryByText('80 kg')).not.toBeInTheDocument()
    expect(screen.getByText('60 kg')).toBeInTheDocument()
  })

  it('keeps the selection when the workout picker is closed without a choice', async () => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      name: 'Upper / Lower',
      createdAt: 1,
      updatedAt: 2,
      days: [
        { name: 'Upper A', exercises: [{ exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 3, targetReps: 8, targetWeight: 70 }] },
        { name: 'Lower A', exercises: [{ exerciseId: 'squat', exerciseSource: 'global' as const, name: 'Back Squat', sets: 3, targetReps: 6, targetWeight: 90 }] },
      ],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([template])

    render(<DashboardPage />)

    await screen.findByText('Upper A')
    fireEvent.click(screen.getByRole('button', { name: 'Change workout' }))
    const picker = screen.getByRole('dialog', { name: 'Choose a workout' })
    fireEvent.click(within(picker).getByRole('button', { name: 'Close workout picker' }))

    expect(screen.getByText('Upper A')).toBeInTheDocument()
    expect(screen.queryByText('Lower A')).not.toBeInTheDocument()
    expect(mocks.requestTemplateLaunch).not.toHaveBeenCalled()
  })

  it('clears a selected day that becomes empty before launch instead of starting a fallback', async () => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      name: 'Upper / Lower',
      createdAt: 1,
      updatedAt: 2,
      days: [
        { name: 'Upper A', exercises: [{ exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 3, targetReps: 8, targetWeight: 70 }] },
        { name: 'Lower A', exercises: [{ exerciseId: 'squat', exerciseSource: 'global' as const, name: 'Back Squat', sets: 3, targetReps: 6, targetWeight: 90 }] },
      ],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([template])

    render(<DashboardPage />)

    await screen.findByText('Upper A')
    fireEvent.click(screen.getByRole('button', { name: 'Change workout' }))
    const picker = screen.getByRole('dialog', { name: 'Choose a workout' })
    fireEvent.click(within(picker).getByRole('button', {
      name: 'Select Lower A from plan Upper / Lower',
    }))

    template.days[1].exercises = []
    fireEvent.click(screen.getByRole('button', { name: 'Start Lower A' }))

    expect(mocks.requestTemplateLaunch).not.toHaveBeenCalled()
    expect(screen.getByText('Workout no longer available')).toBeInTheDocument()
    expect(screen.getByText('Choose another workout before starting.')).toBeInTheDocument()
  })

  it('clears the Home selection when fresh launch validation rejects its target', async () => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      name: 'Upper / Lower',
      createdAt: 1,
      updatedAt: 2,
      days: [{
        name: 'Upper A',
        exercises: [{ exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 3, targetReps: 8, targetWeight: 70 }],
      }],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates
      .mockResolvedValueOnce([template])
      .mockResolvedValueOnce([])

    render(<DashboardPage />)

    await screen.findByRole('button', { name: 'Start Upper / Lower' })
    act(() => mocks.targetUnavailable?.({ template, dayIndex: 0 }, []))

    expect(await screen.findByText('Workout no longer available')).toBeInTheDocument()
    expect(screen.getByText('Choose another workout before starting.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start Upper / Lower' })).not.toBeInTheDocument()
  })

  it('skips an empty newest plan when choosing the documented default', async () => {
    const emptyTemplate = {
      id: 'template-empty', userId: 'user-1', name: 'Newest empty', createdAt: 2, updatedAt: 3,
      days: [{ name: 'Rest', exercises: [] }],
    }
    const launchableTemplate = {
      id: 'template-ready', userId: 'user-1', name: 'Ready plan', createdAt: 1, updatedAt: 2,
      days: [{
        name: 'Pull',
        exercises: [{ exerciseId: 'row', exerciseSource: 'global' as const, name: 'Barbell Row', sets: 3, targetReps: 8, targetWeight: 60 }],
      }],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([emptyTemplate, launchableTemplate])

    render(<DashboardPage />)

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Ready plan' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Start Ready plan' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Change workout' }))
    const picker = screen.getByRole('dialog', { name: 'Choose a workout' })
    expect(within(picker).getByText('No exercises')).toBeInTheDocument()
    expect(within(picker).getByRole('button', { name: 'Edit plan Newest empty' })).toBeInTheDocument()
  })

  it('starts today’s version from the one Start in the dock after a check-in', async () => {
    const template = {
      id: 'template-1',
      userId: 'user-1',
      name: 'Upper / Lower',
      createdAt: 1,
      updatedAt: 2,
      days: [{
        name: 'Upper A',
        exercises: [
          { exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 4, targetReps: 8, targetWeight: 70 },
          { exerciseId: 'row', exerciseSource: 'global' as const, name: 'Barbell Row', sets: 4, targetReps: 8, targetWeight: 65 },
          { exerciseId: 'ohp', exerciseSource: 'global' as const, name: 'Overhead Press', sets: 3, targetReps: 10, targetWeight: 40 },
          { exerciseId: 'pulldown', exerciseSource: 'global' as const, name: 'Lat Pulldown', sets: 3, targetReps: 12, targetWeight: 50 },
        ],
      }],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValue([template])
    mocks.readinessEntry = {
      userId: 'user-1',
      date: '2026-08-10',
      sleep: 3,
      mood: 3,
      soreness: 3,
      createdAt: 1,
    }

    render(<DashboardPage />)

    const dock = await screen.findByRole('region', { name: 'Start' })
    const starts = screen.getAllByRole('button', { name: /^Start / })
    expect(starts).toHaveLength(1)
    fireEvent.click(within(dock).getByRole('button', { name: 'Start Upper / Lower' }))

    expect(mocks.requestTemplateLaunch).toHaveBeenCalledWith(
      template,
      0,
      'dashboard:template-1:selection:0',
      { items: expect.any(Array) },
    )
  })

  it('gives the break as the reason under the title and keeps Full sets in the Shorten sheet, also on a low check-in', async () => {
    const template = {
      id: 'template-1', userId: 'user-1', name: 'Upper', createdAt: 1, updatedAt: 2,
      days: [{ name: 'Upper A', exercises: [
        { exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 4, targetReps: 8, targetWeight: 70 },
        { exerciseId: 'row', exerciseSource: 'global' as const, name: 'Barbell Row', sets: 3, targetReps: 8, targetWeight: 65 },
      ] }],
    }
    const now = Date.now()
    mocks.getRecentWorkouts.mockResolvedValue([{ ...pendingWorkout, startedAt: now - 20 * 86_400_000, finishedAt: now - 20 * 86_400_000 + 3_600_000, materialized: true }])
    mocks.getTemplates.mockResolvedValue([template])
    const day = { userId: 'user-1', date: '2026-08-10', createdAt: 1 }
    mocks.readinessEntry = { ...day, sleep: 3, mood: 3, soreness: 3 }

    const view = render(<DashboardPage />)
    expect(await screen.findByText(/^\d+ days since your last workout · fewer sets today$/)).toBeInTheDocument()
    const dock = screen.getByRole('region', { name: 'Start' })
    // Under the open sheet the dock's row is hidden but still follows the choices.
    const time = () => dock.querySelector('.time-chip')!.textContent
    const fewer = time()
    expect(screen.queryByRole('switch', { name: 'Full sets' })).not.toBeInTheDocument()

    fireEvent.click(within(dock).getByRole('button', { name: /, Change$/ }))
    const sheet = screen.getByRole('dialog', { name: 'Shorten' })
    // The sheet has the one Start while it is open.
    expect(screen.getAllByRole('button', { name: 'Start Upper' })).toHaveLength(1)
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Full sets' }))
    expect(screen.getByText(/^\d+ days since your last workout$/)).toBeInTheDocument()
    const full = time()
    expect(full).not.toBe(fewer)

    // Minutes picked for the full day that the shorter day no longer offers fall back to Usual.
    const chips = () => within(sheet).getAllByRole('radio').map((chip) => chip.textContent)
    const longest = chips()[1]!
    fireEvent.click(within(sheet).getByRole('radio', { name: longest }))
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Full sets' }))
    expect(chips()).not.toContain(longest)
    expect(within(sheet).getByRole('radio', { name: 'Usual' })).toBeChecked()
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Full sets' }))

    // A low check-in saved by an older app takes sets off too; Full sets stays on and stays the way out.
    mocks.readinessEntry = { ...day, sleep: 2, mood: 2, soreness: 4 }
    view.rerender(<DashboardPage />)
    await waitFor(() => expect(mocks.reportedReadinessEntry).toBe(mocks.readinessEntry))
    expect(screen.getByRole('switch', { name: 'Full sets' })).toBeChecked()
    expect(time()).toBe(full)
    expect(screen.queryByText(/rough day/i)).not.toBeInTheDocument()

    // Back on Train with last visit's plans: minutes picked before this visit's read of a shorter day fall back to Usual too.
    view.unmount()
    const reread = deferred<WorkoutTemplate[]>()
    mocks.getTemplates.mockReturnValueOnce(reread.promise)
    render(<DashboardPage />)
    fireEvent.click(within(await screen.findByRole('region', { name: 'Start' })).getByRole('button', { name: /, Change$/ }))
    const cachedSheet = screen.getByRole('dialog', { name: 'Shorten' })
    const offeredChip = within(cachedSheet).getAllByRole('radio')[1]!
    fireEvent.click(offeredChip)
    expect(offeredChip).toBeChecked()
    const shorter = { ...template, days: [{ ...template.days[0]!, exercises: template.days[0]!.exercises.map((exercise) => ({ ...exercise, sets: 1 })) }] }
    await act(async () => reread.resolve([shorter]))
    expect(within(cachedSheet).getAllByRole('radio').map((chip) => chip.textContent)).not.toContain(offeredChip.textContent)
    expect(within(cachedSheet).getByRole('radio', { name: 'Usual' })).toBeChecked()
  })

  it('stays on the active plan after another plan is edited, saving the plan it first settles on', async () => {
    const day = (name: string, exerciseId: string) => ({
      name, exercises: [{ exerciseId, exerciseSource: 'global' as const, name: exerciseId, sets: 3, targetReps: 8, targetWeight: 60 }],
    })
    const planA = { id: 'plan-a', userId: 'user-1', name: 'Strength block', createdAt: 1, updatedAt: 2, days: [day('Push', 'bench'), day('Pull', 'row')] }
    const planB = { id: 'plan-b', userId: 'user-1', name: 'Other plan', createdAt: 1, updatedAt: 9, days: [day('Legs', 'squat'), day('Arms', 'curl')] }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValueOnce([planA])

    const first = render(<DashboardPage />)
    expect(await screen.findByRole('button', { name: 'Start Push' })).toBeInTheDocument()
    // The first fallback carries the profile's creation time, so it cannot beat a choice made on another device.
    await waitFor(() => expect(mocks.saveActivePlan).toHaveBeenCalledWith('user-1', { templateId: 'plan-a', dayId: null, setAt: 1 }))
    first.unmount()

    // Plan B was just edited, so it now comes first in the list.
    mocks.saveActivePlan.mockClear()
    mocks.getTemplates.mockResolvedValueOnce([planB, planA])
    render(<DashboardPage />)

    expect(await screen.findByRole('button', { name: 'Start Push' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start Legs' })).not.toBeInTheDocument()
    expect(mocks.saveActivePlan).not.toHaveBeenCalled()
  })

  it('keeps the day chosen in Change workout across a reload and a discarded start, until a workout from it is finished', async () => {
    const template = {
      id: 'template-1', userId: 'user-1', name: 'Upper / Lower', createdAt: 1, updatedAt: 2,
      days: [
        { id: 'upper', name: 'Upper A', exercises: [{ exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 3, targetReps: 8, targetWeight: 70 }] },
        { id: 'lower', name: 'Lower A', exercises: [{ exerciseId: 'squat', exerciseSource: 'global' as const, name: 'Back Squat', sets: 3, targetReps: 6, targetWeight: 90 }] },
      ],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValue([template])
    setStoredProfile({ templateId: 'template-1', dayId: null, setAt: 1 })

    const first = render(<DashboardPage />)
    await screen.findByRole('button', { name: 'Start Upper A' })
    fireEvent.click(screen.getByRole('button', { name: 'Change workout' }))
    const picker = screen.getByRole('dialog', { name: 'Choose a workout' })
    fireEvent.click(within(picker).getByRole('button', { name: 'Select Lower A from plan Upper / Lower' }))
    expect(mocks.saveActivePlan).toHaveBeenCalledWith('user-1', { templateId: 'template-1', dayId: 'lower', setAt: expect.any(Number) })
    const saved = mocks.saveActivePlan.mock.calls.at(-1)![1]
    first.unmount()

    // A reload reads the profile back; the queue alone would offer Upper A again.
    useProfileStore.getState().resetProfile()
    setStoredProfile(saved ?? undefined)
    render(<DashboardPage />)

    expect(await screen.findByRole('button', { name: 'Start Lower A' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start Upper A' })).not.toBeInTheDocument()

    // Starting writes nothing to the profile; a discarded session leaves no workout, so the day is offered again.
    mocks.saveActivePlan.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Start Lower A' }))
    expect(mocks.requestTemplateLaunch).toHaveBeenCalled()
    expect(mocks.saveActivePlan).not.toHaveBeenCalled()
    cleanup()
    render(<DashboardPage />)
    expect(await screen.findByRole('button', { name: 'Start Lower A' })).toBeInTheDocument()

    // Once that workout is finished the chosen day is done and the queue goes on.
    cleanup()
    mocks.getRecentWorkouts.mockResolvedValue([{ ...pendingWorkout, startedAt: saved!.setAt + 1, finishedAt: saved!.setAt + 2, templateId: 'template-1', planDayId: 'lower', materialized: true }])
    render(<DashboardPage />)
    expect(await screen.findByRole('button', { name: 'Start Upper A' })).toBeInTheDocument()
    await waitFor(() => expect(mocks.saveActivePlan).toHaveBeenCalledWith('user-1', { templateId: 'template-1', dayId: null, setAt: saved!.setAt + 1 }))
  })

  it('makes the plan of a finished start active even when the start never saved it, and saves that behind it', async () => {
    const exercise = (exerciseId: string) => [{ exerciseId, exerciseSource: 'global' as const, name: exerciseId, sets: 3, targetReps: 8, targetWeight: 60 }]
    const planA = { id: 'plan-a', userId: 'user-1', name: 'Strength block', createdAt: 1, updatedAt: 2, days: [{ id: 'push', name: 'Push', exercises: exercise('bench') }, { id: 'pull', name: 'Pull', exercises: exercise('row') }] }
    const planB = { id: 'plan-b', userId: 'user-1', name: 'Other plan', createdAt: 1, updatedAt: 9, days: [{ id: 'legs', name: 'Legs', exercises: exercise('squat') }, { id: 'arms', name: 'Arms', exercises: exercise('curl') }] }
    // Pull was chosen, then Legs from plan B was started and finished, but the answer to that start was lost.
    setStoredProfile({ templateId: 'plan-a', dayId: 'pull', setAt: pendingWorkout.startedAt - 1 })
    mocks.getTemplates.mockResolvedValue([planA, planB])
    mocks.getRecentWorkouts.mockResolvedValue([{ ...pendingWorkout, templateId: 'plan-b', planDayId: 'legs', materialized: true }])
    render(<DashboardPage />)

    expect(await screen.findByRole('button', { name: 'Start Arms' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start Pull' })).not.toBeInTheDocument()
    await waitFor(() => expect(mocks.saveActivePlan).toHaveBeenCalledWith('user-1', { templateId: 'plan-b', dayId: null, setAt: pendingWorkout.startedAt }))
  })

  it('clears the active plan once its plan is deleted and no plan is left', async () => {
    setStoredProfile({ templateId: 'deleted', dayId: 'x', setAt: 5 })
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValue([])
    render(<DashboardPage />)

    await waitFor(() => expect(mocks.saveActivePlan).toHaveBeenCalledWith('user-1', null))
    expect(useProfileStore.getState().profile?.activePlan).toBeUndefined()
  })

  describe('another device and this visit', () => {
    const exercise = (exerciseId: string) => [{ exerciseId, exerciseSource: 'global' as const, name: exerciseId, sets: 3, targetReps: 8, targetWeight: 60 }]
    const planA = { id: 'plan-a', userId: 'user-1', name: 'Strength block', createdAt: 1, updatedAt: 2, days: [{ id: 'push', name: 'Push', exercises: exercise('bench') }, { id: 'pull', name: 'Pull', exercises: exercise('row') }] }
    const planB = { id: 'plan-b', userId: 'user-1', name: 'Other plan', createdAt: 1, updatedAt: 1, days: [{ id: 'legs', name: 'Legs', exercises: exercise('squat') }, { id: 'arms', name: 'Arms', exercises: exercise('curl') }] }
    const startButton = () => screen.queryByRole('button', { name: /^Start (Push|Pull|Legs|Arms)$/ })

    it('shows the loaded day while the profile is re-read, saves nothing until it answers, then follows a newer choice', async () => {
      // The loaded profile names a deleted plan, so Train falls back to a day it would save once the re-read allows it.
      setStoredProfile({ templateId: 'gone', dayId: null, setAt: 5 })
      mocks.getRecentWorkouts.mockResolvedValue([])
      mocks.getTemplates.mockResolvedValue([planA])
      const read = deferred<unknown>()
      mocks.getProfile.mockReturnValueOnce(read.promise)
      render(<DashboardPage />)
      expect(await screen.findByRole('button', { name: 'Start Push' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Change workout' })).toBeEnabled()
      await act(async () => undefined)
      expect(mocks.saveActivePlan).not.toHaveBeenCalled()

      await act(async () => read.resolve({ ...useProfileStore.getState().profile, activePlan: { templateId: 'plan-a', dayId: 'pull', setAt: 50 } }))
      expect(await screen.findByRole('button', { name: 'Start Pull' })).toBeInTheDocument()
      await act(async () => undefined)
      expect(mocks.saveActivePlan).not.toHaveBeenCalled()
    })

    it('keeps Train usable while the re-read hangs or fails, including a failed plans read', async () => {
      setStoredProfile({ templateId: 'plan-a', dayId: 'pull', setAt: 5 })
      mocks.getRecentWorkouts.mockResolvedValue([])
      mocks.getTemplates.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([planA])
      mocks.getProfile.mockReturnValueOnce(deferred<unknown>().promise)
      render(<DashboardPage />)
      fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
      expect(await screen.findByRole('button', { name: 'Start Pull' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Change workout' })).toBeEnabled()

      cleanup()
      setStoredProfile({ templateId: 'plan-a', dayId: 'pull', setAt: 5 })
      const read = deferred<unknown>()
      mocks.getProfile.mockReturnValueOnce(read.promise)
      render(<DashboardPage />)
      expect(await screen.findByRole('button', { name: 'Start Pull' })).toBeInTheDocument()
      await act(async () => read.reject(new Error('offline')))
      expect(screen.getByRole('button', { name: 'Start Pull' })).toBeInTheDocument()
      expect(useProfileStore.getState().profile?.activePlan).toEqual({ templateId: 'plan-a', dayId: 'pull', setAt: 5 })
      expect(mocks.saveActivePlan).not.toHaveBeenCalled()
    })

    it('saves nothing from plans read before the plan another device just made', async () => {
      setStoredProfile({ templateId: 'plan-a', dayId: null, setAt: 5 })
      const planNew = { ...planB, id: 'plan-new', updatedAt: 70 }
      mocks.getRecentWorkouts.mockResolvedValue([])
      mocks.getTemplates.mockResolvedValueOnce([planA]).mockResolvedValue([planNew, planA])
      const read = deferred<unknown>()
      mocks.getProfile.mockReturnValueOnce(read.promise)
      render(<DashboardPage />)
      await waitFor(() => expect(mocks.getTemplates).toHaveBeenCalledTimes(1))
      await act(async () => undefined)

      const shown: string[] = []
      const observer = new MutationObserver(() => { const name = startButton()?.textContent; if (name) shown.push(name) })
      observer.observe(document.body, { subtree: true, childList: true, characterData: true })
      await act(async () => read.resolve({ ...useProfileStore.getState().profile, activePlan: { templateId: 'plan-new', dayId: null, setAt: 60 } }))
      expect(await screen.findByRole('button', { name: 'Start Legs' })).toBeInTheDocument()
      observer.disconnect()
      // The day does not show the old plan's queue while the new plan is being read.
      expect(new Set(shown)).toEqual(new Set(['Start Legs']))
      expect(mocks.getTemplates).toHaveBeenCalledTimes(2)
      expect(mocks.saveActivePlan).not.toHaveBeenCalled()
    })

    it('on return shows no day from the last visit\'s plans when they lack the plan the profile now names', async () => {
      setStoredProfile({ templateId: 'plan-a', dayId: null, setAt: 5 })
      useDashboardStore.getState().setPlans('user-1', [planA])
      const planNew = { ...planB, id: 'plan-new', updatedAt: 70 }
      mocks.getProfile.mockResolvedValueOnce({ ...useProfileStore.getState().profile, activePlan: { templateId: 'plan-new', dayId: null, setAt: 60 } })
      mocks.getRecentWorkouts.mockResolvedValue([])
      const plans = deferred<unknown>()
      mocks.getTemplates.mockReturnValueOnce(plans.promise).mockResolvedValue([planNew, planA])

      const shown: string[] = []
      const observer = new MutationObserver(() => { const name = startButton()?.textContent; if (name) shown.push(name) })
      observer.observe(document.body, { subtree: true, childList: true, characterData: true })
      render(<DashboardPage />)
      await waitFor(() => expect(useProfileStore.getState().profile?.activePlan?.templateId).toBe('plan-new'))
      await act(async () => undefined)
      expect(startButton()).toBeNull()

      await act(async () => plans.resolve([planNew, planA]))
      expect(await screen.findByRole('button', { name: 'Start Legs' })).toBeInTheDocument()
      observer.disconnect()
      expect(new Set(shown)).toEqual(new Set(['Start Legs']))
      expect(mocks.saveActivePlan).not.toHaveBeenCalled()
    })

    it('saves nothing from the last visit\'s workouts, only from this visit\'s', async () => {
      useDashboardStore.getState().setSnapshot('user-1', { workouts: [], streak: 0 })
      const workouts = deferred<WorkoutSummary[]>()
      mocks.getRecentWorkouts.mockReturnValueOnce(workouts.promise)
      mocks.getTemplates.mockResolvedValue([planA, planB])
      render(<DashboardPage />)
      await waitFor(() => expect(mocks.getTemplates).toHaveBeenCalled())
      await act(async () => undefined)
      expect(mocks.saveActivePlan).not.toHaveBeenCalled()

      await act(async () => workouts.resolve([{ ...pendingWorkout, templateId: 'plan-b', planDayId: 'legs', materialized: true }]))
      await waitFor(() => expect(mocks.saveActivePlan).toHaveBeenCalledWith('user-1', { templateId: 'plan-b', dayId: null, setAt: pendingWorkout.startedAt }))
      expect(mocks.saveActivePlan).toHaveBeenCalledTimes(1)
    })

    it('tries a save the rules refuse once per value, and Train keeps working', async () => {
      // A stored choice of a deleted plan on a profile the rules refuse for another reason: every save is denied.
      const stored = { templateId: 'gone', dayId: null, setAt: 60 }
      setStoredProfile(stored)
      mocks.getProfile.mockImplementation(async () => ({ ...useProfileStore.getState().profile, activePlan: stored }))
      mocks.saveActivePlan.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }))
      mocks.getRecentWorkouts.mockResolvedValue([])
      mocks.getTemplates.mockResolvedValue([planA])
      render(<DashboardPage />)

      await waitFor(() => expect(mocks.getProfile).toHaveBeenCalledTimes(2))
      await waitFor(() => expect(mocks.getTemplates).toHaveBeenCalledTimes(2))
      await act(async () => undefined)
      expect(mocks.saveActivePlan).toHaveBeenCalledTimes(1)
      expect(mocks.saveActivePlan).toHaveBeenCalledWith('user-1', { templateId: 'plan-a', dayId: null, setAt: 60 })
      expect(await screen.findByRole('button', { name: 'Start Push' })).toBeEnabled()
    })
  })

  it('shortens without supersets by default, offers them where grouping keeps more, and says when a time does not fit', async () => {
    const exercise = (exerciseId: string, name: string, sets: number) => ({ exerciseId, exerciseSource: 'global' as const, name, sets, targetReps: 10, targetWeight: 20 })
    const template = {
      id: 'template-1', userId: 'user-1', name: 'Upper', createdAt: 1, updatedAt: 2,
      days: [{ name: 'Upper A', exercises: [
        exercise('bench-press', 'Bench Press', 4), exercise('lat-pulldown', 'Lat Pulldown', 4), exercise('db-lateral-raise', 'Lateral Raise', 3),
        exercise('db-curl', 'Dumbbell Curl', 3), exercise('tricep-pushdown', 'Tricep Pushdown', 3), exercise('treadmill', 'Treadmill', 2),
      ] }],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValue([template])
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-10T12:00:00'))

    try {
      await act(async () => { render(<DashboardPage />) })
      fireEvent.click(screen.getByRole('button', { name: /, Shorten$/ }))
      const sheet = screen.getByRole('dialog', { name: 'Shorten' })
      expect(within(sheet).getAllByRole('radio').map((option) => option.textContent)).toEqual(['Usual', '30 min'])
      fireEvent.click(within(sheet).getByRole('radio', { name: '30 min' }))
      expect(screen.getByRole('switch', { name: 'Supersets' })).not.toBeChecked()
      expect(screen.queryByRole('group', { name: /^(Superset|Circuit)$/ })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('switch', { name: 'Supersets' }))
      expect(screen.getByRole('switch', { name: 'Supersets' })).toBeChecked()
      expect(screen.getAllByRole('group', { name: /^(Superset|Circuit)$/ }).length).toBeGreaterThan(0)

      // 20 minutes do not fit even Bench and the treadmill; a finish time gets there and offers Skip today, once.
      const finishBy = () => within(sheet).getByText('Finish by').parentElement!.querySelector('button.tabular-nums')!
      while (!finishBy().textContent!.includes('12:20')) fireEvent.click(within(sheet).getByRole('button', { name: 'Five minutes earlier' }))
      fireEvent.click(finishBy())
      expect(screen.getByText('Doesn’t fit in 20 min.')).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: 'Skip today' })).toHaveLength(1)

      // A workout started on another device closes the sheet, and its end does not bring the sheet back.
      act(() => useWorkoutStore.getState().hydrateFromDoc({ sessionId: 'elsewhere', startedAt: Date.now(), exercises: [] }))
      expect(screen.queryByRole('dialog', { name: 'Shorten' })).not.toBeInTheDocument()
      act(() => useWorkoutStore.setState({ active: null }))
      expect(screen.getByRole('button', { name: /, Change$/ })).toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: 'Shorten' })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('works out the times without supersets once the Supersets switch is hidden', async () => {
    const exercise = (exerciseId: string, name: string, sets: number) => ({ exerciseId, exerciseSource: 'global' as const, name, sets, targetReps: 5, targetWeight: 60 })
    const template = { id: 'template-1', userId: 'user-1', name: 'Full body', createdAt: 1, updatedAt: 2, days: [{ name: 'A', exercises: [exercise('squat', 'Squat', 5), exercise('bench-press', 'Bench Press', 5)] }] }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValue([template])
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-10T12:00:00'))

    try {
      await act(async () => { render(<DashboardPage />) })
      fireEvent.click(screen.getByRole('button', { name: /, Shorten$/ }))
      const sheet = screen.getByRole('dialog', { name: 'Shorten' })
      const times = () => within(sheet).getAllByRole('radio').map((option) => option.textContent)
      expect(times()).toEqual(['Usual', '30 min', '20 min', '15 min'])
      // As a superset 15 minutes keep what 20 do; the picked 15 stays.
      fireEvent.click(within(sheet).getByRole('radio', { name: '15 min' }))
      fireEvent.click(within(sheet).getByRole('switch', { name: 'Supersets' }))
      expect(times()).toEqual(['Usual', '30 min', '20 min', '15 min'])
      // Past the whole day the switch goes, and the times are those without it, not the superset ones.
      for (let tap = 0; tap < 20 && within(sheet).queryByRole('switch', { name: 'Supersets' }); tap++) fireEvent.click(within(sheet).getByRole('button', { name: 'Five minutes later' }))
      expect(within(sheet).queryByRole('switch', { name: 'Supersets' })).not.toBeInTheDocument()
      expect(times()).toEqual(['Usual', '30 min', '20 min', '15 min'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('counts a chosen finish time down: the time row, the start and its retry carry the minutes left, then say the time passed', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-10T12:00:00'))
    const exercise = (exerciseId: string, name: string, sets: number) => ({ exerciseId, exerciseSource: 'global' as const, name, sets, targetReps: 10, targetWeight: 20 })
    const template = {
      id: 'template-1', userId: 'user-1', name: 'Upper', createdAt: 1, updatedAt: 2,
      days: [{ name: 'Upper A', exercises: [
        exercise('bench-press', 'Bench Press', 4), exercise('lat-pulldown', 'Lat Pulldown', 4), exercise('db-lateral-raise', 'Lateral Raise', 3),
        exercise('db-curl', 'Dumbbell Curl', 3), exercise('tricep-pushdown', 'Tricep Pushdown', 3), exercise('treadmill', 'Treadmill', 2),
      ] }],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValue([template])
    let view: ReturnType<typeof render> | undefined

    try {
      await act(async () => {
        view = render(<DashboardPage />)
      })
      fireEvent.click(screen.getByRole('button', { name: /, Shorten$/ }))
      const sheet = screen.getByRole('dialog', { name: 'Shorten' })
      const finishBy = () => within(sheet).getByText('Finish by').parentElement!.querySelector('button.tabular-nums')!
      // The control starts at the end of the full workout; step back to 12:25.
      while (!finishBy().textContent!.includes('12:25')) fireEvent.click(within(sheet).getByRole('button', { name: 'Five minutes earlier' }))
      expect(within(sheet).getByText('Doesn’t fit in 25 min.')).toBeInTheDocument()
      fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))

      act(() => { vi.advanceTimersByTime(15 * 60_000) })
      const dock = screen.getByRole('region', { name: 'Start' })
      expect(within(dock).getByRole('button', { name: '10 min, Change' })).toBeInTheDocument()
      fireEvent.click(within(dock).getByRole('button', { name: 'Start Upper' }))
      expect(mocks.requestTemplateLaunch).toHaveBeenCalledWith(template, 0, 'dashboard:template-1:selection:0', expect.objectContaining({
        compression: expect.objectContaining({ budgetMin: 10 }),
      }))

      // That start failed; five minutes later Try again launches the five minutes left, not the ten of the first tap.
      const target = { template, dayIndex: 0, requestKey: 'dashboard:template-1:selection:0', launch: mocks.requestTemplateLaunch.mock.calls[0]![3] }
      mocks.launchOperation = { target, replaceExisting: true, status: 'error', errorMessage: 'Could not start the plan.' }
      view!.rerender(<DashboardPage />)
      act(() => { vi.advanceTimersByTime(5 * 60_000) })
      expect(within(dock).getByRole('button', { name: '5 min, Change' })).toBeInTheDocument()
      fireEvent.click(within(dock).getByRole('button', { name: 'Try again' }))
      expect(mocks.retryTemplateLaunch).toHaveBeenCalledWith(expect.objectContaining({
        compression: expect.objectContaining({ budgetMin: 5 }),
      }))

      // Past 12:25 Train and its sheet say the time passed, as the session's sheet does.
      act(() => { vi.advanceTimersByTime(10 * 60_000) })
      fireEvent.click(within(dock).getByRole('button', { name: 'Time passed, Change' }))
      expect(within(screen.getByRole('dialog', { name: 'Shorten' })).getByText('That time has passed.')).toBeInTheDocument()
    } finally {
      view?.unmount()
      vi.useRealTimers()
    }
  })

  it('keeps Train as it was while a started plan hands over to the session page', async () => {
    const template = {
      id: 'template-1', userId: 'user-1', name: 'Upper / Lower', createdAt: 1, updatedAt: 2,
      days: [{ name: 'Upper A', exercises: [{ exerciseId: 'bench', exerciseSource: 'global' as const, name: 'Bench Press', sets: 4, targetReps: 8, targetWeight: 70 }] }],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValue([template])
    mocks.launchOperation = { target: { template, dayIndex: 0, requestKey: 'dashboard:template-1:selection:0' }, replaceExisting: false, status: 'pending', errorMessage: null }

    render(<DashboardPage />)
    await screen.findByRole('button', { name: 'Starting…' })
    act(() => useWorkoutStore.getState().hydrateFromDoc({ sessionId: 'started', startedAt: Date.now(), exercises: [] }))

    expect(screen.getByRole('button', { name: 'Starting…' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Return to workout' })).not.toBeInTheDocument()
    expect(screen.getByText('Bench Press')).toBeInTheDocument()
  })

  it('ignores a template failure that arrives after unmount, including its side effects', async () => {
    const templatesRequest = deferred<never>()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockReturnValueOnce(templatesRequest.promise)

    const { unmount } = render(<DashboardPage />)
    await waitFor(() => expect(mocks.getTemplates).toHaveBeenCalledTimes(1))
    unmount()

    await act(async () => templatesRequest.reject(new Error('late templates failure')))

    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('ignores an obsolete template failure after the authenticated user changes', async () => {
    const obsoleteRequest = deferred<never>()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates
      .mockReturnValueOnce(obsoleteRequest.promise)
      .mockResolvedValueOnce([])

    const { rerender } = render(<DashboardPage />)
    await waitFor(() => expect(mocks.getTemplates).toHaveBeenCalledTimes(1))

    act(() => useAuthStore.getState().setUser({ uid: 'user-2' } as User))
    rerender(<DashboardPage />)

    await screen.findByText('No plans yet')
    await act(async () => obsoleteRequest.reject(new Error('obsolete templates failure')))

    expect(screen.getByText('No plans yet')).toBeInTheDocument()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })
})
