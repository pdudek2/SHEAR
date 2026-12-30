import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { loadProgressData, type ProgressLoadResult } from '../../lib/progressLoadService'
import { formatCountChange, summarizeAllExercises, type ProgressSessionLite, type RecordSummary } from '../../lib/progressService'
import ProgressPage from '../ProgressPage'
import { useDashboardStore } from '../../store/dashboardStore'
import { useProfileStore } from '../../store/profileStore'
import type { WorkoutSummary } from '../../lib/workoutService'

const { authUser, navigate } = vi.hoisted(() => ({
  authUser: { uid: 'user-1' },
  navigate: vi.fn(),
}))

vi.mock('../../store/authStore', () => ({
  useAuthStore: Object.assign(
    vi.fn(() => ({ user: authUser })),
    { getState: () => ({ user: authUser }) },
  ),
}))

vi.mock('../../lib/progressLoadService', () => ({
  loadProgressData: vi.fn(),
}))

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigate,
  Link: ({ to, children, ...props }: { to: string; children?: ReactNode } & Record<string, unknown>) => (
    <a href={to} {...props}>{children}</a>
  ),
}))

vi.mock('../../lib/progressService', async () => {
  const actual = await vi.importActual<typeof import('../../lib/progressService')>('../../lib/progressService')
  return {
    ...actual,
    getProgressSessions: vi.fn().mockRejectedValue(new Error('legacy direct sessions load')),
    getRecords: vi.fn().mockRejectedValue(new Error('legacy direct records load')),
  }
})

function choosePeriod(label: string) {
  fireEvent.click(within(screen.getByRole('group', { name: 'Date range' })).getByRole('button'))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: label }))
}

const NOW = Date.UTC(2026, 6, 10, 12)
const DAY_MS = 86_400_000
const mockLoadProgressData = vi.mocked(loadProgressData)
const heroText = () => document.querySelector('.progress-hero')?.textContent ?? ''
const workoutCount = () => document.querySelector('.progress-hero-count')?.textContent

function expectUnknownHistory() {
  expect(screen.queryByText('Earlier workouts are still saved.')).not.toBeInTheDocument()
  expect(screen.queryByText(/No workouts/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Show year|Go to Today/ })).not.toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
}

function session(
  id: string,
  daysAgo: number,
  overrides: Partial<ProgressSessionLite> = {},
): ProgressSessionLite {
  return {
    id,
    workoutId: `workout-${id}`,
    exerciseId: 'bench',
    exerciseSource: 'global',
    finishedAt: NOW - daysAgo * DAY_MS,
    totalVolume: 1_000,
    totalSets: 3,
    bestSetWeight: 80,
    exerciseName: 'Wyciskanie sztangi',
    muscleGroups: ['chest'],
    ...overrides,
  }
}

function record(id: string, overrides: Partial<RecordSummary> = {}): RecordSummary {
  return {
    id,
    exerciseId: 'bench',
    exerciseSource: 'global',
    exerciseName: 'Wyciskanie sztangi',
    maxWeight: 100,
    maxReps: 5,
    bestVolume: 500,
    totalSessions: 8,
    lastPerformedAt: NOW - DAY_MS,
    ...overrides,
  }
}

