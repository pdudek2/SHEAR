import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { writeWorkoutDeleteRecovery } from '../../lib/workoutDeleteRecovery'
import HistoryPage from '../HistoryPage'
import { loadedWorkoutDetailPage, loadWorkoutDetailPage } from '../../router/pageLoaders'
import { useDashboardStore } from '../../store/dashboardStore'
import { useProfileStore } from '../../store/profileStore'

const mocks = vi.hoisted(() => ({
  getWorkoutHistory: vi.fn(),
  getUserExercises: vi.fn(),
  navigate: vi.fn(),
  toastError: vi.fn(),
  user: { uid: 'user-1' },
  visit: '',
  locationState: null as unknown,
}))

vi.mock('../../store/authStore', () => ({
  useAuthStore: Object.assign(
    () => ({ user: mocks.user }),
    { getState: () => ({ user: mocks.user }) },
  ),
}))

vi.mock('../../lib/workoutService', async () => {
  const actual = await vi.importActual<typeof import('../../lib/workoutService')>('../../lib/workoutService')
  return { ...actual, getWorkoutHistory: mocks.getWorkoutHistory }
})

vi.mock('../../lib/userExercisesService', () => ({
  getUserExercises: mocks.getUserExercises,
}))

vi.mock('../WorkoutDetailPage', () => ({ default: () => null }))

vi.mock('../../router/pageLoaders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../router/pageLoaders')>()
  return { ...actual, loadWorkoutDetailPage: vi.fn(actual.loadWorkoutDetailPage) }
})

vi.mock('../../data/exercises', () => ({
  exercises: [],
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => mocks.navigate, useLocation: () => ({ key: mocks.visit, state: mocks.locationState }) }
})

