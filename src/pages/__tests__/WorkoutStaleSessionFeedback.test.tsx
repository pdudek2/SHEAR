import { createElement, Profiler, type ReactNode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkoutStore, type ActiveWorkout } from '../../store/workoutStore'
import { clearPreviousSessionsCache } from '../../hooks/usePreviousSessions'
import { clearSessionProgressionCache } from '../../hooks/useSessionProgression'
import { readProgressionSessions } from '../../lib/overloadService'
import type { ProgressionSession } from '../../shared/progression'
import { clearWorkoutClosureIntent, writeWorkoutClosureIntent, type WorkoutClosureIntent } from '../../lib/workoutClosureIntent'
import { clearActiveSessionBackup, writeActiveSessionBackup } from '../../lib/activeSessionBackup'
import WorkoutPage from '../WorkoutPage'
import { WorkoutClosureError } from '../../lib/workoutClosureService'

const mocks = vi.hoisted(() => ({
  addExercise: vi.fn(),
  removeExercise: vi.fn(),
  activeSessionSyncStatus: 'idle',
  active: null as ActiveWorkout | null,
  beginClosure: vi.fn(),
  closureIntent: null as WorkoutClosureIntent | null,
  closureState: 'idle',
  continueStaleSession: vi.fn(),
  desktop: false,
  discardWorkoutLifecycle: vi.fn(),
  discardStaleSession: vi.fn(),
  finalizeWorkout: vi.fn(),
  getRecentWorkouts: vi.fn(),
  markClosureError: vi.fn(),
  markClosureUnconfirmed: vi.fn(),
  prepareFinishClosure: vi.fn(),
  ready: true,
  reloadAuthentication: vi.fn(),
  reloadCurrentSession: vi.fn(),
  setLabel: vi.fn(),
  startNewSession: vi.fn(),
  staleSession: { ageLabel: '2 days' } as { ageLabel: string } | null,
  storeActive: undefined as ActiveWorkout | null | undefined,
  storeUid: undefined as string | null | undefined,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastDismiss: vi.fn(),
  toast: vi.fn(),
  user: { uid: 'user-1' } as { uid: string } | null,
}))

vi.mock('../../hooks/useActiveSession', () => ({
  useActiveSession: () => ({
    activeSessionSyncStatus: mocks.activeSessionSyncStatus,
    beginClosure: mocks.beginClosure,
    beginDiscardClosure: (session: ActiveWorkout) => mocks.beginClosure('discard', session),
    closureIntent: mocks.closureIntent,
    closureState: mocks.closureState,
    confirmClosure: vi.fn(),
    continueStaleSession: mocks.continueStaleSession,
    discardStaleSession: mocks.discardStaleSession,
    isBackedUp: () => true,
    markClosureError: mocks.markClosureError,
    markClosureUnconfirmed: mocks.markClosureUnconfirmed,
    prepareFinishClosure: mocks.prepareFinishClosure,
    ready: mocks.ready,
    reloadAuthentication: mocks.reloadAuthentication,
    reloadCurrentSession: mocks.reloadCurrentSession,
    retryActiveSessionSync: vi.fn(),
    startNewSession: mocks.startNewSession,
    staleSession: mocks.staleSession,
  }),
}))

vi.mock('../../lib/workoutLifecycle', () => ({
  discardWorkoutLifecycle: mocks.discardWorkoutLifecycle,
  finishWorkoutLifecycle: ({ request }: { request: () => Promise<unknown> }) => request(),
}))

vi.mock('../../lib/workoutClosureService', () => ({
  finalizeWorkout: mocks.finalizeWorkout,
  WorkoutClosureError: class WorkoutClosureError extends Error {
    readonly kind: 'ambiguous' | 'definitive'
    readonly status?: number
    readonly code?: string

    constructor(
      kind: 'ambiguous' | 'definitive',
      message: string,
      options: { status?: number; code?: string } = {},
    ) {
      super(message)
      this.kind = kind
      this.status = options.status
      this.code = options.code
    }
  },
}))

vi.mock('../../store/authStore', () => ({
  useAuthStore: Object.assign(
    () => ({ user: mocks.user }),
    { getState: () => {
      const uid = mocks.storeUid === undefined ? mocks.user?.uid : mocks.storeUid
      return { user: uid ? { uid } : null }
    } },
  ),
}))

vi.mock('../../store/profileStore', () => ({
  useProfileStore: () => ({ profile: null }),
}))

vi.mock('../../store/workoutStore', async (importOriginal) => {
  const { useWorkoutStore: store } = await importOriginal<typeof import('../../store/workoutStore')>()
  const useWorkoutStore = Object.assign(
    () => ({
      selection: store(state => state.selection),
      active: mocks.active,
      restTimer: null,
      addExercise: mocks.addExercise,
      setLabel: mocks.setLabel,
      startWorkout: vi.fn(),
    }),
    { setState: store.setState, getState: () => ({
      selection: store.getState().selection,
      active: mocks.storeActive === undefined ? mocks.active : mocks.storeActive,
      removeExercise: mocks.removeExercise,
      setExerciseMeta: vi.fn(),
    }) },
  )
  return { useWorkoutStore }
})

vi.mock('../../lib/workoutService', () => ({
  getRecentWorkouts: mocks.getRecentWorkouts,
}))

vi.mock('../../lib/userExercisesService', () => ({
  getUserExercises: () => new Promise(() => undefined),
}))

vi.mock('../../lib/exerciseDetailService', () => ({
  getExerciseSessions: vi.fn().mockResolvedValue([]),
}))

vi.mock('../../lib/overloadService', () => ({
  readProgressionSessions: vi.fn().mockResolvedValue([]),
}))

vi.mock('../../lib/readinessService', () => ({
  getReadiness: vi.fn().mockResolvedValue(null),
}))

vi.mock('../../lib/templateService', () => ({
  getTemplate: vi.fn().mockResolvedValue(null),
}))

vi.mock('../../hooks/useMediaQuery', () => ({ useMediaQuery: () => mocks.desktop }))
vi.mock('../../components/MobileInteractionProvider', () => ({
  useMobileInteraction: () => ({ compactFixedUi: false, visualViewportHeight: 844 }),
  useSyncMobileFocus: () => () => undefined,
}))
vi.mock('../../router/pageLoaders', () => ({
  preloadRouteByPath: vi.fn(),
  loadWorkoutDetailPage: vi.fn().mockRejectedValue(new Error('Summary unavailable offline')),
}))
vi.mock('../../components/ExercisePicker', () => ({ default: () => null }))
vi.mock('../../components/workout/WorkoutExerciseLedgerItem', () => ({
  default: ({ exerciseIndex, fallbackExercise, open, onOpen, onRemoveExercise }: { exerciseIndex: number; fallbackExercise: { name: string } | null; open: boolean; onOpen(index: number): void; onRemoveExercise(index: number): void }) => (open
    ? <button onClick={() => onRemoveExercise(exerciseIndex)}>Remove exercise {fallbackExercise?.name}</button>
    : <button onClick={() => onOpen(exerciseIndex)}>{fallbackExercise?.name}</button>
  ),
}))

