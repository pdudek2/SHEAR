import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import type { User } from 'firebase/auth'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import BottomNav from '../../components/BottomNav'
import MobileInteractionProvider from '../../components/MobileInteractionProvider'
import TopNav from '../../components/TopNav'
import { clearWorkoutClosureIntent, writeWorkoutClosureIntent } from '../../lib/workoutClosureIntent'
import { readActiveSessionBackup, writeActiveSessionBackup } from '../../lib/activeSessionBackup'
import type { WorkoutSummary } from '../../lib/workoutService'
import type { WorkoutTemplate } from '../../lib/templateService'
import { workoutClick } from '../../shared/workoutPress'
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
  toastMessage: vi.fn(),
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
  return { ...actual, useLocation: () => ({ key: 'test', pathname: '/dashboard' }), useNavigate: () => mocks.navigate }
})

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: mocks.toastError, message: mocks.toastMessage },
}))

vi.mock('framer-motion', () => ({
  useReducedMotion: () => true,
  useIsPresent: () => true,
  MotionConfig: ({ children }: { children?: ReactNode }) => <>{children}</>,
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
  animate: () => ({ stop: () => undefined }),
  useMotionValue: () => ({ get: () => 0, getVelocity: () => 0, set: () => undefined, jump: () => undefined, stop: () => undefined }),
  useTransform: () => undefined,
  // One component per tag, as in the library: a new one on each access would remount the element on every render.
  motion: new Proxy({} as Record<string, unknown>, {
    get: (made, tag: string | symbol) => {
      if (typeof tag !== 'string') return undefined
      return made[tag] ??= ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
        for (const key of Object.keys(props)) if (/^(initial|animate|exit|transition|layout|while)/.test(key)) delete props[key]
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
    mocks.toastMessage.mockReset()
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
    window.history.replaceState(null, '')
    useDashboardStore.getState().clearSnapshot()
    useWorkoutStore.getState().clearWorkout()
  })

  it('does not speculatively fetch Today background images via Image() on mount when leaving or without a plan', () => {
    const requestedSrcs: string[] = []
    const OriginalImage = globalThis.Image
    class TrackingImage {
      set src(value: string) {
        requestedSrcs.push(value)
      }
    }
    vi.stubGlobal('Image', TrackingImage)
    try {
      mocks.getRecentWorkouts.mockReturnValueOnce(deferred<WorkoutSummary[]>().promise)
      const { unmount } = render(<DashboardPage />)
      unmount()
      expect(requestedSrcs).toEqual([])
    } finally {
      vi.stubGlobal('Image', OriginalImage)
    }
  })

  it('keeps TrainSubNav and Today skeleton shell mounted while the cold dashboard snapshot is loading', () => {
    mocks.getRecentWorkouts.mockReturnValueOnce(deferred<WorkoutSummary[]>().promise)
    render(<DashboardPage />)
    const sections = screen.getByRole('navigation', { name: 'Train sections' })
    expect(within(sections).getByRole('button', { name: 'Today' })).toHaveAttribute('aria-current', 'page')
    expect(document.querySelector('.dashboard-page.today-page.today-skeleton')).not.toBeNull()
    expect(document.querySelector('.today-skeleton-head')).not.toBeNull()
    expect(screen.queryByText('Use your own plan')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Start/ })).not.toBeInTheDocument()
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

    expect(await screen.findByText('Use your own plan')).toBeInTheDocument()
    expect(screen.getByText('From notes, a spreadsheet or another app.')).toBeInTheDocument()
    expect(screen.queryByText('0 of 3')).not.toBeInTheDocument()
    const sections = screen.getByRole('navigation', { name: 'Train sections' })
    expect(within(sections).getByRole('button', { name: 'Today' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getAllByRole('button', { name: 'Plans' })).toEqual([within(sections).getByRole('button', { name: 'Plans' })])

    act(() => useWorkoutStore.setState({ active: { sessionId: 'first', startedAt: 1, exercises: [] } }))
    expect(within(sections).getByRole('button', { name: 'Plans' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Paste a plan' })).toBeNull()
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

  it('offers only the frozen result while Finish is unresolved, even if the active document goes away', async () => {
    const session: ActiveWorkout = {
      sessionId: 'finishing', startedAt: Date.now() - 65_000, label: 'Pull',
      exercises: [
        { exerciseId: 'deadlift', exerciseSource: 'global', name: 'Deadlift', sets: [{ weight: '152.5', reps: '5', done: true }] },
        { exerciseId: 'curl', exerciseSource: 'global', name: 'Curl', sets: [{ weight: '15', reps: '8', done: false }] },
      ],
    }
    const intent = { session, action: 'finish' as const, createdAt: Date.now(), sessionRevision: 'confirmed' }
    const history = deferred<WorkoutSummary[]>()
    useDashboardStore.getState().setSnapshot('user-1', { workouts: [], streak: 0 })
    mocks.getRecentWorkouts.mockResolvedValue([])
    useWorkoutStore.getState().hydrateFromDoc(session)
    writeWorkoutClosureIntent('user-1', intent)
    render(<DashboardPage />)
    const check = await screen.findByRole('button', { name: 'Check save' })
    expect(screen.getByText('Deadlift')).toBeInTheDocument()
    expect(screen.queryByText('Curl')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Shorten|Return to workout/ })).toBeNull()
    act(() => useWorkoutStore.getState().clearWorkout())
    expect(check).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Start/ })).toBeNull()
    fireEvent.click(check)
    expect(mocks.navigate).toHaveBeenCalledWith('/workout/new')
    mocks.getRecentWorkouts.mockReturnValue(history.promise)
    act(() => clearWorkoutClosureIntent('user-1', intent))
    expect(screen.queryByRole('button', { name: /^Start/ })).toBeNull()
    await act(async () => history.resolve([{
      ...pendingWorkout, id: session.sessionId, startedAt: session.startedAt, finishedAt: intent.createdAt, label: session.label!, materialized: true,
    }]))
    expect(await screen.findByRole('button', { name: /View result/ })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Start empty workout' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Check save' })).toBeNull()
  })

  it('does not replace a damaged pending request with Start on Today', async () => {
    mocks.getRecentWorkouts.mockResolvedValue([])
    const key = 'ironlog:workout-closure:user-1'
    localStorage.setItem(key, '{"uid":"user-1","intent":')
    render(<DashboardPage />)
    const open = await screen.findByRole('button', { name: 'Check workout' })
    expect(screen.queryByRole('button', { name: /^Start/ })).toBeNull()
    expect(screen.getByRole('alert')).toBeVisible()
    expect(localStorage.getItem(key)).toBe('{"uid":"user-1","intent":')
    fireEvent.click(open)
    expect(mocks.navigate).toHaveBeenCalledWith('/workout/new')
    localStorage.removeItem(key)
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key })) })
    expect(await screen.findByRole('button', { name: 'Start empty workout' })).toBeVisible()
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
    const secondTap = createEvent.click(workoutCta, { detail: 2, clientX: 185, clientY: 750 })
    const done = workoutClick(() => undefined, 'train')
    done({ detail: 1, clientX: 185, clientY: 750, timeStamp: secondTap.timeStamp - 95 })
    fireEvent(workoutCta, secondTap)
    expect(workoutCta).toBeEnabled()
    expect(mocks.preloadRouteByPath).not.toHaveBeenCalled()

    fireEvent.click(workoutCta)
    fireEvent.click(workoutCta)

    expect(screen.getByRole('button', { name: 'Opening workout…' })).toBeDisabled()
    expect(mocks.preloadRouteByPath).toHaveBeenCalledTimes(1)
    expect(mocks.preloadRouteByPath).toHaveBeenCalledWith('/workout/new')
    expect(mocks.navigate).not.toHaveBeenCalled()

    await act(async () => preload.resolve())

    expect(mocks.navigate).toHaveBeenCalledTimes(1)
    expect(mocks.navigate).toHaveBeenCalledWith('/workout/new', {
      state: { startNew: 'user-1' },
    })
  })

  it.each([
    ['loads', 'another account signs in'],
    ['fails to load', 'another account signs in'],
    ['loads', 'the same account signs in again'],
    ['loads', 'the page closes'],
    ['loads', 'the user leaves while the next page still loads'],
  ])('drops an empty start when its page %s after %s', async (outcome, exit) => {
    const setUser = (uid: string | null) => act(() => useAuthStore.getState().setUser(uid ? { uid } as User : null))
    const preload = deferred<void>()
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.preloadRouteByPath.mockReturnValueOnce(preload.promise)
    window.history.replaceState({ key: 'train' }, '')
    const page = render(<DashboardPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Start empty workout' }))

    if (exit === 'another account signs in') setUser('user-2')
    else if (exit === 'the same account signs in again') { setUser(null); setUser('user-1') }
    else if (exit === 'the page closes') page.unmount()
    else window.history.replaceState({ key: 'progress' }, '')
    await act(async () => {
      if (outcome === 'loads') preload.resolve()
      else preload.reject(new Error('missing chunk'))
    })
    expect(mocks.navigate).not.toHaveBeenCalled()

    if (exit !== 'another account signs in') return
    fireEvent.click(await screen.findByRole('button', { name: 'Start empty workout' }))
    await act(async () => undefined)
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/workout/new', { state: { startNew: 'user-2' } })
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

  it('pairs the next workout with its Start button and links the last result, including after reaching the weekly goal', async () => {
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

    expect(await screen.findByRole('heading', { level: 1, name: 'Pull' })).toBeInTheDocument()
    const previous = screen.getByRole('button', { name: /Push day · 1 set · 45 min/ })
    expect(document.querySelector('.train-fill')).not.toHaveAttribute('data-quiet')
    expect(document.querySelector('.train-plan-row')).toHaveTextContent('Push Pull · Day 2 of 2')
    expect(screen.getByRole('button', { name: 'Change workout' })).toBeEnabled()
    expect(screen.getAllByText('1 of 3')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Start Pull' })).toBeEnabled()
    fireEvent.click(previous)
    expect(mocks.navigate).toHaveBeenCalledWith(`/workout/${done.id}`, { state: { from: 'train', workoutPreview: done, previewUid: 'user-1' } })
    first.unmount()

    mocks.getRecentWorkouts.mockResolvedValue(['a', 'b', 'c'].map((id) => ({ ...done, id })))
    mocks.getTemplates.mockResolvedValue([{ ...plan, days: plan.days.slice(0, 1) }])
    render(<DashboardPage />)
    expect(await screen.findByRole('button', { name: 'Start Push Pull' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Push day · 1 set · 45 min/ })).toBeEnabled()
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
    expect(screen.queryByText('Use your own plan')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Use your own plan')).toBeInTheDocument()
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

    expect(await screen.findByText('Use your own plan')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Paste a plan' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Build a plan/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start empty workout' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: /Try a starter plan/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Day B' }))
    expect(screen.getByText('Romanian Deadlift')).toBeInTheDocument()
    expect(mocks.createTemplate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Use this plan' }))

    expect(await screen.findByRole('button', { name: 'Start workout · Day A' })).toBeInTheDocument()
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
    expect(await screen.findByRole('button', { name: 'Start workout · Upper / Lower' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Upper / Lower' })).toBeInTheDocument()
    expect(screen.queryByText(/Day 1 of 1/)).not.toBeInTheDocument()
    expect(screen.queryByText('Upper')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Plans' })).not.toBeInTheDocument()
    expect(screen.queryByText('Use your own plan')).not.toBeInTheDocument()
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

    const start = await screen.findByRole('button', { name: 'Start workout · Lower A' })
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

    expect(await screen.findByRole('button', { name: 'Start workout · First plan' })).toBeInTheDocument()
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
    fireEvent.click(screen.getByRole('button', { name: 'Start workout · Lower A' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Start workout · Lower A' }))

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

    await screen.findByRole('button', { name: 'Start workout · Upper / Lower' })
    act(() => mocks.targetUnavailable?.({ template, dayIndex: 0 }, []))

    expect(await screen.findByText('Workout no longer available')).toBeInTheDocument()
    expect(screen.getByText('Choose another workout before starting.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start workout · Upper / Lower' })).not.toBeInTheDocument()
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
    expect(screen.getByRole('button', { name: 'Start workout · Ready plan' })).toBeEnabled()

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
    await waitFor(() => expect(mocks.reportedReadinessEntry).toBe(mocks.readinessEntry))
    fireEvent.click(within(dock).getByRole('button', { name: 'Start workout · Upper / Lower' }))

    expect(mocks.requestTemplateLaunch).toHaveBeenCalledWith(
      template,
      0,
      'dashboard:template-1:selection:0',
      { items: expect.any(Array) },
    )
  })

  it('gives the break as the reason under the title and keeps the whole plan at the end of the scale, also on a low check-in', async () => {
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
    const scale = () => within(screen.getByRole('group', { name: 'Training time' })).getAllByRole('button')
    const chosen = () => scale().findIndex((point) => point.getAttribute('aria-pressed') === 'true')
    const count = () => document.querySelector('.today-count')!.textContent
    expect(chosen()).toBe(scale().length - 2)
    expect(count()).toBe('5 of 7 sets')
    fireEvent.click(scale().at(-1)!)
    expect(screen.getByText(/^\d+ days since your last workout$/)).toBeInTheDocument()
    expect(chosen()).toBe(scale().length - 1)
    expect(count()).toBe('7 sets')
    mocks.readinessEntry = { ...day, sleep: 2, mood: 2, soreness: 4 }
    view.rerender(<DashboardPage />)
    await waitFor(() => expect(mocks.reportedReadinessEntry).toBe(mocks.readinessEntry))
    expect(count()).toBe('7 sets')
    expect(screen.queryByText(/rough day/i)).not.toBeInTheDocument()
    fireEvent.click(scale().at(-2)!)
    expect(count()).toBe('5 of 7 sets')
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
    expect(await screen.findByRole('button', { name: 'Start workout · Push' })).toBeInTheDocument()
    // The first fallback carries the profile's creation time, so it cannot beat a choice made on another device.
    await waitFor(() => expect(mocks.saveActivePlan).toHaveBeenCalledWith('user-1', { templateId: 'plan-a', dayId: null, setAt: 1 }))
    first.unmount()

    // Plan B was just edited, so it now comes first in the list.
    mocks.saveActivePlan.mockClear()
    mocks.getTemplates.mockResolvedValueOnce([planB, planA])
    render(<DashboardPage />)

    expect(await screen.findByRole('button', { name: 'Start workout · Push' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start workout · Legs' })).not.toBeInTheDocument()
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
    await screen.findByRole('button', { name: 'Start workout · Upper A' })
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

    expect(await screen.findByRole('button', { name: 'Start workout · Lower A' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start workout · Upper A' })).not.toBeInTheDocument()

    // Starting writes nothing to the profile; a discarded session leaves no workout, so the day is offered again.
    mocks.saveActivePlan.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Start workout · Lower A' }))
    expect(mocks.requestTemplateLaunch).toHaveBeenCalled()
    expect(mocks.saveActivePlan).not.toHaveBeenCalled()
    cleanup()
    render(<DashboardPage />)
    expect(await screen.findByRole('button', { name: 'Start workout · Lower A' })).toBeInTheDocument()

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

    expect(await screen.findByRole('button', { name: 'Start workout · Arms' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start workout · Pull' })).not.toBeInTheDocument()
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
    const startButton = () => screen.queryByRole('button', { name: /^Start workout · (Push|Pull|Legs|Arms)$/ })

    it('shows the loaded day while the profile is re-read, saves nothing until it answers, then follows a newer choice', async () => {
      // The loaded profile names a deleted plan, so Train falls back to a day it would save once the re-read allows it.
      setStoredProfile({ templateId: 'gone', dayId: null, setAt: 5 })
      mocks.getRecentWorkouts.mockResolvedValue([])
      mocks.getTemplates.mockResolvedValue([planA])
      const read = deferred<unknown>()
      mocks.getProfile.mockReturnValueOnce(read.promise)
      render(<DashboardPage />)
      expect(await screen.findByRole('button', { name: 'Start workout · Push' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Change workout' })).toBeEnabled()
      await act(async () => undefined)
      expect(mocks.saveActivePlan).not.toHaveBeenCalled()

      await act(async () => read.resolve({ ...useProfileStore.getState().profile, activePlan: { templateId: 'plan-a', dayId: 'pull', setAt: 50 } }))
      expect(await screen.findByRole('button', { name: 'Start workout · Pull' })).toBeInTheDocument()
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
      expect(await screen.findByRole('button', { name: 'Start workout · Pull' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Change workout' })).toBeEnabled()

      cleanup()
      setStoredProfile({ templateId: 'plan-a', dayId: 'pull', setAt: 5 })
      const read = deferred<unknown>()
      mocks.getProfile.mockReturnValueOnce(read.promise)
      render(<DashboardPage />)
      expect(await screen.findByRole('button', { name: 'Start workout · Pull' })).toBeInTheDocument()
      await act(async () => read.reject(new Error('offline')))
      expect(screen.getByRole('button', { name: 'Start workout · Pull' })).toBeInTheDocument()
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
      const observer = new MutationObserver(() => { const name = startButton()?.getAttribute('aria-label'); if (name) shown.push(name) })
      observer.observe(document.body, { subtree: true, childList: true, characterData: true })
      await act(async () => read.resolve({ ...useProfileStore.getState().profile, activePlan: { templateId: 'plan-new', dayId: null, setAt: 60 } }))
      expect(await screen.findByRole('button', { name: 'Start workout · Legs' })).toBeInTheDocument()
      observer.disconnect()
      // The day does not show the old plan's queue while the new plan is being read.
      expect(new Set(shown)).toEqual(new Set(['Start workout · Legs']))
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
      const observer = new MutationObserver(() => { const name = startButton()?.getAttribute('aria-label'); if (name) shown.push(name) })
      observer.observe(document.body, { subtree: true, childList: true, characterData: true })
      render(<DashboardPage />)
      await waitFor(() => expect(useProfileStore.getState().profile?.activePlan?.templateId).toBe('plan-new'))
      await act(async () => undefined)
      expect(startButton()).toBeNull()

      await act(async () => plans.resolve([planNew, planA]))
      expect(await screen.findByRole('button', { name: 'Start workout · Legs' })).toBeInTheDocument()
      observer.disconnect()
      expect(new Set(shown)).toEqual(new Set(['Start workout · Legs']))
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
      expect(await screen.findByRole('button', { name: 'Start workout · Push' })).toBeEnabled()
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
      fireEvent.click(screen.getByRole('button', { name: 'Select 30 minutes' }))
      expect(screen.queryByRole('group', { name: /^(Superset|Circuit)$/ })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Edit 30 minutes' }))
      const supersets = screen.getByRole('switch', { name: 'Supersets' })
      expect(supersets).not.toBeChecked()
      fireEvent.click(supersets)
      fireEvent.click(screen.getByText('Apply'))
      expect(screen.getAllByRole('group', { name: /^(Superset|Circuit)$/ }).length).toBeGreaterThan(0)
      fireEvent.click(screen.getByText('Undo supersets'))
      expect(screen.queryByRole('group', { name: /^(Superset|Circuit)$/ })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Edit 30 minutes' }))
      fireEvent.change(screen.getByRole('textbox'), { target: { value: '7' } })
      fireEvent.click(screen.getByText('Apply'))
      expect(screen.getAllByRole('button', { name: 'Skip today' })).toHaveLength(1)
      expect(screen.queryByRole('button', { name: /^Start / })).toBeNull()
      const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      try {
        fireEvent.click(screen.getByRole('button', { name: 'Skip today' }), { detail: 1 })
        expect(screen.getByRole('button', { name: 'Skip today' })).toBeEnabled()
      } finally {
        offline.mockRestore()
      }
      act(() => vi.advanceTimersByTime(75))
      fireEvent.click(screen.getByRole('button', { name: /^Use .* min$/ }), { detail: 1 })
      act(() => vi.advanceTimersByTime(180))
      fireEvent.click(screen.getByRole('button', { name: /^Start / }), { detail: 2 })
      expect(mocks.requestTemplateLaunch).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: /^Start / })).toBeEnabled()
      fireEvent.click(screen.getByRole('button', { name: /^Edit .* minutes$/ }))
      act(() => useWorkoutStore.getState().hydrateFromDoc({ sessionId: 'elsewhere', startedAt: Date.now(), exercises: [] }))
      expect(screen.queryByRole('dialog')).toBeNull()
      act(() => useWorkoutStore.setState({ active: null }))
      expect(screen.queryByRole('dialog')).toBeNull()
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
      fireEvent.click(screen.getByRole('button', { name: /switch to finish time/ }))
      fireEvent.click(screen.getByRole('button', { name: /Edit finish time/ }))
      fireEvent.change(document.querySelector('input[type=time]')!, { target: { value: '13:00' } })
      fireEvent.click(screen.getByText('Apply'))
      act(() => { vi.advanceTimersByTime(14 * 60_000 + 1000) })
      const dock = screen.getByRole('region', { name: 'Start' })
      fireEvent.click(within(dock).getByRole('button', { name: /^Start / }))
      expect(mocks.requestTemplateLaunch).toHaveBeenCalledWith(template, 0, 'dashboard:template-1:selection:0', expect.objectContaining({
        compression: expect.objectContaining({ budgetMin: 45 }),
      }))
      const target = { template, dayIndex: 0, requestKey: 'dashboard:template-1:selection:0', launch: mocks.requestTemplateLaunch.mock.calls[0]![3] }
      mocks.launchOperation = { target, replaces: { session: { sessionId: 'active-session', startedAt: 1, exercises: [] }, sessionRevision: 'revision-1' }, status: 'error', errorMessage: 'Could not start the plan.' }
      view!.rerender(<DashboardPage />)
      act(() => { vi.advanceTimersByTime(2 * 60_000) })
      fireEvent.click(within(dock).getByRole('button', { name: 'Try again' }))
      expect(mocks.retryTemplateLaunch).not.toHaveBeenCalled()
      expect(mocks.toastMessage).toHaveBeenCalledWith(expect.stringMatching(/review/i))
      act(() => { vi.advanceTimersByTime(3 * 60_000) })
      fireEvent.click(within(dock).getByRole('button', { name: 'Try again' }))
      expect(mocks.retryTemplateLaunch).toHaveBeenCalledWith(expect.objectContaining({
        compression: expect.objectContaining({ budgetMin: 40 }),
      }))
      act(() => { vi.advanceTimersByTime(41 * 60_000) })
      expect(screen.getByText('Time passed')).toBeVisible()
      expect(within(dock).queryByRole('button', { name: /^Start / })).toBeNull()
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
    mocks.launchOperation = { target: { template, dayIndex: 0, requestKey: 'dashboard:template-1:selection:0' }, replaces: null, status: 'pending', errorMessage: null }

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

    await screen.findByText('Use your own plan')
    await act(async () => obsoleteRequest.reject(new Error('obsolete templates failure')))

    expect(screen.getByText('Use your own plan')).toBeInTheDocument()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('layers previous and initial Today room lights on data-light transitions without speculative image preloads', async () => {
    const plan: WorkoutTemplate = {
      id: 'plan-light',
      userId: 'user-1',
      name: 'Legs',
      createdAt: 1,
      updatedAt: 1,
      days: [{
        id: 'day-legs',
        name: 'Legs',
        exercises: [
          { exerciseId: 'squat', exerciseSource: 'global', name: 'Squat', sets: 5, targetReps: 5, targetWeight: 100 },
          { exerciseId: 'rdl', exerciseSource: 'global', name: 'Romanian Deadlift', sets: 4, targetReps: 8, targetWeight: 80 },
          { exerciseId: 'leg-press', exerciseSource: 'global', name: 'Leg Press', sets: 4, targetReps: 10, targetWeight: 140 },
          { exerciseId: 'leg-curl', exerciseSource: 'global', name: 'Leg Curl', sets: 4, targetReps: 12, targetWeight: 45 },
          { exerciseId: 'calf-raise', exerciseSource: 'global', name: 'Calf Raise', sets: 4, targetReps: 15, targetWeight: 60 },
        ],
      }],
    }
    mocks.getRecentWorkouts.mockResolvedValue([])
    mocks.getTemplates.mockResolvedValue([plan])

    render(<DashboardPage />)

    const scale = await screen.findByRole('group', { name: 'Training time' })
    const lightEl = () => document.querySelector<HTMLElement>('.today-light')!
    const initialLight = lightEl().dataset.light
    expect(initialLight).toBe('full')
    expect(lightEl().dataset.prevLight).toBeUndefined()
    expect(lightEl().dataset.baseLight).toBeUndefined()

    const buttons = within(scale).getAllByRole('button')
    fireEvent.click(buttons[2]!)
    const midLight = lightEl().dataset.light
    expect(midLight).not.toBe('full')
    expect(lightEl().dataset.prevLight).toBe('full')
    expect(lightEl().dataset.baseLight).toBeUndefined()

    fireEvent.click(buttons[0]!)
    const minLight = lightEl().dataset.light
    expect(minLight).toBe('minimum')
    expect(lightEl().dataset.prevLight).toBe(midLight)
    expect(lightEl().dataset.baseLight).toBe('full')

    fireEvent.click(buttons[buttons.length - 1]!)
    expect(lightEl().dataset.light).toBe('full')
    expect(lightEl().dataset.prevLight).toBe('minimum')
    expect(lightEl().dataset.baseLight).toBeUndefined()
  })
})