vi.mock('sonner', () => ({
  toast: { error: mocks.toastError },
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

function historyOf(label: string, truncated = false) {
  const startedAt = Date.now() - 86_400_000
  return {
    workouts: [{
      id: label, startedAt, finishedAt: startedAt + 3_600_000, materialized: true, label,
      exercises: [{ name: 'Przysiad', sets: [{ weight: 80, reps: 5 }] }],
    }],
    truncated,
  }
}

describe('HistoryPage range state', () => {
  beforeEach(() => {
    mocks.visit = crypto.randomUUID()
    mocks.locationState = null
    mocks.getWorkoutHistory.mockReset()
    mocks.getUserExercises.mockReset()
    mocks.navigate.mockReset()
    mocks.toastError.mockReset()
    vi.mocked(loadWorkoutDetailPage).mockClear()
    mocks.user = { uid: 'user-1' }
    mocks.getUserExercises.mockResolvedValue([])
    localStorage.clear()
    window.history.replaceState(null, '')
    useDashboardStore.getState().clearSnapshot()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    useProfileStore.getState().setProfile('user-1', {
      displayName: 'Tester', weeklyGoal: 3, primaryGoal: 'strength', units: 'kg', createdAt: 1,
    })
  })

  afterEach(() => vi.restoreAllMocks())

  it('keeps history-nav mounted during cold load, restores scroll on Back from workout detail, and surfaces failed warm refresh', async () => {
    const firstRead = deferred<ReturnType<typeof historyOf>>()
    mocks.getWorkoutHistory.mockReturnValueOnce(firstRead.promise)
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 })

    const first = render(<HistoryPage />)
    expect(document.querySelector('.history-nav')).not.toBeNull()

    await act(async () => firstRead.resolve(historyOf('Orbit 17')))
    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 2233 })
    fireEvent.click(screen.getByRole('button', { name: /Orbit 17/ }))
    first.unmount()

    Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 0 })
    const failedRefresh = deferred<ReturnType<typeof historyOf>>()
    mocks.getWorkoutHistory.mockReturnValueOnce(failedRefresh.promise)
    scrollSpy.mockClear()
    render(<HistoryPage />)

    expect(screen.getByText('Orbit 17')).toBeInTheDocument()
    expect(scrollSpy).toHaveBeenCalledTimes(1)
    const call = scrollSpy.mock.calls[0]!
    expect(typeof call[0] === 'number' ? call[1] : (call[0] as ScrollToOptions).top).toBe(2233)

    await act(async () => failedRefresh.reject(new Error('offline')))
    expect(await screen.findByText('Could not load workout history.')).toBeInTheDocument()

    mocks.getWorkoutHistory.mockResolvedValueOnce(historyOf('Just finished'))
    act(() => useDashboardStore.getState().invalidateWorkoutResults('user-1'))
    expect(await screen.findByText('Just finished')).toBeInTheDocument()
    expect(scrollSpy).toHaveBeenCalledTimes(1)
    scrollSpy.mockRestore()
  })

  it('loads the workout page code once workouts are shown, never offline or for an empty history', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    mocks.getWorkoutHistory.mockResolvedValue(historyOf('Orbit 17'))
    const offline = render(<HistoryPage />)
    await screen.findByText('Orbit 17')
    offline.unmount()

    online.mockReturnValue(true)
    useDashboardStore.getState().clearSnapshot()
    mocks.getWorkoutHistory.mockResolvedValue({ workouts: [], truncated: false })
    const empty = render(<HistoryPage />)
    await waitFor(() => expect(screen.queryByText('Loading history...')).toBeNull())
    empty.unmount()
    expect(loadWorkoutDetailPage).not.toHaveBeenCalled()

    useDashboardStore.getState().clearSnapshot()
    const read = deferred<ReturnType<typeof historyOf>>()
    mocks.getWorkoutHistory.mockReturnValue(read.promise)
    render(<HistoryPage />)
    expect(loadWorkoutDetailPage).not.toHaveBeenCalled()
    await act(async () => read.resolve(historyOf('Orbit 17')))
    expect(loadWorkoutDetailPage).toHaveBeenCalledTimes(1)
    const page = await vi.mocked(loadWorkoutDetailPage).mock.results[0]!.value
    expect(loadedWorkoutDetailPage()).toBe(page.default)
  })

  it('shows stored workouts in one action when the default range is empty', async () => {
    mocks.getWorkoutHistory.mockResolvedValue({
      workouts: [{
        id: 'older-workout',
        startedAt: Date.now() - 120 * 86_400_000,
        finishedAt: Date.now() - 120 * 86_400_000 + 3_600_000,
        materialized: true,
        label: 'Starsza session',
        exercises: [{ name: 'Przysiad', sets: [{ weight: 80, reps: 5 }] }],
      }],
      truncated: false,
    })

    render(<HistoryPage />)

    const action = await screen.findByRole('button', { name: 'Show all' })
    expect(screen.queryByText('Starsza session')).not.toBeInTheDocument()
    fireEvent.click(action)

    expect(screen.getByText('Starsza session')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All' })).toBeVisible()
  })

  it('keeps workout history visible while a failed user catalog remains retryable', async () => {
    mocks.getWorkoutHistory.mockResolvedValue({
      workouts: [{
        id: 'recent-workout',
        startedAt: Date.now() - 86_400_000,
        finishedAt: Date.now() - 86_400_000 + 3_600_000,
        materialized: true,
        label: 'Wieczorna session',
        exercises: [{
          exerciseId: 'custom-row',
          exerciseSource: 'user',
          name: 'Wiosłowanie custom',
          sets: [{ weight: 50, reps: 8 }],
        }],
      }],
      truncated: false,
    })
    mocks.getUserExercises
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([])

    render(<HistoryPage />)

    expect(await screen.findByText('Wieczorna session')).toBeInTheDocument()
    expect(screen.queryByText('Could not load history')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not load your exercises. History is still available, but some categories may be incomplete.',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('names broad exercise buckets as categories', async () => {
    mocks.getWorkoutHistory.mockResolvedValue({
      workouts: [{
        id: 'categorized-workout',
        startedAt: Date.now() - 86_400_000,
        finishedAt: Date.now() - 86_400_000 + 3_600_000,
        materialized: true,
        label: 'Back',
        exercises: [{
          exerciseId: 'custom-row',
          exerciseSource: 'user',
          name: 'Wiosłowanie custom',
          sets: [{ weight: 50, reps: 8 }],
        }],
      }],
      truncated: false,
    })
    mocks.getUserExercises.mockResolvedValue([{
      id: 'custom-row',
      name: 'Wiosłowanie custom',
      category: 'back',
      equipment: 'barbell',
      muscles: ['back'],
    }])

    render(<HistoryPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'All muscles' }))
    const categories = await screen.findByRole('dialog', { name: 'Exercise categories' })
    expect(within(categories).getByRole('button', { name: 'Back' })).toBeInTheDocument()
  })

  it('renders a failed history load as a single flat retryable result state', async () => {
    mocks.getWorkoutHistory
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(historyOf('Recovered session'))
    mocks.getUserExercises.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])

    const { container } = render(<HistoryPage />)

    const retry = await screen.findByRole('button', { name: 'Try again' })
    const results = container.querySelector('.history-results')

    expect(results).toContainElement(retry)
    expect(results?.querySelector('.surface-panel')).toBeNull()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toContainElement(retry)
    expect(screen.queryByText('Your history is empty')).not.toBeInTheDocument()

    fireEvent.click(retry)

    expect(await screen.findByText('Recovered session')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps loaded history and its limit notice when a later read fails, with one retry', async () => {
    mocks.getWorkoutHistory
      .mockResolvedValueOnce(historyOf('Loaded session', true))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(historyOf('Refreshed session'))
    const { rerender } = render(<HistoryPage />)
    await screen.findByText('Loaded session')

    mocks.user = { uid: 'user-1' }
    rerender(<HistoryPage />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Could not load workout history.')
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(screen.getByText('Loaded session')).toBeInTheDocument()
    expect(screen.getByText(/History is limited to/)).toBeInTheDocument()

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Refreshed session')).toBeInTheDocument()
    expect(screen.queryByText('Loaded session')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps cached workouts visible and refreshes the incomplete history and category list together', async () => {
    mocks.getWorkoutHistory.mockResolvedValueOnce({ ...historyOf('Cached session'), fromCache: true })
      .mockResolvedValueOnce(historyOf('Server session'))
    mocks.getUserExercises.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])
    render(<HistoryPage />)
    await screen.findByText('Cached session')
    const issue = screen.getByRole('alert')
    expect(issue).toHaveTextContent(/device|cached/i)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Server session')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText('Cached session')).not.toBeInTheDocument()
  })

  it('never shows one account the history or search of another', async () => {
    const nextAccount = deferred<never>()
    mocks.getWorkoutHistory
      .mockResolvedValueOnce(historyOf('First account session'))
      .mockReturnValueOnce(nextAccount.promise)
    const { rerender } = render(<HistoryPage />)
    await screen.findByText('First account session')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'First' } })

    mocks.user = { uid: 'user-2' }
    rerender(<HistoryPage />)
    expect(screen.queryByText('First account session')).not.toBeInTheDocument()

    await act(async () => nextAccount.reject(new Error('offline')))

    expect(screen.getByText('Could not load history')).toBeInTheDocument()
    expect(screen.queryByText('First account session')).not.toBeInTheDocument()
    expect(screen.getByRole('searchbox')).toHaveValue('')
  })

  it('ignores a history failure that arrives after unmount', async () => {
    const request = deferred<never>()
    mocks.getWorkoutHistory.mockReturnValueOnce(request.promise)
    const { unmount } = render(<HistoryPage />)

    unmount()
    await act(async () => request.reject(new Error('late history failure')))

    expect(console.error).not.toHaveBeenCalled()
  })

  it('keeps newer history visible when an older request rejects later', async () => {
    const olderRequest = deferred<never>()
    mocks.getWorkoutHistory
      .mockReturnValueOnce(olderRequest.promise)
      .mockResolvedValueOnce(historyOf('Nowsza session'))

    const { rerender } = render(<HistoryPage />)
    await waitFor(() => expect(mocks.getWorkoutHistory).toHaveBeenCalledTimes(1))

    mocks.user = { uid: 'user-1' }
    rerender(<HistoryPage />)

    expect(await screen.findByText('Nowsza session')).toBeInTheDocument()
    await act(async () => olderRequest.reject(new Error('obsolete history failure')))

    expect(screen.getByText('Nowsza session')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('groups filtered workouts by month without changing their order', async () => {
    const now = new Date()
    const currentMonthWorkout = new Date(
      now.getFullYear(),
      now.getMonth(),
      Math.max(now.getDate() - 1, 1),
      12,
    ).getTime()
    const secondCurrentMonthWorkout = currentMonthWorkout - 3_600_000
    const previousMonthWorkout = new Date(
      now.getFullYear(),
      now.getMonth() - 1,
      15,
      12,
    ).getTime()

    mocks.getWorkoutHistory.mockResolvedValue({
      workouts: [
        {
          id: 'current-a',
          startedAt: currentMonthWorkout,
          finishedAt: currentMonthWorkout + 3_600_000,
          materialized: true,
          label: 'Bieżąca A',
          exercises: [{ name: 'Przysiad', sets: [{ weight: 80, reps: 5 }] }],
        },
        {
          id: 'current-b',
          startedAt: secondCurrentMonthWorkout,
          finishedAt: secondCurrentMonthWorkout + 3_600_000,
          materialized: true,
          label: 'Bieżąca B',
          exercises: [{ name: 'Wiosłowanie', sets: [{ weight: 60, reps: 8 }] }],
        },
        {
          id: 'previous',
          startedAt: previousMonthWorkout,
          finishedAt: previousMonthWorkout + 3_600_000,
          materialized: true,
          label: 'Poprzedni miesiąc',
          exercises: [{ name: 'Martwy ciąg', sets: [{ weight: 100, reps: 5 }] }],
        },
      ],
      truncated: false,
    })

    render(<HistoryPage />)

    await screen.findByText('Bieżąca A')
    const monthHeadings = screen.getAllByRole('heading', { level: 2 })
    const currentGroup = monthHeadings[0]?.closest('section')
    const previousGroup = monthHeadings[1]?.closest('section')

    expect(monthHeadings).toHaveLength(2)
    expect(currentGroup).not.toBeNull()
    expect(previousGroup).not.toBeNull()
    expect(within(currentGroup as HTMLElement).getAllByRole('button').map((row) => row.textContent))
      .toEqual([
        expect.stringContaining('Bieżąca A'),
        expect.stringContaining('Bieżąca B'),
      ])
    expect(within(previousGroup as HTMLElement).getByText('Poprzedni miesiąc')).toBeInTheDocument()
  })

  it('keeps each workout row compact by truncating exercise names and removing duplicate row metadata blocks', async () => {
    const sunday = new Date()
    sunday.setDate(sunday.getDate() - 7 - sunday.getDay())
    sunday.setHours(18, 0, 0, 0)
    const startedAt = sunday.getTime()

    mocks.getWorkoutHistory.mockResolvedValue({
      workouts: [{
        id: 'compact-row',
        startedAt,
        finishedAt: startedAt + 3_600_000,
        materialized: true,
        label: 'Pełne ciało',
        exercises: [
          { name: 'Przysiad', sets: [{ weight: 100, reps: 5 }] },
          { name: 'Wiosłowanie', sets: [{ weight: 70, reps: 8 }] },
          { name: 'Wyciskanie', sets: [{ weight: 60, reps: 6 }] },
          { name: 'Martwy ciąg', sets: [{ weight: 120, reps: 3 }] },
          { name: 'Podciąganie', sets: [{ weight: 0, reps: 10 }] },
        ],
      }],
      truncated: false,
    })

    render(<HistoryPage />)

    const row = await screen.findByRole('button', { name: /Pełne ciało/i })

    expect(within(row).queryByText(/Martwy ciąg/)).not.toBeInTheDocument()
    expect(within(row).queryByLabelText('Exercise categories')).not.toBeInTheDocument()
    expect(within(row).getByText('Sun')).toBeInTheDocument()
    expect(within(row).getByText(String(sunday.getDate()))).toBeInTheDocument()
    expect(within(row).getByText('1 h')).toBeInTheDocument()
    expect(within(row).getByText('1,780 kg')).toBeInTheDocument()
    expect(within(row).getByText('5 sets')).toBeInTheDocument()
  })

  it.each([
    { sets: 1, expected: '1 set' },
    { sets: 2, expected: '2 sets' },
  ])('uses the English form $expected in the workout row', async ({ sets, expected }) => {
    const startedAt = Date.now() - 3_600_000
    mocks.getWorkoutHistory.mockResolvedValue({
      workouts: [{
        id: 'set-count', startedAt, finishedAt: startedAt + 60_000, materialized: true, label: 'Push day',
        exercises: [{ name: 'Bench', sets: Array.from({ length: sets }, () => ({ weight: 80, reps: 5 })) }],
      }],
      truncated: false,
    })

    render(<HistoryPage />)

    const row = await screen.findByRole('button', { name: /Push day/ })
    expect(within(row).getByText(expected)).toBeInTheDocument()
  })

  it('opens a workout with its row as the preview', async () => {
    const startedAt = Date.now() - 3_600_000
    const workout = {
      id: 'preview-row', startedAt, finishedAt: startedAt + 60_000, materialized: true, label: 'Push day',
      exercises: [{ name: 'Bench', sets: [{ weight: 80, reps: 5 }] }],
    }
    mocks.getWorkoutHistory.mockResolvedValue({ workouts: [workout], truncated: false })

    render(<HistoryPage />)
    fireEvent.click(await screen.findByRole('button', { name: /Push day/ }))

    expect(mocks.navigate).toHaveBeenCalledWith('/workout/preview-row', { state: { workoutPreview: workout, previewUid: 'user-1' } })
  })

  it('leads to an interrupted delete even when its workout has left the list', async () => {
    writeWorkoutDeleteRecovery('user-1', { workoutId: 'deleted-workout', status: 'cleanup_pending' })
    mocks.getWorkoutHistory.mockResolvedValue({ workouts: [], truncated: false })

    render(<HistoryPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Go to recovery' }))

    expect(mocks.navigate).toHaveBeenCalledWith('/workout/deleted-workout')
  })

  it('shows no delete recovery for another account', async () => {
    writeWorkoutDeleteRecovery('user-2', { workoutId: 'other-account-workout', status: 'unknown' })
    mocks.getWorkoutHistory.mockResolvedValue({ workouts: [], truncated: false })

    render(<HistoryPage />)

    await screen.findByText('Your history is empty')
    expect(screen.queryByRole('button', { name: 'Go to recovery' })).not.toBeInTheDocument()
  })

  it('presents aggregate workout volume in the preferred units', async () => {
    useProfileStore.getState().setProfile('user-1', {
      displayName: 'Tester', weeklyGoal: 3, primaryGoal: 'strength', units: 'lbs', createdAt: 1,
    })
    mocks.getWorkoutHistory.mockResolvedValue({
      workouts: [{
        id: 'lbs-workout', startedAt: Date.now() - 86_400_000, finishedAt: Date.now(),
        materialized: true, label: 'Lbs session',
        exercises: [{ name: 'Wyciskanie', sets: [{ weight: 65, reps: 8 }] }],
      }],
      truncated: false,
    })

    render(<HistoryPage />)

    const row = await screen.findByRole('button', { name: /Lbs session/i })
    expect(within(row).getByText('1,146 lbs')).toBeInTheDocument()
  })

  it('keeps search filters when returning to a visit whose location.key rotated via state.visitKey, and resets on a fresh visit', async () => {
    const startedAt = Date.now() - 86_400_000
    mocks.getWorkoutHistory.mockResolvedValue({
      workouts: [
        { id: 'w-17', startedAt, finishedAt: startedAt + 3_600_000, materialized: true, label: 'Orbit 17', exercises: [{ name: 'Squat', sets: [{ weight: 80, reps: 5 }] }] },
        { id: 'w-48', startedAt: startedAt - 86_400_000, finishedAt: startedAt - 82_800_000, materialized: true, label: 'Orbit 48', exercises: [{ name: 'Bench', sets: [{ weight: 60, reps: 8 }] }] },
      ],
      truncated: false,
    })

    const originalKey = mocks.visit
    const first = render(<HistoryPage />)
    await screen.findByText('Orbit 48')
    const search = screen.getByRole('searchbox', { name: 'Search workout history' })
    fireEvent.focus(search)
    fireEvent.change(search, { target: { value: 'Orbit 17' } })
    expect(screen.getByText('Orbit 17')).toBeInTheDocument()
    expect(screen.queryByText('Orbit 48')).not.toBeInTheDocument()
    first.unmount()

    mocks.visit = 'rotated-key'
    mocks.locationState = { visitKey: originalKey }
    const returned = render(<HistoryPage />)
    expect(screen.getByRole('searchbox', { name: 'Search workout history' })).toHaveValue('Orbit 17')
    expect(screen.getByText('Orbit 17')).toBeInTheDocument()
    expect(screen.queryByText('Orbit 48')).not.toBeInTheDocument()
    returned.unmount()

    mocks.visit = 'fresh-visit-key'
    mocks.locationState = null
    render(<HistoryPage />)
    expect(screen.getByRole('searchbox', { name: 'Search workout history' })).toHaveValue('')
    expect(screen.getByText('Orbit 48')).toBeInTheDocument()
  })
})