vi.mock('sonner', () => ({
  toast: Object.assign(mocks.toast, { error: mocks.toastError, success: mocks.toastSuccess, dismiss: mocks.toastDismiss }),
}))

vi.mock('framer-motion', () => {
  // One component per tag: a fresh function per access would remount every motion subtree on each render.
  const components = new Map<string, (props: { children?: ReactNode } & Record<string, unknown>) => ReactNode>()
  return {
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
  motion: new Proxy({}, {
    get: (_target, tag: string | symbol) => {
      if (typeof tag !== 'string') return undefined
      if (!components.has(tag)) components.set(tag, ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
        delete props.initial
        delete props.animate
        delete props.exit
        delete props.transition
        delete props.whileTap
        return createElement(tag, props, children)
      })
      return components.get(tag)
    },
  }),
  animate: () => ({ stop: () => undefined }),
  useMotionValue: () => ({ getVelocity: () => 0, get: () => 0, set: () => undefined, jump: () => undefined, stop: () => undefined }),
  useTransform: () => undefined,
  useIsPresent: () => true,
  useReducedMotion: () => true,
  }
})

function renderStaleSessionPage() {
  return render(
    <MemoryRouter>
      <WorkoutPage />
    </MemoryRouter>,
  )
}

function pendingHistory() {
  let resolve!: (sessions: ProgressionSession[]) => void
  const promise = new Promise<ProgressionSession[]>((done) => { resolve = done })
  return { promise, resolve }
}

function WorkoutResultRoute() {
  const location = useLocation()
  const state = location.state as {
    workoutResult?: { workoutId?: unknown; status?: unknown }
  } | null

  return (
    <output data-testid="workout-result-route">
      {location.pathname}|{String(state?.workoutResult?.workoutId)}|{String(state?.workoutResult?.status)}
    </output>
  )
}

beforeEach(() => useWorkoutStore.setState({ selection: null }))