function successfulLoad(options: {
  sessions?: ProgressSessionLite[]
  records?: RecordSummary[]
  omittedAt?: number
  freshness?: ProgressLoadResult['freshness']
  fetchedAt?: number
  firstWorkoutAt?: number | null
  recentWorkouts?: WorkoutSummary[] | null
} = {}): ProgressLoadResult {
  return {
    sessions: {
      status: 'success',
      value: {
        sessions: options.sessions ?? [],
        omittedAt: options.omittedAt ?? null,
      },
    },
    records: {
      status: 'success',
      value: {
        records: options.records ?? [],
        truncated: false,
      },
    },
    firstWorkoutAt: options.firstWorkoutAt ?? null,
    recentWorkouts: options.recentWorkouts === undefined ? [] : options.recentWorkouts,
    freshness: options.freshness ?? 'fresh',
    fetchedAt: options.fetchedAt ?? NOW,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

describe('ProgressPage', () => {
  let consoleError: ReturnType<typeof vi.spyOn>
  let dateNow: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    authUser.uid = 'user-1'
    useDashboardStore.getState().clearSnapshot()
    dateNow = vi.spyOn(Date, 'now').mockReturnValue(NOW)
    mockLoadProgressData.mockReset()
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    useProfileStore.getState().setProfile('user-1', {
      displayName: 'Tester', weeklyGoal: 3, primaryGoal: 'strength', units: 'kg', createdAt: 1,
    })
  })

  afterEach(() => {
    window.history.replaceState(null, '')
    consoleError.mockRestore()
    dateNow.mockRestore()
  })

  it('keeps progress-nav mounted during cold load without legacy skeleton board and serves warm cache while refreshing', async () => {
    const cold = deferred<ProgressLoadResult>()
    mockLoadProgressData.mockReturnValueOnce(cold.promise)
    const first = render(<ProgressPage />)

    expect(document.querySelector('.progress-nav')).not.toBeNull()
    expect(document.querySelector('.progress-skeleton-board')).toBeNull()
    expect(document.querySelector('header.result-hero[data-section="Overview"]')).not.toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Progress' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Date range' })).toBeInTheDocument()
    expect(screen.queryByText(/No workouts/)).not.toBeInTheDocument()
    expect(workoutCount()).toBeUndefined()
    expect(screen.getByRole('status')).toHaveTextContent('Loading progress')

    await act(async () => cold.resolve(successfulLoad({
      sessions: [session('recent', 10)],
      records: [record('record-1')],
    })))
    first.unmount()

    const refresh = deferred<ProgressLoadResult>()
    mockLoadProgressData.mockReturnValueOnce(refresh.promise)
    render(<ProgressPage />)
    expect(workoutCount()).toBe('1')
    expect(mockLoadProgressData).toHaveBeenCalledTimes(2)

    await act(async () => refresh.resolve({
      sessions: { status: 'error', error: new Error('offline') },
      records: { status: 'error', error: new Error('offline') },
      firstWorkoutAt: null,
      recentWorkouts: null,
      freshness: 'uncertain',
      fetchedAt: NOW,
    }))
    expect(await screen.findByText('Data needs refreshing')).toBeInTheDocument()

    const finished = deferred<ProgressLoadResult>()
    mockLoadProgressData.mockReturnValueOnce(finished.promise)
    act(() => useDashboardStore.getState().invalidateWorkoutResults('user-1'))
    expect(workoutCount()).toBe('1')
    await act(async () => finished.resolve(successfulLoad({
      sessions: [session('new', 0), session('recent', 10)],
      records: [record('record-1')],
    })))
    expect(workoutCount()).toBe('2')
  })

  it('does not render the section hero during cold load when returning into an exercise detail view', () => {
    window.history.replaceState({
      usr: {
        results: {
          uid: 'user-1',
          rangeDays: 90,
          view: { section: 'Exercises', exercise: 'global:bench', muscle: null, metric: 'load', filter: null, search: '', sort: 'Recent', week: null, open: null },
          top: 0,
        },
      },
    }, '')
    mockLoadProgressData.mockReturnValueOnce(deferred<ProgressLoadResult>().promise)
    render(<ProgressPage />)

    expect(document.querySelector('header.result-hero')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Loading progress')
  })

  it('reuses the mounted board for a covered period only on the same day', async () => {
    const pending = deferred<ProgressLoadResult>()
    mockLoadProgressData.mockReturnValue(pending.promise)

    render(<ProgressPage />)

    const initialPage = screen.getByTestId('progress-page')
    expect(initialPage).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('status')).toHaveTextContent('Loading progress')

    await act(async () => {
      pending.resolve(successfulLoad({
        sessions: [session('recent', 10), session('older', 60)],
        records: [record('record-1')],
      }))
    })

    await waitFor(() => expect(initialPage).toHaveAttribute('aria-busy', 'false'))
    expect(workoutCount()).toBe('2')

    choosePeriod('30 days')

    expect(screen.getByTestId('progress-page')).toBe(initialPage)
    expect(initialPage).toHaveAttribute('aria-busy', 'false')
    expect(workoutCount()).toBe('1')
    expect(mockLoadProgressData).toHaveBeenCalledTimes(1)

    const nextDay = NOW + DAY_MS
    dateNow.mockReturnValue(nextDay)
    mockLoadProgressData.mockResolvedValueOnce(successfulLoad({
      sessions: [session('recent', 10), session('older', 60), session('new', 0)], fetchedAt: nextDay,
    }))
    choosePeriod('90 days')
    await waitFor(() => expect(workoutCount()).toBe('3'))
    expect(screen.getByTestId('progress-page')).toBe(initialPage)
    expect(mockLoadProgressData).toHaveBeenCalledTimes(2)
  })

  it('updates the visible period once on return the next day and keeps confirmed results if offline', async () => {
    const next = deferred<ProgressLoadResult>()
    mockLoadProgressData.mockResolvedValueOnce(successfulLoad({ sessions: [session('recent', 10), session('boundary', 30)] }))
      .mockReturnValueOnce(next.promise)
    render(<ProgressPage />)
    await screen.findByRole('region', { name: 'All exercises' })
    choosePeriod('30 days')
    const visible = () => fireEvent(document, new Event('visibilitychange'))
    visible()
    expect(workoutCount()).toBe('2')
    expect(mockLoadProgressData).toHaveBeenCalledTimes(1)

    dateNow.mockReturnValue(NOW + DAY_MS)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    let top = 170
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation((...args) => { top = args[1] ?? top })
    try {
      visible()
      expect(mockLoadProgressData).toHaveBeenCalledTimes(1)
      visibility.mockReturnValue('visible')
      visible()
      visible()
      expect(mockLoadProgressData).toHaveBeenCalledTimes(2)
      expect(mockLoadProgressData).toHaveBeenLastCalledWith('user-1', 30, expect.any(AbortSignal))
      expect(workoutCount()).toBe('2')
      fireEvent.click(screen.getByRole('button', { name: 'Exercises' }))
      expect(top).toBe(0)
      top = 250
      await act(async () => next.resolve({
        ...successfulLoad({ fetchedAt: NOW + DAY_MS }),
        sessions: { status: 'error', error: new Error('offline') },
      }))
      expect(top).toBe(250)
      fireEvent.click(screen.getByRole('button', { name: 'Overview' }))
      expect(workoutCount()).toBe('2')
      mockLoadProgressData.mockResolvedValueOnce(successfulLoad({
        sessions: [session('recent', 10), session('boundary', 30)], fetchedAt: NOW + DAY_MS,
      }))
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(workoutCount()).toBe('1'))
      visible()
      expect(mockLoadProgressData).toHaveBeenCalledTimes(3)
    } finally {
      scroll.mockRestore()
      visibility.mockRestore()
    }
  })

  it.each([true, false])('shows the weekly average and workouts, with their change only after enough history: %s', async (hasPreviousPeriod) => {
    const sessions = Array.from({ length: hasPreviousPeriod ? 26 : 12 }, (_, index) => session(`week-${index}`, 1 + 7 * index, {
      totalVolume: index < 13 ? 12_000 : 10_000,
    }))
    const firstWorkoutAt = hasPreviousPeriod ? NOW - 200 * DAY_MS : sessions.at(-1)!.finishedAt
    mockLoadProgressData.mockResolvedValue(successfulLoad({ sessions, firstWorkoutAt }))
    render(<ProgressPage />)

    await screen.findByRole('region', { name: 'All exercises' })
    const expected = summarizeAllExercises(sessions, 90, NOW, firstWorkoutAt)
    expect(expected.averageVolume).not.toBeNull()
    expect(heroText()).toContain('Avg. weekly volume')
    expect(heroText()).toContain(Math.round(expected.averageVolume!).toLocaleString('en-US') + 'kg')
    expect(workoutCount()).toBe(String(expected.workouts))

    if (hasPreviousPeriod) {
      expect(expected.averageDelta).toBeGreaterThan(0)
      expect(heroText()).toMatch(/\+\d+% vs previous 90 days/)
      expect(heroText()).toContain(`Workouts${expected.workouts}${formatCountChange(expected.workouts - expected.previousWorkouts)}`)
    } else {
      expect(expected.averageDelta).toBeNull()
      expect(heroText()).not.toContain('vs previous')
    }
  })

  it('hides the change over a cut year and shows it again for a shorter period read in full', async () => {
    // Weekly for 52 weeks: the year before is missing, the 90 days before are not.
    const sessions = Array.from({ length: 52 }, (_, index) => session(`week-${index}`, 1 + 7 * index, { totalVolume: index < 13 ? 12_000 : 10_000 }))
    sessions.push(session('cut', 400), session('cut-2', 407), session('cut-3', 414))
    mockLoadProgressData.mockResolvedValue(successfulLoad({ sessions, omittedAt: NOW - 415 * DAY_MS, firstWorkoutAt: NOW - 1000 * DAY_MS }))
    render(<ProgressPage />)

    await screen.findByRole('region', { name: 'All exercises' })
    choosePeriod('Year')
    await waitFor(() => expect(workoutCount()).toBe('52'))
    expect(heroText()).toMatch(/Workouts52$/)
    expect(heroText()).not.toContain('vs previous')

    choosePeriod('90 days')
    expect(heroText()).toMatch(/\+20% vs previous 90 days/)
    expect(heroText()).toMatch(/Workouts13same$/)
    expect(screen.queryByText('Data range has been limited')).not.toBeInTheDocument()
  })

  it('shows this week in Train\'s measure, leaves out tiles without a value and shows none when the latest workouts did not load', async () => {
    const workout = (id: string, daysAgo: number, weight = 100): WorkoutSummary => ({
      id, startedAt: NOW - daysAgo * DAY_MS, finishedAt: NOW - daysAgo * DAY_MS + 45 * 60_000, materialized: true,
      exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: [{ weight, reps: 5 }, { weight, reps: 5 }, { weight, reps: 5 }] }],
    })
    const tiles = () => Array.from(document.querySelectorAll('.progress-week dl > div')).map((tile) => tile.textContent)
    const sessions = [session('recent', 3)]
    // NOW is Friday 10 July 2026: one workout on Tuesday, three in the week before.
    mockLoadProgressData.mockResolvedValue(successfulLoad({ sessions, recentWorkouts: [workout('a', 3), workout('b', 8), workout('c', 9), workout('d', 10)] }))
    const first = render(<ProgressPage />)
    const overview = await screen.findByRole('region', { name: 'All exercises' })
    expect(within(overview).getByRole('button', { name: /^This week/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^This week/ }))
    expect(tiles()).toEqual(['Workouts1 of 3−2 compared with last week', 'Strong dayTue3 sets', 'Average session45 min'])
    first.unmount()

    mockLoadProgressData.mockResolvedValue(successfulLoad({ sessions, recentWorkouts: [] }))
    const empty = render(<ProgressPage />)
    await screen.findByRole('region', { name: 'All exercises' })
    fireEvent.click(screen.getByRole('button', { name: /^This week/ }))
    expect(tiles()).toEqual(['Workouts0 of 3No change compared with last week'])
    empty.unmount()

    // Two workouts without weights have no volume to average.
    mockLoadProgressData.mockResolvedValue(successfulLoad({ sessions, recentWorkouts: [workout('a', 1, 0), workout('b', 3, 0)] }))
    const bodyweight = render(<ProgressPage />)
    await screen.findByRole('region', { name: 'All exercises' })
    fireEvent.click(screen.getByRole('button', { name: /^This week/ }))
    expect(tiles().at(-1)).toBe('Average session45 min')
    bodyweight.unmount()

    mockLoadProgressData.mockResolvedValue(successfulLoad({ sessions, recentWorkouts: null, freshness: 'uncertain' }))
    render(<ProgressPage />)
    await screen.findByRole('region', { name: 'All exercises' })
    expect(screen.queryByRole('button', { name: /^This week/ })).not.toBeInTheDocument()
  })

  it('averages the training week after a break and says so to a screen reader', async () => {
    const sessions = [session('back', 10, { totalVolume: 9_000 }), ...Array.from({ length: 10 }, (_, index) => session(`before-${index}`, 101 + 7 * index, { totalVolume: 9_000 }))]
    mockLoadProgressData.mockResolvedValue(successfulLoad({ sessions, firstWorkoutAt: NOW - 200 * DAY_MS }))
    render(<ProgressPage />)

    await screen.findByRole('region', { name: 'All exercises' })
    expect(heroText()).toContain('9,000kg')
    expect(heroText()).not.toContain('vs previous')
    expect(heroText()).toContain('Workouts1−9')
    expect(screen.getByRole('group', { name: /Weekly volume/ })).toHaveAccessibleName(/12 full weeks, 1 with training\. Average .* per training week\./)
    expect(screen.getByRole('button', { name: 'Avg. weekly volume' })).toBeVisible()
  })

  it('keeps the workout change when there is no volume to compare', async () => {
    const sessions = Array.from({ length: 20 }, (_, index) => session(`body-${index}`, 1 + 7 * index, { totalVolume: 0 }))
    mockLoadProgressData.mockResolvedValue(successfulLoad({ sessions, firstWorkoutAt: NOW - 200 * DAY_MS }))
    render(<ProgressPage />)

    await screen.findByRole('region', { name: 'All exercises' })
    expect(heroText()).not.toContain('vs previous')
    expect(heroText()).toContain('Workouts13+6')
  })

  it('shows a dash instead of zero without a full training week', async () => {
    mockLoadProgressData.mockResolvedValue(successfulLoad({ sessions: [session('edge', 89)] }))
    render(<ProgressPage />)

    await screen.findByRole('region', { name: 'All exercises' })
    expect(heroText()).toContain('Weekly volume—Workouts1')
  })

  it('presents the weekly volume and best sets in lbs', async () => {
    useProfileStore.getState().setProfile('user-1', {
      displayName: 'Tester', weeklyGoal: 3, primaryGoal: 'strength', units: 'lbs', createdAt: 1,
    })
    mockLoadProgressData.mockResolvedValue(successfulLoad({
      sessions: [
        session('one', 3, { totalVolume: 520, bestSetWeight: 65, bestSetReps: 5 }),
        session('two', 2, { totalVolume: 520, bestSetWeight: 65, bestSetReps: 5 }),
        session('three', 1, { totalVolume: 520, bestSetWeight: 65, bestSetReps: 5 }),
      ],
    }))

    render(<ProgressPage />)

    await screen.findByRole('region', { name: 'All exercises' })
    // No full training week yet, so the headline counts this week: 1,560 kg is 3,439 lbs.
    expect(heroText()).toContain('Volume this week')
    expect(heroText()).toContain('3,439lbs')
    fireEvent.click(screen.getByRole('button', { name: 'Exercises' }))
    const row = screen.getByRole('button', { name: /Wyciskanie sztangi/ })
    expect(row).toHaveTextContent('143.3 lbs × 5')
    expect(row).toHaveTextContent('No change')
  })

  it('compares workout counts only when the first workout came before the period before', async () => {
    // Every third day for 120 days: the 90 days before the range hold only its first 30.
    const sessions = Array.from({ length: 40 }, (_, index) => session(`s${index}`, index * 3))
    const countChange = () => document.querySelector('.progress-hero-delta.progress-hero-end')
    mockLoadProgressData
      .mockResolvedValueOnce(successfulLoad({ sessions, firstWorkoutAt: NOW - 200 * DAY_MS, freshness: 'uncertain' }))
      .mockResolvedValueOnce(successfulLoad({ sessions, firstWorkoutAt: null, freshness: 'missing-start' }))
      .mockResolvedValueOnce(successfulLoad({ sessions, firstWorkoutAt: NOW - 200 * DAY_MS }))
    const view = render(<ProgressPage />)
    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(countChange()).not.toBeNull()
    fireEvent.click(retry)
    await waitFor(() => expect(screen.getByTestId('progress-page')).toHaveAttribute('aria-busy', 'false'))
    expect(countChange()).toBeNull()
    expect(screen.getByRole('region', { name: 'All exercises' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(countChange()).not.toBeNull())
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    view.unmount()

    mockLoadProgressData.mockResolvedValueOnce(successfulLoad({ sessions, firstWorkoutAt: NOW - 117 * DAY_MS }))
    render(<ProgressPage />)
    await screen.findByRole('region', { name: 'All exercises' })
    expect(countChange()).toBeNull()
    expect(heroText()).toContain('vs previous 90 days')
  })

  it('loads annual data older than 180 days and compares the previous year after a range switch', async () => {
    const annual = deferred<ProgressLoadResult>()
    mockLoadProgressData
      .mockResolvedValueOnce(successfulLoad({ sessions: [session('recent', 10)], records: [record('record-1')] }))
      .mockReturnValueOnce(annual.promise)
    render(<ProgressPage />)
    await screen.findByRole('region', { name: 'All exercises' })
    expect(mockLoadProgressData).toHaveBeenLastCalledWith('user-1', 90, expect.any(AbortSignal))

    choosePeriod('Year')
    expect(mockLoadProgressData).toHaveBeenLastCalledWith('user-1', 365, expect.any(AbortSignal))
    expect(screen.getByTestId('progress-page')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText('Loading progress')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'All exercises' })).not.toBeInTheDocument()

    await act(async () => annual.resolve(successfulLoad({
      sessions: [session('recent', 10), session('old-current-year', 200, { bestSetWeight: 60 }), session('previous-year', 400)],
      records: [record('record-1')],
    })))
    expect(workoutCount()).toBe('2')
    expect(screen.getByText('First vs latest session · Year')).toBeInTheDocument()
    expect(screen.getByTestId('progress-page')).toHaveAttribute('aria-busy', 'false')
    choosePeriod('90 days')
    expect(workoutCount()).toBe('1')
    expect(mockLoadProgressData).toHaveBeenCalledTimes(2)
  })

  it('keeps the confirmed period usable when a wider pending range is abandoned', async () => {
    const annual = deferred<ProgressLoadResult>()
    mockLoadProgressData
      .mockResolvedValueOnce(successfulLoad({ sessions: [session('recent', 10)] }))
      .mockReturnValueOnce(annual.promise)
    render(<ProgressPage />)
    await screen.findByRole('region', { name: 'All exercises' })
    choosePeriod('Year')
    choosePeriod('90 days')

    expect(screen.getByTestId('progress-page')).toHaveAttribute('aria-busy', 'false')
    expect(workoutCount()).toBe('1')
    expect(mockLoadProgressData).toHaveBeenCalledTimes(2)
    expect(mockLoadProgressData.mock.calls[1][2]?.aborted).toBe(true)
    await act(async () => annual.resolve({
      ...successfulLoad(),
      sessions: { status: 'error', error: new Error('late response failure') },
    }))
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(workoutCount()).toBe('1')
  })

  it('does not promote a shorter snapshot after annual sessions fail and retries the selected range', async () => {
    const annual = deferred<ProgressLoadResult>()
    mockLoadProgressData
      .mockResolvedValueOnce(successfulLoad({ sessions: [session('recent', 10)], records: [record('record-1')] }))
      .mockReturnValueOnce(annual.promise)
    render(<ProgressPage />)
    await screen.findByRole('region', { name: 'All exercises' })
    choosePeriod('Year')

    await act(async () => annual.resolve({
      ...successfulLoad({ records: [record('record-2')] }),
      sessions: { status: 'error', error: new Error('annual sessions unavailable') },
    }))
    expect(screen.queryByRole('region', { name: 'All exercises' })).not.toBeInTheDocument()
    expect(screen.queryByText('No workouts yet', { exact: true })).not.toBeInTheDocument()
    expect(screen.getByText('Could not refresh workout data.')).toBeInTheDocument()

    mockLoadProgressData.mockResolvedValueOnce(successfulLoad({ sessions: [session('older', 200)] }))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('region', { name: 'All exercises' })
    expect(mockLoadProgressData).toHaveBeenLastCalledWith('user-1', 365, expect.any(AbortSignal))
  })

  it('discards the previous account snapshot and its in-flight range result', async () => {
    const annual = deferred<ProgressLoadResult>()
    const nextAccount = deferred<ProgressLoadResult>()
    mockLoadProgressData
      .mockResolvedValueOnce(successfulLoad({ sessions: [session('recent', 10, { exerciseName: 'Account A record' })], records: [record('record-1')] }))
      .mockReturnValueOnce(annual.promise)
      .mockReturnValueOnce(nextAccount.promise)
    const view = render(<ProgressPage />)
    await screen.findAllByText('Account A record')
    choosePeriod('Year')
    authUser.uid = 'user-2'
    view.rerender(<ProgressPage />)
    expect(mockLoadProgressData.mock.calls[1][2]?.aborted).toBe(true)
    expect(mockLoadProgressData).toHaveBeenLastCalledWith('user-2', 90, expect.any(AbortSignal))
    expect(screen.queryByText('Account A record')).not.toBeInTheDocument()
    await act(async () => annual.resolve(successfulLoad({ sessions: [session('stale-account', 200)], records: [record('stale-record')] })))
    expect(screen.queryByRole('region', { name: 'All exercises' })).not.toBeInTheDocument()
    await act(async () => nextAccount.resolve(successfulLoad()))
    expect(screen.getByText('No workouts yet', { exact: true })).toBeInTheDocument()
    expect(screen.queryByText('Wyciskanie sztangi')).not.toBeInTheDocument()
  })

  it('keeps analytics without a notice when only records fail, and asks for a retry when nothing else is known', async () => {
    const recordsError = new Error('records unavailable')
    mockLoadProgressData.mockResolvedValue({
      ...successfulLoad({ sessions: [session('recent', 2)] }),
      records: { status: 'error', error: recordsError },
    })

    const view = render(<ProgressPage />)

    expect(await screen.findByRole('region', { name: 'All exercises' })).toBeInTheDocument()
    expect(screen.queryByText('Could not refresh workout data.')).not.toBeInTheDocument()
    expect(consoleError).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith('[ProgressPage] records load failed', recordsError)
    choosePeriod('30 days')
    expect(workoutCount()).toBe('1')
    expect(mockLoadProgressData).toHaveBeenCalledTimes(1)

    view.unmount()
    mockLoadProgressData.mockResolvedValue({ ...successfulLoad(), records: { status: 'error', error: recordsError } })
    render(<ProgressPage />)
    expect(await screen.findByText('Could not refresh workout data.')).toBeInTheDocument()
    expectUnknownHistory()

    const refreshed = deferred<ProgressLoadResult>()
    mockLoadProgressData.mockReturnValueOnce(refreshed.promise)
    choosePeriod('30 days')
    await act(async () => refreshed.resolve(successfulLoad({ sessions: [session('new', 5)] })))
    expect(workoutCount()).toBe('1')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()

    mockLoadProgressData.mockResolvedValueOnce({ ...successfulLoad(), records: { status: 'error', error: recordsError } })
    choosePeriod('90 days')
    await screen.findByRole('button', { name: 'Try again' })
    expectUnknownHistory()
    mockLoadProgressData.mockResolvedValueOnce(successfulLoad())
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Go to Today' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('does not confirm an empty history from an uncertain load or a failed refresh of empty sessions', async () => {
    mockLoadProgressData
      .mockResolvedValueOnce(successfulLoad({ recentWorkouts: null, freshness: 'uncertain' }))
      .mockResolvedValueOnce({
        ...successfulLoad(),
        sessions: { status: 'error', error: new Error('sessions unavailable') },
      })
    render(<ProgressPage />)
    await screen.findByRole('button', { name: 'Try again' })
    expectUnknownHistory()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Could not refresh workout data.')
    expectUnknownHistory()
  })

  it('offers retry until a saved workout at the start of the range has results', async () => {
    const finishedAt = NOW - 90 * DAY_MS
    const workout = { id: 'workout-first', startedAt: finishedAt - 60_000, finishedAt, materialized: false, exercises: [] }
    mockLoadProgressData
      .mockResolvedValueOnce(successfulLoad({ recentWorkouts: [workout], freshness: 'uncertain' }))
      .mockResolvedValueOnce(successfulLoad({ recentWorkouts: [workout] }))
      .mockResolvedValueOnce(successfulLoad({ sessions: [session('first', 90)] }))

    render(<ProgressPage />)
    await screen.findByRole('button', { name: 'Try again' })
    expectUnknownHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('button', { name: 'Try again' })
    expectUnknownHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'All exercises' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('shows a sessions-unavailable notice without analytics when sessions fail', async () => {
    const sessionsError = new Error('sessions unavailable')
    mockLoadProgressData.mockResolvedValue({
      ...successfulLoad({ records: [record('record-1')] }),
      sessions: { status: 'error', error: sessionsError },
    })

    render(<ProgressPage />)

    expect((await screen.findByText('Could not refresh workout data.')).closest('[role="status"]')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'All exercises' })).not.toBeInTheDocument()
    expect(screen.queryByText('No workouts yet', { exact: true })).not.toBeInTheDocument()
    expect(consoleError).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith('[ProgressPage] sessions load failed', sessionsError)
  })

  it('shows the hard error only when both datasets fail with no previous snapshot', async () => {
    const sessionsError = new Error('sessions unavailable')
    const recordsError = new Error('records unavailable')
    mockLoadProgressData.mockResolvedValue({
      sessions: { status: 'error', error: sessionsError },
      records: { status: 'error', error: recordsError },
      firstWorkoutAt: null,
      recentWorkouts: null,
      freshness: 'uncertain',
      fetchedAt: NOW,
    })

    render(<ProgressPage />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Could not load data')
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByTestId('progress-page')).toHaveAttribute('aria-busy', 'false')
    expect(consoleError).toHaveBeenCalledTimes(2)
    expect(consoleError).toHaveBeenNthCalledWith(1, '[ProgressPage] sessions load failed', sessionsError)
    expect(consoleError).toHaveBeenNthCalledWith(2, '[ProgressPage] records load failed', recordsError)
  })

  it('replaces empty-range analytics with one longer-range action', async () => {
    mockLoadProgressData.mockResolvedValue(successfulLoad({
      sessions: [session('older', 60)],
      records: [record('record-1', { lastPerformedAt: NOW - 60 * DAY_MS })],
    }))

    render(<ProgressPage />)

    expect(await screen.findByRole('region', { name: 'All exercises' })).toBeInTheDocument()
    choosePeriod('30 days')

    const emptyStatus = screen.getByRole('status')
    expect(emptyStatus).toHaveTextContent('No workouts in this date range')
    expect(screen.queryByText('0 sessions in range')).not.toBeInTheDocument()
    fireEvent.click(within(emptyStatus).getByRole('button', { name: 'Show year' }))

    expect(screen.getByRole('group', { name: 'Date range' })).toHaveTextContent('Year')
    expect(await screen.findByRole('region', { name: 'All exercises' })).toBeInTheDocument()
    expect(mockLoadProgressData).toHaveBeenCalledTimes(2)
    expect(mockLoadProgressData).toHaveBeenLastCalledWith('user-1', 365, expect.any(AbortSignal))
  })

  it.each([
    { records: [record('record-1', { lastPerformedAt: NOW - 200 * DAY_MS })] },
    { firstWorkoutAt: NOW - 200 * DAY_MS },
    { recentWorkouts: [{ id: 'older', startedAt: NOW - 200 * DAY_MS, finishedAt: NOW - 200 * DAY_MS, materialized: true, exercises: [] }] },
  ])('offers a wider range for confirmed earlier history without sessions (%#)', async (history) => {
    mockLoadProgressData.mockResolvedValue(successfulLoad(history))

    render(<ProgressPage />)

    expect((await screen.findByText('No workouts in this date range')).closest('[role="status"]')).toBeInTheDocument()
    expect(screen.getByText('Earlier workouts are still saved.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Show year' })).toBeVisible()
    expect(screen.queryByText('No workouts yet', { exact: true })).not.toBeInTheDocument()
  })

  it('announces truncation and uncertain freshness with one retry action', async () => {
    mockLoadProgressData.mockResolvedValue(successfulLoad({
      sessions: [session('recent', 2)],
      records: [record('record-1')],
      omittedAt: NOW - 3 * DAY_MS,
      freshness: 'uncertain',
    }))

    render(<ProgressPage />)

    const notice = await waitFor(() => {
      const settledNotice = screen.getByText(/Recent workouts may not be visible yet/).closest('[role="status"]')
      expect(settledNotice).toBeInTheDocument()
      return settledNotice
    })
    expect(notice).toHaveTextContent('Workout analytics include the 5,000 most recent entries.')
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)

    const refreshed = deferred<ProgressLoadResult>()
    mockLoadProgressData.mockReturnValueOnce(refreshed.promise)
    choosePeriod('30 days')
    await act(async () => refreshed.resolve(successfulLoad({ sessions: [session('recent', 2), session('earlier', 8)] })))
    expect(workoutCount()).toBe('2')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('presents truncation as a stable limit without a retry action', async () => {
    mockLoadProgressData.mockResolvedValue(successfulLoad({
      sessions: [session('recent', 2)],
      records: [record('record-1')],
      omittedAt: NOW - 3 * DAY_MS,
    }))

    render(<ProgressPage />)

    const notice = await waitFor(() => {
      const settledNotice = screen.getByText('Data range has been limited').closest('[role="status"]')
      if (!(settledNotice instanceof HTMLElement)) throw new Error('Expected a settled truncation status.')
      return settledNotice
    })
    expect(notice).toHaveTextContent('Data range has been limited')
    expect(notice).toHaveTextContent('Workout analytics include the 5,000 most recent entries.')
    expect(within(notice).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(workoutCount()).toBe('1+')
  })

  it('retains successful previous data while retrying and merges settled partial results', async () => {
    const pendingRetry = deferred<ProgressLoadResult>()
    const sessionsError = new Error('sessions retry failed')
    mockLoadProgressData
      .mockResolvedValueOnce(successfulLoad({
        sessions: [session('recent', 2)],
        records: [record('bench-record')],
        freshness: 'uncertain',
      }))
      .mockReturnValueOnce(pendingRetry.promise)

    render(<ProgressPage />)

    const retryButton = await screen.findByRole('button', { name: 'Try again' })
    const page = screen.getByTestId('progress-page')
    fireEvent.click(retryButton)

    expect(screen.getByTestId('progress-page')).toBe(page)
    expect(page).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('region', { name: 'All exercises' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refreshing…' })).toBeDisabled()

    await act(async () => {
      pendingRetry.resolve({
        ...successfulLoad({ records: [record('squat-record')] }),
        sessions: { status: 'error', error: sessionsError },
      })
    })

    await waitFor(() => expect(page).toHaveAttribute('aria-busy', 'false'))
    expect(screen.getByRole('region', { name: 'All exercises' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Wyciskanie sztangi/ })).toBeInTheDocument()
    expect(screen.getByText('Could not refresh workout data.').closest('[role="status"]')).toBeInTheDocument()

    const refreshed = deferred<ProgressLoadResult>()
    mockLoadProgressData.mockReturnValueOnce(refreshed.promise)
    choosePeriod('30 days')
    expect(workoutCount()).toBe('1')
    await act(async () => refreshed.resolve(successfulLoad({ sessions: [session('recent', 2), session('new', 1)] })))
    expect(workoutCount()).toBe('2')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('keeps the previous session fetchedAt anchor when a retry refreshes only records', async () => {
    const sessionsError = new Error('sessions retry failed')
    mockLoadProgressData
      .mockResolvedValueOnce(successfulLoad({
        sessions: [session('edge-of-range', 80)],
        records: [record('record-1')],
        freshness: 'uncertain',
      }))
      .mockResolvedValueOnce({
        ...successfulLoad({
          records: [record('record-2')],
          fetchedAt: NOW + 30 * DAY_MS,
        }),
        sessions: { status: 'error', error: sessionsError },
      })

    render(<ProgressPage />)

    expect(await screen.findByRole('group', { name: /Weekly volume/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    const page = screen.getByTestId('progress-page')
    await waitFor(() => expect(page).toHaveAttribute('aria-busy', 'false'))
    expect(mockLoadProgressData).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('group', { name: /Weekly volume/ })).toBeInTheDocument()
    expect(workoutCount()).toBe('1')
    expect(screen.queryByText('No workouts in this date range.')).not.toBeInTheDocument()
  })

  it('counts primary and assisting sets for this week until a full week exists', async () => {
    mockLoadProgressData.mockResolvedValue(successfulLoad({
      sessions: [
        session('chest', 2, { exerciseSource: 'user', muscleGroups: ['chest', 'triceps'], totalSets: 3 }),
        session('back', 1, { exerciseSource: 'user', exerciseId: 'row', muscleGroups: ['back'], totalSets: 4 }),
      ],
    }))

    render(<ProgressPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Muscles' }))
    const block = await screen.findByRole('region', { name: 'Sets per muscle group' })
    const rows = Array.from(block.querySelectorAll('.muscle-row'), row => row.textContent)
    expect(rows).toEqual(['Back4', 'Chest3', 'Triceps1.5'])
    fireEvent.click(within(block).getByRole('button', { name: /Triceps/ }))
    expect(screen.getByText('Assisting · 3 sets × ½')).toBeInTheDocument()
  })

  it('lists each exercise best set and opens its exercise page from the row', async () => {
    mockLoadProgressData.mockResolvedValue(successfulLoad({
      sessions: [
        session('bench-old', 100, { bestSetWeight: 75, bestSetReps: 5 }),
        session('bench-1', 3, { bestSetWeight: 80, bestSetReps: 5 }),
        session('bench-2', 2, { bestSetWeight: 80, bestSetReps: 5 }),
        session('bench-3', 1, { bestSetWeight: 80, bestSetReps: 5 }),
        session('row-1', 1, { exerciseId: 'row', exerciseName: 'Wiosłowanie', bestSetWeight: 50, bestSetReps: 8 }),
        session('dip-old', 95, { exerciseSource: 'user', exerciseId: 'dip', exerciseName: 'Dipy', bestSetWeight: 0, bestSetReps: 10 }),
        session('dip-1', 1, { exerciseSource: 'user', exerciseId: 'dip', exerciseName: 'Dipy', bestSetWeight: 0, bestSetReps: 10 }),
      ],
    }))

    render(<ProgressPage />)

    fireEvent.click(await screen.findByRole('button', { name: /Unchanged/ }))
    expect(screen.getByRole('button', { name: /Wyciskanie sztangi/ })).toHaveTextContent('80 kg × 5No change')
    expect(screen.queryByRole('button', { name: /Dipy/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Unchanged' }))
    expect(screen.getByRole('button', { name: /Dipy/ })).toHaveTextContent('10 reps')
    fireEvent.click(screen.getByRole('button', { name: /Wiosłowanie/ }))
    expect(screen.getByRole('heading', { name: 'Wiosłowanie' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Add to plan' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View workout' }))
    expect(navigate).toHaveBeenLastCalledWith('/workout/workout-row-1', { state: { from: 'progress' } })
  })
})