describe('WorkoutPage stale-session feedback', () => {
  beforeEach(() => {
    clearPreviousSessionsCache()
    clearSessionProgressionCache()
    mocks.addExercise.mockReset()
    mocks.removeExercise.mockReset()
    mocks.activeSessionSyncStatus = 'idle'
    mocks.active = null
    mocks.beginClosure.mockReset()
    mocks.closureIntent = null
    mocks.closureState = 'idle'
    mocks.continueStaleSession.mockReset()
    mocks.desktop = false
    mocks.discardWorkoutLifecycle.mockReset()
    mocks.discardStaleSession.mockReset()
    mocks.finalizeWorkout.mockReset()
    mocks.getRecentWorkouts.mockReset().mockImplementation(() => new Promise(() => undefined))
    vi.mocked(readProgressionSessions).mockReset().mockResolvedValue([])
    mocks.markClosureError.mockReset()
    mocks.markClosureUnconfirmed.mockReset()
    mocks.prepareFinishClosure.mockReset()
    mocks.ready = true
    mocks.reloadAuthentication.mockReset()
    mocks.reloadCurrentSession.mockReset()
    mocks.setLabel.mockReset()
    mocks.startNewSession.mockReset()
    mocks.staleSession = { ageLabel: '2 days' }
    mocks.storeActive = undefined
    mocks.storeUid = undefined
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.toastDismiss.mockReset()
    mocks.toast.mockReset().mockImplementation((_message, options) => options.id ?? 1)
    mocks.user = { uid: 'user-1' }
  })

  it('minimizes an idle session without changing its workout data', () => {
    const session: ActiveWorkout = {
      sessionId: 'session-minimize',
      startedAt: 500,
      label: 'Push',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '80', reps: '5', done: true }],
      }],
    }
    mocks.active = session
    mocks.staleSession = null

    render(
      <MemoryRouter initialEntries={['/workout/new']}>
        <Routes>
          <Route path="/workout/new" element={<WorkoutPage />} />
          <Route path="/dashboard" element={<output>Dashboard route</output>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByText('Your workout keeps running')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back to Train' }))

    expect(screen.getByText('Dashboard route')).toBeInTheDocument()
    expect(mocks.active).toEqual(session)
    expect(mocks.beginClosure).not.toHaveBeenCalled()
    expect(mocks.startNewSession).not.toHaveBeenCalled()
  })

  it('opens on the Shorten sheet when Train sends it there, and takes that out of the history entry', () => {
    mocks.active = {
      sessionId: 'session-cut',
      startedAt: Date.now() - 60_000,
      label: 'Push',
      exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: [{ weight: '80', reps: '5', done: true }, { weight: '80', reps: '5', done: false }] }],
    }
    mocks.staleSession = null
    function RouteState() {
      const navigate = useNavigate()
      return <output data-testid="route-state" onClick={() => { void navigate('/workout/new', { state: { cut: 'session-cut' } }) }}>{JSON.stringify(useLocation().state)}</output>
    }
    const page = () => (
      <>
        <WorkoutPage />
        <RouteState />
      </>
    )

    const first = render(<MemoryRouter initialEntries={[{ pathname: '/workout/new', state: { cut: 'session-cut' } }]}>{page()}</MemoryRouter>)
    expect(screen.getByRole('dialog', { name: 'Adjust time' })).toBeInTheDocument()
    expect(screen.getByTestId('route-state')).toHaveTextContent('null')

    // Train's tap can also arrive once the page is up, after a tap on Return to workout.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Adjust time' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('route-state'))
    expect(screen.getByRole('dialog', { name: 'Adjust time' })).toBeInTheDocument()
    first.unmount()

    // The session Train showed is gone and another stands in its place: no sheet over it.
    render(<MemoryRouter initialEntries={[{ pathname: '/workout/new', state: { cut: 'session-gone' } }]}>{page()}</MemoryRouter>)
    expect(screen.queryByRole('dialog', { name: 'Adjust time' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Shorten' })).toBeInTheDocument()
  })

  it('keeps minimize unavailable while session closure is locked', () => {
    mocks.active = {
      sessionId: 'session-closing',
      startedAt: 500,
      label: 'Push',
      exercises: [],
    }
    mocks.staleSession = null
    mocks.closureState = 'submitting'

    renderStaleSessionPage()

    expect(screen.getByRole('button', { name: 'Back to Train' })).toBeDisabled()
  })

  it('presents authoritative absence as a direct new-workout entry', () => {
    mocks.staleSession = null
    renderStaleSessionPage()

    expect(screen.getByRole('heading', { name: 'New workout' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Start a new session' }))
    expect(mocks.startNewSession).toHaveBeenCalledOnce()
  })

  it.each([
    ['starts once for the account that asked', 'user-1', 'user-1', 1],
    ['starts nothing for another account', 'user-1', 'user-2', 0],
    ['starts nothing from an entry that names no account', true, 'user-1', 0],
  ])('%s when the session read ends, and clears the history entry', (_name, startNew, uid, starts) => {
    mocks.staleSession = null
    mocks.ready = false
    mocks.user = { uid }
    function RouteState() {
      return <output data-testid="route-state">{JSON.stringify(useLocation().state)}</output>
    }
    const tree = () => <MemoryRouter initialEntries={[{ pathname: '/workout/new', state: { startNew } }]}><WorkoutPage /><RouteState /></MemoryRouter>
    const view = render(tree())
    expect(mocks.startNewSession).not.toHaveBeenCalled()

    mocks.ready = true
    view.rerender(tree())

    expect(mocks.startNewSession).toHaveBeenCalledTimes(starts)
    expect(screen.getByTestId('route-state')).toHaveTextContent('null')
  })

  it('says the start failed instead of returning silently to the entry screen', () => {
    mocks.staleSession = null
    mocks.activeSessionSyncStatus = 'failed'
    renderStaleSessionPage()

    expect(screen.getByRole('alert')).toHaveTextContent('Could not start the workout. Check your connection and try again.')
    expect(screen.getByRole('button', { name: 'Start a new session' })).toBeEnabled()
  })

  it('keeps recent exercises as flat source-aware add actions', async () => {
    mocks.active = {
      sessionId: 'session-empty',
      startedAt: Date.now(),
      templateId: null,
      label: '',
      exercises: [],
    }
    mocks.staleSession = null
    mocks.getRecentWorkouts.mockResolvedValue([
      {
        exercises: [
          {
            exerciseId: 'bench-press',
            exerciseSource: 'global',
            name: 'Bench Press',
            sets: [],
          },
          {
            exerciseId: 'custom-row',
            exerciseSource: 'user',
            name: 'Wiosłowanie na wyciągu',
            sets: [],
          },
        ],
      },
    ])
    renderStaleSessionPage()

    expect(await screen.findByRole('heading', { name: 'Recently used' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Add exercise' })).toHaveLength(1)
    expect(screen.queryByText(/Użyte .* w ostatnich sesjach/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Wiosłowanie na wyciągu/ }))
    expect(mocks.addExercise).toHaveBeenCalledWith('custom-row', 'Wiosłowanie na wyciągu', 'user')
  })

  it('checks a superset partner’s weight without redrawing the current set when the partner’s history arrives', async ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    onTestFinished(() => { vi.useRealTimers() })
    const bench = {
      exerciseId: 'bench-press', name: 'Bench Press', group: 'pair',
      sets: [{ weight: '100', reps: '8', done: false }],
    }
    mocks.active = {
      sessionId: 'paired', startedAt: Date.now(),
      exercises: [
        { ...bench, clientId: 'first', exerciseSource: 'global' },
        { ...bench, clientId: 'second', exerciseSource: 'user', name: 'Custom Press' },
      ],
    }
    mocks.staleSession = null
    const partner = pendingHistory()
    vi.mocked(readProgressionSessions).mockImplementation(async (_, __, source) => source === 'user' ? partner.promise : [])
    let commits = 0
    await act(async () => {
      render(<MemoryRouter><Profiler id="session" onRender={() => { commits++ }}><WorkoutPage /></Profiler></MemoryRouter>)
    })
    const before = commits
    await act(async () => partner.resolve([{ finishedAt: Date.now(), sets: [{ weight: 40, reps: 8 }] }]))
    expect(commits).toBe(before)

    fireEvent.click(screen.getByRole('button', { name: 'Mark set 1B for Custom Press' }))
    const [message, question] = mocks.toast.mock.lastCall!
    expect(message).toContain('40 kg')
    act(() => question.cancel.onClick())
    expect(screen.getByRole('spinbutton', { name: /Weight, Custom Press/ })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Apply' })).toBeVisible()
  })

  it.each(['account', 'session'])('keeps late progression results and dismissed suggestions with their %s', async (change) => {
    mocks.active = {
      sessionId: 'first', startedAt: Date.now(),
      exercises: [{
        exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press',
        sets: [{ weight: '60', reps: '8', done: false }],
      }],
    }
    mocks.staleSession = null
    const original = pendingHistory()
    vi.mocked(readProgressionSessions).mockReturnValueOnce(original.promise)
    const page = renderStaleSessionPage()
    const switchTo = async (id: string) => {
      if (change === 'account') mocks.user = { uid: id }
      else mocks.active = { ...mocks.active!, sessionId: id }
      await act(async () => page.rerender(<MemoryRouter><WorkoutPage /></MemoryRouter>))
    }
    await switchTo('second')
    await act(async () => original.resolve([{ finishedAt: Date.now(), sets: [{ weight: 80, reps: 8 }] }]))
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument()

    vi.mocked(readProgressionSessions).mockResolvedValue([{ finishedAt: Date.now(), sets: [{ weight: 70, reps: 8 }] }])
    await switchTo('third')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss suggestion' }))
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument()
    await switchTo('fourth')
    expect(screen.getByRole('button', { name: 'Apply' })).toBeVisible()
  })

  it('never applies an external load increase to a machine that supplies assistance', async () => {
    const machine = { exerciseId: 'assisted-pull-up', name: 'Assisted Pull-up', sets: [{ weight: '30', reps: '8', done: false }] }
    mocks.active = { sessionId: 'help', startedAt: Date.now(), exercises: [{ ...machine, exerciseSource: 'global' }] }
    mocks.staleSession = null
    vi.mocked(readProgressionSessions).mockResolvedValue([{ finishedAt: Date.now(), sets: [{ weight: 30, reps: 8 }] }])
    const page = await act(async () => renderStaleSessionPage())
    expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument()
    mocks.active = { ...mocks.active, exercises: [{ ...machine, exerciseSource: 'user' }] }
    await act(async () => page.rerender(<MemoryRouter><WorkoutPage /></MemoryRouter>))
    expect(screen.getByRole('button', { name: 'Apply' })).toBeVisible()
  })

  it('uses the new source’s progression after another device replaces a movement in place', async () => {
    const bench = { exerciseId: 'bench-press', name: 'Bench Press', sets: [{ weight: '60', reps: '8', done: false }] }
    mocks.active = {
      sessionId: 'workout', startedAt: Date.now(),
      exercises: [{ ...bench, exerciseSource: 'global' }],
    }
    mocks.staleSession = null
    vi.mocked(readProgressionSessions).mockImplementation(async (_, __, source) =>
      source === 'user' ? [{ finishedAt: Date.now(), sets: [{ weight: 55, reps: 8 }] }] : [])
    const page = renderStaleSessionPage()
    mocks.active = { ...mocks.active, exercises: [{ ...bench, exerciseSource: 'user' }] }
    await act(async () => page.rerender(<MemoryRouter><WorkoutPage /></MemoryRouter>))
    expect(screen.getByRole('button', { name: 'Apply' })).toBeVisible()
  })

  it('offers a safe retry instead of unlocking an unconfirmed session', () => {
    mocks.activeSessionSyncStatus = 'failed'
    mocks.ready = false
    mocks.staleSession = null
    renderStaleSessionPage()

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the current session.')
    expect(screen.queryByText('Preparing workout...')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(mocks.reloadAuthentication).toHaveBeenCalledOnce()
  })

  it('keeps an owned non-stale resumed session visible (inert) instead of flashing the skeleton while confirming', () => {
    localStorage.clear()
    const session: ActiveWorkout = {
      sessionId: 'owned-resume',
      startedAt: Date.now() - 60_000,
      label: 'Push',
      exercises: [{
        clientId: 'ex-1',
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ clientId: 's-1', weight: '80', reps: '8', done: false }],
      }],
    }
    writeActiveSessionBackup('user-1', session, { baseRevision: 'rev-1', unsynced: false })
    mocks.active = session
    mocks.ready = false
    mocks.staleSession = null
    mocks.activeSessionSyncStatus = 'idle'
    mocks.closureState = 'idle'

    const first = renderStaleSessionPage()
    expect(screen.queryByText('Preparing workout...')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Active session: Push' })).toBeInTheDocument()
    expect(document.querySelector('[inert]')).not.toBeNull()
    first.unmount()

    clearActiveSessionBackup('user-1', 'owned-resume')
    const second = renderStaleSessionPage()
    expect(screen.getByText('Preparing workout...')).toBeInTheDocument()
    second.unmount()

    const stale = { ...session, startedAt: Date.now() - 24 * 60 * 60 * 1000 }
    writeActiveSessionBackup('user-1', stale, { baseRevision: 'rev-1', unsynced: false })
    mocks.active = stale
    renderStaleSessionPage()
    expect(screen.getByText('Preparing workout...')).toBeInTheDocument()
    clearActiveSessionBackup('user-1', 'owned-resume')
  })

  it('does not show feedback for an ignored continuation', async () => {
    mocks.continueStaleSession.mockResolvedValue({ status: 'ignored' })
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(mocks.continueStaleSession).toHaveBeenCalledTimes(1))

    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('shows success only for a completed continuation', async () => {
    mocks.continueStaleSession.mockResolvedValue({ status: 'completed' })
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Saved session resumed with a refreshed timer.',
    ))
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('keeps assistance and open sets out of the running volume', () => {
    mocks.desktop = true
    mocks.staleSession = null
    mocks.active = {
      sessionId: 'session-assisted',
      startedAt: 500,
      label: 'Pull',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '65', reps: '8', done: true }, { weight: '65', reps: '8', done: false }],
      }, {
        exerciseId: 'assisted-pull-up',
        exerciseSource: 'global',
        name: 'Assisted Pull-up',
        sets: [{ weight: '80', reps: '8', done: true }],
      }],
    }

    renderStaleSessionPage()
    fireEvent.click(screen.getAllByRole('button', { name: 'More workout options' })[0])

    expect(document.querySelector('.workout-options-summary')).toHaveTextContent('520 kg · heaviest 65 kg')
  })

  it('clamps the elapsed timer when the active session starts in the future', () => {
    const now = new Date('2026-08-31T01:12:00+02:00').getTime()
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now)
    mocks.staleSession = null
    mocks.active = {
      sessionId: 'session-future',
      startedAt: now + 30 * 60_000,
      templateId: null,
      label: 'Push',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '85', reps: '5', done: false }],
      }],
    }

    renderStaleSessionPage()

    expect(screen.getByTestId('elapsed-session-timer')).toHaveTextContent('0m')
    nowSpy.mockRestore()
  })

  it('shows sync retry feedback when the refreshed stale session cannot be persisted', async () => {
    mocks.continueStaleSession.mockResolvedValue({ status: 'sync_failed' })
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(
      'Session restored locally. Retry sync.',
    ))
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('does not show feedback for an ignored discard', async () => {
    mocks.discardStaleSession.mockResolvedValue({ status: 'ignored' })
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Discard and start again' }))
    await waitFor(() => expect(mocks.discardStaleSession).toHaveBeenCalledTimes(1))

    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('shows success for a completed discard', async () => {
    mocks.discardStaleSession.mockResolvedValue({ status: 'discarded', replacement: {} })
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Discard and start again' }))

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Old session discarded. Starting fresh.',
    ))
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('does not expose manual server-state repair for an unconfirmed closure', () => {
    mocks.active = {
      sessionId: 'session-1',
      startedAt: Date.now(),
      templateId: null,
      label: 'Push',
      exercises: [],
    }
    mocks.closureState = 'closure_unconfirmed'
    mocks.staleSession = null
    renderStaleSessionPage()

    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Wczytaj aktualny stan' })).not.toBeInTheDocument()
  })

  it.each([true, false])('retries the persisted revision after an ambiguous finish (active snapshot present: %s)', async (present) => {
    const session: ActiveWorkout = {
      sessionId: 'session-recovery',
      startedAt: Date.now(),
      templateId: null,
      label: 'Push',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '80', reps: '5', done: true }],
      }],
    }
    const preparedIntent: WorkoutClosureIntent = {
      action: 'finish',
      session,
      createdAt: 1_797_000_000_000,
      sessionRevision: 'revision-recovery',
    }
    mocks.active = present ? session : null
    mocks.closureIntent = preparedIntent
    mocks.closureState = 'closure_unconfirmed'
    mocks.staleSession = null
    mocks.beginClosure.mockReturnValue(preparedIntent)
    mocks.finalizeWorkout.mockResolvedValue({
      workoutId: session.sessionId,
      status: 'materialized',
    })
    renderStaleSessionPage()
    expect(mocks.finalizeWorkout).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('Save not confirmed')
    expect(screen.queryByRole('button', { name: 'Finish workout' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Finish' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start a new session' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Check save' }))

    await waitFor(() => expect(mocks.finalizeWorkout).toHaveBeenCalledWith(
      'session-recovery',
      'revision-recovery',
      preparedIntent.createdAt,
    ))
    expect(mocks.prepareFinishClosure).not.toHaveBeenCalled()
  })

  it.each([
    ['a discard', 'discard'],
    ['a finish without its revision', 'finish'],
  ] as const)('leaves %s pending from a reload to the user', async (_, action) => {
    const session: ActiveWorkout = {
      sessionId: 'session-waiting',
      startedAt: Date.now(),
      templateId: null,
      label: 'Push',
      exercises: [],
    }
    const storedIntent: WorkoutClosureIntent = { action, session, createdAt: 1_797_000_000_000 }
    writeWorkoutClosureIntent('user-1', storedIntent)
    mocks.active = session
    mocks.closureIntent = storedIntent
    mocks.closureState = 'closure_unconfirmed'
    if (action === 'finish') mocks.activeSessionSyncStatus = 'unsaved'
    mocks.staleSession = null
    mocks.beginClosure.mockReturnValue(storedIntent)
    try {
      renderStaleSessionPage()
      expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible()
      expect(screen.queryByRole('button', { name: 'Retry sync' })).not.toBeInTheDocument()
      expect(mocks.beginClosure).not.toHaveBeenCalled()
      expect(mocks.finalizeWorkout).not.toHaveBeenCalled()
      expect(mocks.discardWorkoutLifecycle).not.toHaveBeenCalled()
    } finally {
      clearWorkoutClosureIntent('user-1', storedIntent)
    }
  })

  it.each(['finish', 'unmount'])('closes an open weight question on %s', async (action) => {
    mocks.staleSession = null
    mocks.active = {
      sessionId: 'with-question', startedAt: Date.now(),
      exercises: [{
        exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press',
        sets: [{ weight: '', reps: '8', done: false }],
      }],
    }
    const { rerender, unmount } = renderStaleSessionPage()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Log set 1 for Bench Press' })) })
    const id = mocks.toast.mock.results[0]!.value
    if (action === 'finish') {
      mocks.closureState = 'submitting'
      rerender(<MemoryRouter><WorkoutPage /></MemoryRouter>)
    } else unmount()
    expect(mocks.toastDismiss).toHaveBeenCalledWith(id)
  })

  it('sends a finish left pending by a reload once on its own', async () => {
    const session: ActiveWorkout = {
      sessionId: 'session-reloaded',
      startedAt: Date.now(),
      templateId: null,
      label: 'Push',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '80', reps: '5', done: true }],
      }],
    }
    const storedIntent: WorkoutClosureIntent = {
      action: 'finish',
      session,
      createdAt: 1_797_000_000_000,
      sessionRevision: 'revision-reloaded',
    }
    writeWorkoutClosureIntent('user-1', storedIntent)
    mocks.active = session
    mocks.closureIntent = storedIntent
    mocks.closureState = 'closure_unconfirmed'
    mocks.staleSession = null
    // The closure state goes through the same cycle as in the hook: submitting, then unconfirmed again
    mocks.beginClosure.mockImplementation(() => {
      mocks.closureState = 'submitting'
      return storedIntent
    })
    mocks.markClosureUnconfirmed.mockImplementation(() => { mocks.closureState = 'closure_unconfirmed' })
    // The lifecycle turns an ambiguous failure into this result
    let answer: (result: { status: 'closure_unconfirmed' }) => void = () => undefined
    mocks.finalizeWorkout.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const focused: string[] = []
    const focus = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement) {
      focused.push(this.getAttribute('role') ?? this.tagName)
    })
    try {
      const { rerender } = renderStaleSessionPage()
      await waitFor(() => expect(mocks.finalizeWorkout).toHaveBeenCalledWith('session-reloaded', 'revision-reloaded', storedIntent.createdAt))
      expect(screen.queryByText('Save not confirmed')).toBeNull()
      expect(focused).not.toContain('alert')
      answer({ status: 'closure_unconfirmed' })
      await waitFor(() => expect(mocks.markClosureUnconfirmed).toHaveBeenCalled())
      rerender(createElement(MemoryRouter, null, createElement(WorkoutPage)))
      expect(await screen.findByRole('button', { name: 'Check save' })).toBeVisible()
      expect(focused).toContain('alert')
      expect(mocks.finalizeWorkout).toHaveBeenCalledOnce()
    } finally {
      focus.mockRestore()
      clearWorkoutClosureIntent('user-1', storedIntent)
    }
  })

  it.each(['materialized', 'projection_pending'] as const)(
    'opens the confirmed workout result after a %s finish',
    async (status) => {
      const session: ActiveWorkout = {
        sessionId: `session-${status}`,
        startedAt: Date.now(),
        templateId: null,
        label: 'Push',
        exercises: [{
          exerciseId: 'bench-press',
          exerciseSource: 'global',
          name: 'Bench Press',
          sets: [{ weight: '80', reps: '5', done: true }],
        }],
      }
      const intent = { action: 'finish' as const, session, createdAt: Date.now() }
      mocks.active = session
      mocks.staleSession = null
      mocks.beginClosure.mockReturnValue(intent)
      mocks.prepareFinishClosure.mockResolvedValue({ status: 'ready', sessionRevision: 'revision-1' })
      mocks.finalizeWorkout.mockResolvedValue({ workoutId: 'confirmed-workout', status })

      render(
        <MemoryRouter initialEntries={['/workout/new']}>
          <Routes>
            <Route path="/workout/new" element={<WorkoutPage />} />
            <Route path="/workout/:id" element={<WorkoutResultRoute />} />
          </Routes>
        </MemoryRouter>,
      )

      fireEvent.click(screen.getByRole('button', { name: 'Finish' }))

      expect(await screen.findByTestId('workout-result-route')).toHaveTextContent(
        `/workout/confirmed-workout|confirmed-workout|${status}`,
      )
      expect(mocks.finalizeWorkout).toHaveBeenCalledOnce()
    },
  )

  it('shows precise feedback after reloading a session changed on another device', async () => {
    const session: ActiveWorkout = {
      sessionId: 'session-changed',
      startedAt: Date.now(),
      templateId: null,
      label: 'Push',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '80', reps: '5', done: true }],
      }],
    }
    const conflict = new WorkoutClosureError('definitive', 'changed', {
      code: 'active_session_changed',
      status: 409,
    })
    mocks.active = session
    mocks.staleSession = null
    mocks.beginClosure.mockReturnValue({ action: 'finish', session, createdAt: Date.now() })
    mocks.prepareFinishClosure.mockResolvedValue({ status: 'ready', sessionRevision: 'stale-revision' })
    mocks.finalizeWorkout.mockRejectedValue(conflict)
    mocks.markClosureError.mockResolvedValue('active_session_changed')
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(
      'The session changed on another device. Check the data and finish it again.',
    ))
    expect(mocks.markClosureError).toHaveBeenCalledWith(conflict)
    expect(mocks.markClosureUnconfirmed).not.toHaveBeenCalled()
  })

  it('does not claim reconciliation when the authoritative conflict reload fails', async () => {
    const session: ActiveWorkout = {
      sessionId: 'session-changed',
      startedAt: Date.now(),
      templateId: null,
      label: 'Push',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '80', reps: '5', done: true }],
      }],
    }
    const conflict = new WorkoutClosureError('definitive', 'changed', {
      code: 'active_session_changed',
      status: 409,
    })
    mocks.active = session
    mocks.staleSession = null
    mocks.beginClosure.mockReturnValue({ action: 'finish', session, createdAt: Date.now() })
    mocks.prepareFinishClosure.mockResolvedValue({ status: 'ready', sessionRevision: 'stale-revision' })
    mocks.finalizeWorkout.mockRejectedValue(conflict)
    mocks.markClosureError.mockResolvedValue(null)
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))

    await waitFor(() => expect(mocks.markClosureError).toHaveBeenCalledWith(conflict))
    expect(mocks.toastError).not.toHaveBeenCalledWith(
      'The session changed on another device. Check the data and finish it again.',
    )
    expect(mocks.markClosureUnconfirmed).not.toHaveBeenCalled()
  })

  it('offers only authoritative reload while a revision conflict remains unresolved', () => {
    mocks.active = {
      sessionId: 'session-changed',
      startedAt: Date.now(),
      templateId: null,
      label: 'Stale local session',
      exercises: [],
    }
    mocks.activeSessionSyncStatus = 'failed'
    mocks.closureState = 'active_session_changed'
    mocks.staleSession = null
    renderStaleSessionPage()

    expect(screen.getByRole('alert')).toHaveTextContent('The session changed on another device.')
    expect(screen.queryByRole('button', { name: 'Retry sync' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Load current session' }))

    expect(mocks.reloadCurrentSession).toHaveBeenCalledOnce()
    expect(mocks.prepareFinishClosure).not.toHaveBeenCalled()
    expect(mocks.finalizeWorkout).not.toHaveBeenCalled()
  })

  it('brings an unsaved finish into view and finishes again from there', async () => {
    const session: ActiveWorkout = {
      sessionId: 'session-offline', startedAt: Date.now(), templateId: null, label: 'Push',
      exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: [{ weight: '80', reps: '5', done: true }] }],
    }
    mocks.active = session
    mocks.staleSession = null
    mocks.activeSessionSyncStatus = 'failed'
    mocks.beginClosure.mockReturnValue({ action: 'finish', session, createdAt: Date.now() })
    mocks.prepareFinishClosure.mockResolvedValue({ status: 'failed' })
    renderStaleSessionPage()
    expect(screen.getByRole('alert')).not.toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus())
    expect(screen.getByRole('alert')).toHaveTextContent('Could not finish the workout.')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(mocks.prepareFinishClosure).toHaveBeenCalledTimes(2))
    expect(mocks.finalizeWorkout).not.toHaveBeenCalled()
  })

  it('does not finalize when finish preparation was superseded', async () => {
    const session: ActiveWorkout = {
      sessionId: 'session-superseded',
      startedAt: Date.now(),
      templateId: null,
      label: 'Push',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '80', reps: '5', done: true }],
      }],
    }
    const intent: WorkoutClosureIntent = {
      action: 'finish',
      session,
      createdAt: Date.now(),
    }
    mocks.active = session
    mocks.staleSession = null
    mocks.beginClosure.mockReturnValue(intent)
    mocks.prepareFinishClosure.mockResolvedValue({ status: 'failed' })
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))

    await waitFor(() => expect(mocks.prepareFinishClosure).toHaveBeenCalledWith(intent))
    expect(mocks.finalizeWorkout).not.toHaveBeenCalled()
  })

  it('does not finalize entered unfinished sets without confirmation', async ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    onTestFinished(() => { vi.useRealTimers() })
    mocks.staleSession = null
    mocks.active = {
      sessionId: 'finish-review', startedAt: Date.now(), templateId: null,
      exercises: [{
        clientId: 'bench', exerciseId: 'bench-press', exerciseSource: 'global',
        name: 'Bench Press', sets: [
          { clientId: 's1', weight: '60', reps: '8', done: true },
          { clientId: 's2', weight: '60', reps: '8', done: false },
        ],
      }],
    }
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))

    const dialog = await screen.findByRole('dialog', { name: 'Finish workout?' })
    expect(dialog).toHaveTextContent('1 of 2 sets logged')
    expect(dialog).toHaveTextContent('< 1 min')
    act(() => vi.advanceTimersByTime(60_000))
    expect(dialog).toHaveTextContent('· 1 min')
    expect(dialog).toHaveTextContent('Bench Press')
    expect(screen.getByRole('button', { name: 'Discard workout' })).toBeVisible()
    expect(mocks.beginClosure).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Keep training' }))
    expect(mocks.beginClosure).not.toHaveBeenCalled()
    expect(mocks.active.exercises[0].sets).toHaveLength(2)
  })

  it('cannot turn template defaults into logged sets, and a draft change cancels a discard', () => {
    mocks.staleSession = null
    const session: ActiveWorkout = {
      sessionId: 'prefilled', startedAt: Date.now(), templateId: null,
      exercises: [{ clientId: 'bench', exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press',
        sets: [{ clientId: 's1', weight: '60', reps: '8', done: false }] }],
    }
    mocks.active = session
    const view = renderStaleSessionPage()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    expect(screen.queryByRole('button', { name: /and finish/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Discard workout' }))
    expect(screen.getByRole('dialog', { name: 'Discard workout?' })).toBeInTheDocument()
    expect(mocks.beginClosure).not.toHaveBeenCalled()
    mocks.active = { ...session, exercises: [{ ...session.exercises[0], sets: [{ ...session.exercises[0].sets[0], done: true }] }] }
    view.rerender(<MemoryRouter><WorkoutPage /></MemoryRouter>)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps an incomplete workout after Escape cancellation', async () => {
    mocks.staleSession = null
    mocks.active = {
      sessionId: 'cancel-Escape', startedAt: Date.now(), templateId: null,
      exercises: [{ exerciseId: 'bench', exerciseSource: 'global', name: 'Bench', sets: [
        { weight: '60', reps: '8', done: true },
        { weight: '', reps: '', done: false },
      ] }],
    }
    renderStaleSessionPage()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('dialog', { name: 'Finish workout?' })

    fireEvent.keyDown(document, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Finish workout?' })).not.toBeInTheDocument())
    expect(mocks.beginClosure).not.toHaveBeenCalled()
  })

  it.each(['session', 'account', 'missing session', 'missing account'])(
    'cannot finalize after the %s changes while confirmation is open', async (change) => {
    mocks.staleSession = null
    const session: ActiveWorkout = {
      sessionId: 'identity-original', startedAt: Date.now(), templateId: null,
      exercises: [{ exerciseId: 'bench', exerciseSource: 'global', name: 'Bench', sets: [
        { weight: '60', reps: '8', done: true },
        { weight: '', reps: '', done: false },
      ] }],
    }
    mocks.active = session
    const view = renderStaleSessionPage()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('button', { name: 'Save 1 set and finish' })

    if (change === 'session') mocks.active = { ...session, sessionId: 'identity-replacement' }
    else if (change === 'account') mocks.user = { uid: 'user-2' }
    else if (change === 'missing session') mocks.active = null
    else mocks.user = null
    view.rerender(<MemoryRouter><WorkoutPage /></MemoryRouter>)

    expect(mocks.beginClosure).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Finish workout?' })).not.toBeInTheDocument()
    },
  )

  it('requires fresh confirmation after a replacement session briefly takes over', async () => {
    mocks.staleSession = null
    const session: ActiveWorkout = {
      sessionId: 'identity-return', startedAt: Date.now(), templateId: null,
      exercises: [{ exerciseId: 'bench', exerciseSource: 'global', name: 'Bench', sets: [
        { weight: '60', reps: '8', done: true },
        { weight: '60', reps: '8', done: false },
      ] }],
    }
    mocks.active = session
    const view = renderStaleSessionPage()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    await screen.findByRole('dialog', { name: 'Finish workout?' })

    mocks.active = { ...session, sessionId: 'identity-temporary' }
    view.rerender(<MemoryRouter><WorkoutPage /></MemoryRouter>)
    expect(screen.queryByRole('dialog', { name: 'Finish workout?' })).not.toBeInTheDocument()
    mocks.active = session
    view.rerender(<MemoryRouter><WorkoutPage /></MemoryRouter>)

    expect(screen.queryByRole('dialog', { name: 'Finish workout?' })).not.toBeInTheDocument()
    expect(mocks.beginClosure).not.toHaveBeenCalled()
  })

  it('finalizes the latest same-session payload after confirmation', async () => {
    mocks.staleSession = null
    const session: ActiveWorkout = {
      sessionId: 'same-session', startedAt: Date.now(), templateId: null,
      exercises: [{ exerciseId: 'bench', exerciseSource: 'global', name: 'Bench', sets: [
        { weight: '60', reps: '8', done: true },
        { weight: '', reps: '', done: false },
      ] }],
    }
    mocks.active = session
    mocks.prepareFinishClosure.mockResolvedValue({ status: 'failed' })
    renderStaleSessionPage()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    const latest = {
      ...session,
      exercises: [{ ...session.exercises[0], sets: [
        { weight: '62.5', reps: '8', done: true },
        { weight: '', reps: '', done: false },
      ] }],
    }
    const intent = { action: 'finish' as const, session: latest, createdAt: Date.now() }
    mocks.storeActive = latest
    mocks.beginClosure.mockReturnValue(intent)

    fireEvent.click(screen.getByRole('button', { name: 'Save 1 set and finish' }))

    await waitFor(() => expect(mocks.prepareFinishClosure).toHaveBeenCalledWith(intent))
    expect(mocks.beginClosure).toHaveBeenCalledWith('finish', latest)
    expect(mocks.finalizeWorkout).not.toHaveBeenCalled()
  })

  it('keeps an offline finish in review until a deliberate save after reconnecting', async ({ onTestFinished }) => {
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    onTestFinished(() => network.mockRestore())
    const session: ActiveWorkout = {
      sessionId: 'offline-finish', startedAt: Date.now(), templateId: null, label: 'Push',
      exercises: [{ exerciseId: 'bench', exerciseSource: 'global', name: 'Bench', sets: [
        { weight: '60', reps: '8', done: true },
      ] }],
    }
    mocks.staleSession = null
    mocks.active = session
    const intent = { action: 'finish' as const, session, createdAt: Date.now() }
    mocks.beginClosure.mockReturnValue(intent)
    mocks.prepareFinishClosure.mockResolvedValue({ status: 'failed' })
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    const sheet = within(screen.getByRole('dialog', { name: 'Finish Push?' }))
    const save = sheet.getByRole('button', { name: 'Save 1 set and finish' })
    expect(save).toBeDisabled()
    expect(sheet.getByRole('alert')).toHaveTextContent('No connection')
    expect(sheet.getByRole('button', { name: 'Keep training' })).toBeEnabled()
    network.mockReturnValue(true)
    fireEvent(window, new Event('online'))
    expect(save).toBeEnabled()
    expect(mocks.beginClosure).not.toHaveBeenCalled()

    network.mockReturnValue(false)
    fireEvent(window, new Event('offline'))
    expect(save).toBeDisabled()
    fireEvent.click(sheet.getByRole('button', { name: 'Discard workout' }))
    const discard = within(screen.getByRole('dialog', { name: 'Discard workout?' }))
    expect(discard.getByRole('button', { name: 'Discard workout' })).toBeDisabled()
    fireEvent.click(discard.getByRole('button', { name: 'Keep training' }))
    expect(mocks.beginClosure).not.toHaveBeenCalled()
  })

  it('finishes directly when all sets are completed', async () => {
    mocks.staleSession = null
    const session: ActiveWorkout = {
      sessionId: 'all-done', startedAt: Date.now(), templateId: null,
      exercises: [{ exerciseId: 'bench', exerciseSource: 'global', name: 'Bench', sets: [
        { weight: '60', reps: '8', done: true },
      ] }],
    }
    const intent = { action: 'finish' as const, session, createdAt: Date.now() }
    mocks.active = session
    mocks.beginClosure.mockReturnValue(intent)
    mocks.prepareFinishClosure.mockResolvedValue({ status: 'failed' })
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))

    await waitFor(() => expect(mocks.prepareFinishClosure).toHaveBeenCalledWith(intent))
    expect(screen.queryByRole('dialog', { name: 'Finish workout?' })).not.toBeInTheDocument()
  })

  it('starts only one effective closure when confirmation is double-clicked', async () => {
    mocks.staleSession = null
    const session: ActiveWorkout = {
      sessionId: 'double-finish', startedAt: Date.now(), templateId: null,
      exercises: [{ exerciseId: 'bench', exerciseSource: 'global', name: 'Bench', sets: [
        { weight: '60', reps: '8', done: true },
        { weight: '', reps: '', done: false },
      ] }],
    }
    const intent = { action: 'finish' as const, session, createdAt: Date.now() }
    mocks.active = session
    mocks.storeActive = session
    mocks.storeUid = 'user-1'
    mocks.beginClosure.mockReturnValue(intent)
    mocks.prepareFinishClosure.mockResolvedValue({ status: 'failed' })
    renderStaleSessionPage()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))

    const confirm = screen.getByRole('button', { name: 'Save 1 set and finish' })
    fireEvent.click(confirm)
    fireEvent.click(confirm)

    expect(mocks.beginClosure).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(mocks.prepareFinishClosure).toHaveBeenCalledOnce())
    expect(mocks.finalizeWorkout).not.toHaveBeenCalled()
  })

  it('reapplies the empty-session guard when the same session loses its completed set', async () => {
    mocks.staleSession = null
    const session: ActiveWorkout = {
      sessionId: 'same-empty', startedAt: Date.now(), templateId: null,
      exercises: [{ exerciseId: 'bench', exerciseSource: 'global', name: 'Bench', sets: [
        { weight: '60', reps: '8', done: true },
        { weight: '', reps: '', done: false },
      ] }],
    }
    mocks.active = session
    renderStaleSessionPage()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    mocks.storeActive = {
      ...session,
      exercises: [{ ...session.exercises[0], sets: session.exercises[0].sets.map((set) => ({ ...set, done: false })) }],
    }

    fireEvent.click(screen.getByRole('button', { name: 'Save 1 set and finish' }))

    await waitFor(() => expect(screen.getByRole('dialog', { name: 'No sets logged' })).toBeVisible())
    expect(mocks.beginClosure).not.toHaveBeenCalled()
  })

  it.each(['workout', 'empty session', 'account', 'latest snapshot'])('withdraws discard consent when the %s changes', async (change) => {
    const session: ActiveWorkout = { sessionId: 'original', startedAt: Date.now(), exercises: [] }
    mocks.active = session
    mocks.staleSession = null
    const view = renderStaleSessionPage()

    if (change === 'workout') {
      fireEvent.click(screen.getByRole('button', { name: 'More workout options' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Discard workout' }))
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    }
    const name = change === 'workout' ? 'Discard workout?' : 'No sets logged'
    expect(await screen.findByRole('dialog', { name })).toBeInTheDocument()
    if (change === 'account') mocks.user = { uid: 'user-2' }
    else if (change === 'latest snapshot') mocks.active = { ...session, label: 'Updated on Android' }
    else mocks.active = { ...session, sessionId: 'replacement' }
    view.rerender(<MemoryRouter><WorkoutPage /></MemoryRouter>)

    expect(screen.queryByRole('dialog', { name })).not.toBeInTheDocument()
    expect(mocks.beginClosure).not.toHaveBeenCalled()
  })

  it('ignores a discard click if the store has moved ahead of the confirmation', () => {
    mocks.active = { sessionId: 'original', startedAt: Date.now(), exercises: [] }
    mocks.staleSession = null
    renderStaleSessionPage()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard workout' }))
    mocks.storeActive = { ...mocks.active!, label: 'Updated on Android' }
    fireEvent.click(screen.getByRole('button', { name: 'Discard workout' }))
    expect(mocks.beginClosure).not.toHaveBeenCalled()
  })

  it('discards an empty session instead of sending a finalize request', async () => {
    const emptySession: ActiveWorkout = {
      sessionId: 'session-empty',
      startedAt: Date.now(),
      templateId: null,
      label: 'Push',
      exercises: [],
    }
    mocks.active = emptySession
    mocks.staleSession = null
    mocks.beginClosure.mockImplementation((action: 'finish' | 'discard') => ({
      action,
      session: emptySession,
      createdAt: Date.now(),
    }))
    mocks.discardWorkoutLifecycle.mockResolvedValue({ status: 'discarded' })
    renderStaleSessionPage()

    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('No sets logged')
    fireEvent.click(screen.getByRole('button', { name: 'Discard workout' }))
    expect(mocks.beginClosure).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Discard workout?' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Discard workout' }))

    await waitFor(() => expect(mocks.discardWorkoutLifecycle).toHaveBeenCalledOnce())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mocks.beginClosure).toHaveBeenCalledWith('discard', emptySession)
    expect(mocks.prepareFinishClosure).not.toHaveBeenCalled()
    expect(mocks.finalizeWorkout).not.toHaveBeenCalled()
  })
})


describe('WorkoutPage exercise removal identity', () => {
  it.each(['preceding removed', 'selected removed', 'session replaced', 'client IDs replaced'])(
    'does not remove the wrong exercise when %s while confirmation is open', async (change) => {
      mocks.staleSession = null
      mocks.closureState = 'idle'
      mocks.closureIntent = null
      mocks.ready = true
      mocks.removeExercise.mockReset()
      mocks.getRecentWorkouts.mockReturnValue(new Promise(() => undefined))
      const exercises = ['x', 'y', 'z'].map((clientId) => ({
        clientId, exerciseId: clientId, exerciseSource: 'global' as const, name: clientId,
        sets: [{ clientId: `set-${clientId}`, weight: '80', reps: '5', done: false }],
      }))
      mocks.active = { sessionId: 'original', startedAt: Date.now(), templateId: null, exercises }
      renderStaleSessionPage()
      fireEvent.click(screen.getByRole('button', { name: /^y/ }))
      fireEvent.click(await screen.findByRole('button', { name: 'Remove exercise y' }))
      fireEvent.click(within(await screen.findByRole('dialog', { name: 'y' })).getByRole('button', { name: /Remove exercise/ }))
      const confirm = await screen.findByRole('dialog', { name: 'Remove y?' })
      mocks.active = {
        ...mocks.active!,
        sessionId: change === 'session replaced' ? 'replacement' : 'original',
        exercises: change === 'preceding removed' ? exercises.slice(1)
          : change === 'selected removed' ? [exercises[0]!, exercises[2]!]
            : change === 'client IDs replaced' ? exercises.map((exercise) => ({ ...exercise, clientId: `${exercise.clientId}-new` }))
              : exercises,
      }
      fireEvent.click(within(confirm).getByRole('button', { name: 'Remove exercise' }))
      if (change === 'preceding removed') expect(mocks.removeExercise).toHaveBeenCalledWith(0)
      else expect(mocks.removeExercise).not.toHaveBeenCalled()
    },
  )
})
