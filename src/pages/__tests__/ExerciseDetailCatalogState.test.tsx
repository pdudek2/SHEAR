import { createElement, type ReactNode } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearUserExercisesCache } from '../../hooks/useUserExercises'
import ExerciseDetailPage, { ExerciseDetail } from '../ExerciseDetailPage'

const mocks = vi.hoisted(() => ({
  user: { uid: 'user-1' },
  cachedSessions: false,
  cachedRecord: false,
  getUserExercises: vi.fn(),
  getExerciseSessions: vi.fn(),
  getExerciseRecord: vi.fn(),
  navigate: vi.fn(),
  getTemplates: vi.fn(),
  params: { source: 'user', id: 'custom-row' } as { source: string; id: string },
}))

vi.mock('../../store/authStore', () => ({
  useAuthStore: () => ({ user: mocks.user }),
}))

vi.mock('../../lib/userExercisesService', () => ({
  getUserExercises: mocks.getUserExercises,
}))

vi.mock('../../lib/firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => name,
  where: (field: string, _op: string, value: string) => ({ [field]: value }),
  limit: (count: number) => ({ count }),
  orderBy: vi.fn(),
  query: (name: string, ...filters: object[]) => ({ name, ...Object.assign({}, ...filters) }),
  getDocs: async ({ name, ...filters }: { name: string }) => {
    const sessions = name === 'exerciseSessions'
    const rows: { id?: string }[] = sessions
      ? await mocks.getExerciseSessions(filters)
      : [await mocks.getExerciseRecord(filters)].filter(Boolean)
    return {
      docs: rows.map(row => ({ id: row.id ?? 'record', data: () => row })),
      empty: rows.length === 0,
      metadata: { fromCache: sessions ? mocks.cachedSessions : mocks.cachedRecord },
    }
  },
}))

vi.mock('../../lib/templateService', () => ({
  getTemplates: mocks.getTemplates,
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return {
    ...actual,
    useParams: () => mocks.params,
    useNavigate: () => mocks.navigate,
  }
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
        for (const key of Object.keys(props)) if (/^(initial|animate|exit|transition|whileTap)/.test(key)) delete props[key]
        return createElement(tag, props, children)
      }
    },
  }),
}))

beforeEach(() => {
  clearUserExercisesCache()
  mocks.user.uid = 'user-1'
  mocks.cachedSessions = false
  mocks.cachedRecord = false
  mocks.getUserExercises.mockReset()
  mocks.getExerciseSessions.mockReset()
  mocks.getExerciseRecord.mockReset()
  mocks.navigate.mockReset()
  mocks.params.source = 'user'
  mocks.params.id = 'custom-row'
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  window.history.replaceState(null, '')
  vi.restoreAllMocks()
})

it.each([false, true])('keeps history visible with one retry for missing metadata (cached history: %s)', async cached => {
  mocks.cachedSessions = mocks.cachedRecord = cached
  mocks.getUserExercises
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([{
      id: 'custom-row',
      name: 'Wiosłowanie custom',
      category: 'back',
      equipment: 'cable',
      muscles: ['back'],
    }])
  mocks.getExerciseSessions.mockResolvedValue([{
    id: 'session-1',
    workoutId: 'workout-1',
    startedAt: Date.now() - 86_400_000,
    label: 'Day siły',
    totalSets: 3,
    totalReps: 24,
    totalVolume: 1_800,
    bestSetWeight: 80,
    bestSetReps: 8,
    sets: [{ weight: 80, reps: 8 }],
  }])
  mocks.getExerciseRecord.mockResolvedValue({
    exerciseId: 'custom-row',
    exerciseName: 'Wiosłowanie custom',
    maxWeight: 95,
    maxReps: 10,
    totalSessions: 4,
    bestVolume: 2_100,
    lastPerformedAt: Date.now() - 86_400_000,
  })

  render(<ExerciseDetailPage />)

  expect(await screen.findByRole('heading', { name: 'Wiosłowanie custom' })).toBeInTheDocument()
  expect(screen.getByText(/Day siły/)).toBeInTheDocument()
  expect(screen.getByText(/best 95 kg × 10/)).toBeInTheDocument()
  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent(/name and category/)
  if (cached) {
    expect(alert).toHaveTextContent(/sessions.*record.*device/i)
    expect(screen.queryByText(/sessions total/)).not.toBeInTheDocument()
  } else {
    expect(alert).toHaveTextContent('History and records are still available.')
  }

  mocks.cachedSessions = mocks.cachedRecord = false
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('button', { name: 'Edit exercise' })).toBeInTheDocument()
  expect(await screen.findByText(/4 sessions total · best 95 kg × 10 · est\. max 127 kg/)).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it.each([410, null])('never uses a capped list as the lifetime count (record count: %s)', async totalSessions => {
  mocks.getUserExercises.mockResolvedValue([{
    id: 'custom-row',
    name: 'Wiosłowanie custom',
    category: 'back',
    equipment: 'cable',
    muscles: ['back'],
  }])
  mocks.getExerciseSessions.mockResolvedValue(Array.from({ length: 300 }, (_, index) =>
    session(String(index), index * 7 + 1, 80, 8)))
  mocks.getExerciseRecord.mockResolvedValue(totalSessions === null ? null : {
    exerciseId: 'custom-row',
    exerciseName: 'Wiosłowanie custom',
    maxWeight: 95,
    maxReps: 10,
    totalSessions,
    bestVolume: 2_100,
    lastPerformedAt: Date.now() - 86_400_000,
  })

  render(<ExerciseDetailPage />)

  expect(await screen.findByRole('heading', { name: '80 kg × 8' })).toBeInTheDocument()
  if (totalSessions) expect(screen.getByText(/^410 sessions total · best 95 kg × 10/)).toBeInTheDocument()
  else expect(screen.queryByText(/sessions total/)).not.toBeInTheDocument()
  expect(screen.queryByText('Total')).not.toBeInTheDocument()
})

it('uses the record total when recent session rows are unavailable', async () => {
  mocks.getUserExercises.mockResolvedValue([])
  mocks.getExerciseSessions.mockResolvedValue([])
  mocks.getExerciseRecord.mockResolvedValue({
    exerciseId: 'custom-row',
    exerciseName: 'Archiwalne wiosłowanie',
    maxWeight: 95,
    maxReps: 10,
    totalSessions: 4,
    bestVolume: 2_100,
    lastPerformedAt: Date.now() - 86_400_000,
  })

  render(<ExerciseDetailPage />)

  expect(await screen.findByText('4 sessions total · best 95 kg × 10 · est. max 127 kg')).toBeInTheDocument()
  expect(screen.queryByText(/No history/)).not.toBeInTheDocument()
})

const DAY = 86_400_000
const session = (id: string, daysAgo: number, weight: number, reps: number, sets = 3) => ({
  id,
  workoutId: `workout-${id}`,
  startedAt: Date.now() - daysAgo * DAY,
  label: null,
  totalSets: sets,
  totalReps: reps * sets,
  totalVolume: weight * reps * sets,
  bestSetWeight: weight,
  bestSetReps: reps,
  sets: Array.from({ length: sets }, () => ({ weight, reps })),
})

it('charts weight or volume for a weighted exercise, with edit only for your own', async () => {
  mocks.getUserExercises.mockResolvedValue([{ id: 'custom-row', name: 'Wiosłowanie custom', category: 'back', equipment: 'cable', muscles: ['back'] }])
  mocks.getExerciseSessions.mockResolvedValue([session('latest', 2, 75, 4), session('middle', 9, 100, 4), session('oldest', 16, 85, 4)])
  mocks.getExerciseRecord.mockResolvedValue(null)

  render(<ExerciseDetailPage />)

  const measure = await screen.findByRole('group', { name: 'Chart measure' })
  expect(within(measure).getByRole('button', { name: 'Weight' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('heading', { name: '75 kg × 4' })).toBeInTheDocument()
  fireEvent.click(within(measure).getByRole('button', { name: 'Volume' }))
  expect(within(measure).getByRole('button', { name: 'Volume' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('heading', { name: '900 kg' })).toBeInTheDocument()
  expect(mocks.getExerciseSessions).toHaveBeenCalledExactlyOnceWith({
    userId: 'user-1', exerciseId: 'custom-row', exerciseSource: 'user', count: 300,
  })
  expect(mocks.getExerciseRecord).toHaveBeenCalledExactlyOnceWith({
    userId: 'user-1', exerciseId: 'custom-row', exerciseSource: 'user', count: 1,
  })
  expect(screen.getByRole('button', { name: 'Edit exercise' })).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/exercises')
})

it.each([
  { totalSessions: 2, cached: false },
  { totalSessions: 410, cached: false },
  { totalSessions: 2, cached: true },
])('reports a best assisted set only with all sessions confirmed ($totalSessions total, cached $cached)', async ({ totalSessions, cached }) => {
  mocks.params.source = 'global'
  mocks.params.id = 'assisted-pull-up'
  mocks.cachedSessions = cached
  const latest = session('latest', 2, 30, 8)
  latest.sets[1] = { weight: 0, reps: 2 }
  mocks.getExerciseSessions.mockResolvedValue([latest, session('older', 100, 50, 5)])
  mocks.getExerciseRecord.mockResolvedValue({ maxWeight: 50, maxReps: 5, totalSessions, bestVolume: 750 })

  render(<ExerciseDetailPage />)

  expect(await screen.findByRole('heading', { name: '0 kg assist × 2' })).toBeInTheDocument()
  expect(screen.queryByText(/est\. max|best 50 kg/)).not.toBeInTheDocument()
  const record = screen.getByText(/sessions total/)
  if (cached) expect(screen.getByRole('alert')).toHaveTextContent(/sessions.*device/i)
  if (totalSessions === 2 && !cached) expect(record).toHaveTextContent('0 kg assist × 2')
  else expect(record).not.toHaveTextContent('best')
})

it('keeps cached sessions and the selected view through a failed refresh, then replaces them on recovery', async () => {
  mocks.params.source = 'global'
  mocks.params.id = 'bench-press'
  mocks.cachedSessions = mocks.cachedRecord = true
  mocks.getExerciseSessions.mockResolvedValueOnce([session('older', 150, 75, 4)])
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue([session('newer', 100, 80, 4)])
  mocks.getExerciseRecord.mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ totalSessions: 5, maxWeight: 95, maxReps: 10 })

  const { unmount } = render(<ExerciseDetailPage />)

  const range = await screen.findByRole('button', { name: '90 days' })
  expect(screen.getByRole('alert')).toHaveTextContent(/sessions.*device/i)
  expect(screen.getByRole('alert')).toHaveTextContent(/record/i)
  expect(screen.queryByText(/No sessions|No history|sessions? total/i)).not.toBeInTheDocument()
  fireEvent.click(range)
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Year' }))
  fireEvent.click(screen.getByRole('button', { name: 'Volume' }))
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(screen.getByRole('heading', { name: '900 kg' })).toBeInTheDocument()
  expect(screen.getByRole('status')).toBeInTheDocument()
  const retry = await screen.findByRole('button', { name: 'Try again' })
  expect(screen.getByRole('button', { name: 'Year' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '900 kg' })).toBeInTheDocument()

  mocks.cachedSessions = mocks.cachedRecord = false
  fireEvent.click(retry)
  expect(await screen.findByRole('heading', { name: '960 kg' })).toBeInTheDocument()
  expect(screen.getByText(/5 sessions total · best 95 kg/)).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'View workout' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/workout/workout-newer', { state: { from: 'exercise' } })
  unmount()
  const { rerender } = render(<ExerciseDetailPage />)
  expect(await screen.findByRole('heading', { name: '960 kg' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Year' })).toBeInTheDocument()
  mocks.user = { uid: 'user-2' }
  mocks.getExerciseSessions.mockResolvedValue([session('own', 2, 45, 8)])
  mocks.getExerciseRecord.mockResolvedValue(null)
  rerender(<ExerciseDetailPage />)
  expect(await screen.findByRole('heading', { name: '45 kg × 8' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '90 days' })).toBeInTheDocument()
})

it('keeps known sessions if a retry finds only an older subset in the cache', async () => {
  mocks.params.source = 'global'
  mocks.params.id = 'bench-press'
  const older = session('older', 100, 60, 4)
  mocks.getExerciseSessions.mockResolvedValueOnce([session('latest', 2, 75, 4), older]).mockResolvedValue([older])
  mocks.cachedRecord = true
  mocks.getExerciseRecord.mockResolvedValueOnce({ totalSessions: 5, maxWeight: 95, maxReps: 10 })
    .mockRejectedValueOnce(new Error('offline'))

  render(<ExerciseDetailPage />)

  expect(await screen.findByRole('heading', { name: '75 kg × 4' })).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent(/record.*device/i)
  expect(screen.queryByText(/sessions total/)).not.toBeInTheDocument()
  mocks.cachedSessions = true
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/sessions.*device/i)
  expect(screen.getByRole('heading', { name: '75 kg × 4' })).toBeInTheDocument()
  expect(screen.getByText(/95 kg × 10/)).toBeInTheDocument()
})

it.each([false, true])('keeps the record when sessions fail (cached record: %s)', async cached => {
  mocks.params.source = 'global'
  mocks.params.id = 'bench-press'
  mocks.cachedRecord = cached
  mocks.getExerciseSessions.mockRejectedValue(new Error('offline'))
  mocks.getExerciseRecord.mockResolvedValue({ totalSessions: 4, maxWeight: 95, maxReps: 10 })

  render(<ExerciseDetailPage />)

  await screen.findByRole('button', { name: 'Try again' })
  expect(screen.getByRole('alert')).toHaveTextContent(/sessions/i)
  expect(screen.getByText(/95 kg × 10/)).toBeInTheDocument()
  expect(screen.queryByText(/No sessions|No history/i)).not.toBeInTheDocument()
  if (cached) {
    expect(screen.getByRole('alert')).toHaveTextContent(/record.*device/i)
    expect(screen.queryByText(/sessions total/)).not.toBeInTheDocument()
  } else {
    expect(screen.getByText(/4 sessions total/)).toBeInTheDocument()
  }
})

it.each(['global', 'user'])('keeps the %s session name without inventing a total when the record fails', async source => {
  mocks.params.source = source
  mocks.params.id = source === 'global' ? 'bench-press' : 'custom-row'
  mocks.getUserExercises.mockResolvedValue([])
  mocks.getExerciseSessions.mockResolvedValue([
    { ...session('latest', 2, 75, 4), exerciseName: '  ' },
    { ...session('older', 7, 70, 5), exerciseName: 'Wiosłowanie z hantlami' },
  ])
  mocks.getExerciseRecord.mockRejectedValue(new Error('offline'))

  render(<ExerciseDetailPage />)

  await screen.findByRole('button', { name: 'Try again' })
  expect(screen.getByRole('alert')).toHaveTextContent(/record/i)
  expect(screen.getByRole('heading', { name: source === 'global' ? 'Bench Press' : 'Wiosłowanie z hantlami' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '75 kg × 4' })).toBeInTheDocument()
  expect(screen.queryByText(/sessions? total/)).not.toBeInTheDocument()
})

it('isolates the open picker by account and exercise, including late reads', async () => {
  let resolve!: (rows: ReturnType<typeof session>[]) => void
  const pending = new Promise<ReturnType<typeof session>[]>(done => { resolve = done })
  mocks.getExerciseSessions.mockResolvedValueOnce([session('private', 2, 75, 4)])
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce([session('own', 2, 30, 8)])
  mocks.getExerciseRecord.mockResolvedValueOnce({ totalSessions: 5, maxWeight: 95, maxReps: 10 }).mockResolvedValue(null)
  mocks.getUserExercises.mockResolvedValue([{ id: 'bench-press', name: 'Custom press', muscles: [] }])
  const embedded = (source: string) => <ExerciseDetail source={source} id="bench-press" onBack={mocks.navigate} />
  const { rerender } = render(embedded('global'))
  expect(await screen.findByRole('heading', { name: '75 kg × 4' })).toBeInTheDocument()

  mocks.user = { uid: 'user-2' }
  rerender(embedded('global'))
  expect(screen.queryByRole('heading', { name: '75 kg × 4' })).not.toBeInTheDocument()
  expect(screen.queryByText(/95 kg/)).not.toBeInTheDocument()
  rerender(embedded('user'))
  expect(await screen.findByRole('heading', { name: '30 kg × 8' })).toBeInTheDocument()
  await act(async () => { resolve([session('late', 2, 100, 8)]) })
  expect(screen.getByRole('heading', { name: '30 kg × 8' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Back|View workout|Add to plan/ })).not.toBeInTheDocument()
})

it('charts reps for a bodyweight exercise and shows no weight for it', async () => {
  mocks.params.source = 'global'
  mocks.params.id = 'pull-up'
  mocks.getExerciseSessions.mockResolvedValue([session('latest', 2, 0, 10), session('oldest', 9, 0, 8)])
  mocks.getExerciseRecord.mockResolvedValue({ exerciseId: 'pull-up', exerciseName: 'Pull-up', maxWeight: 0, maxReps: 12, totalSessions: 2, bestVolume: 0, lastPerformedAt: Date.now() - DAY })

  render(<ExerciseDetailPage />)

  expect(await screen.findByText('2 sessions total · best 12 reps')).toBeInTheDocument()
  expect(screen.queryByRole('group', { name: 'Chart measure' })).not.toBeInTheDocument()
  expect(screen.getByText('Reps', { selector: '.lift-controls strong' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '10 reps' })).toBeInTheDocument()
  expect(screen.getByText('10 reps', { selector: '.lift-row span' })).toBeInTheDocument()
  expect(screen.queryByText(/top|0 kg|est\. max/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Edit exercise' })).not.toBeInTheDocument()
})

it('adds to a plan day by its id and disables a day that already holds the exercise', async () => {
  mocks.params.source = 'global'
  mocks.params.id = 'bench-press'
  mocks.getExerciseSessions.mockResolvedValue([])
  mocks.getExerciseRecord.mockResolvedValue(null)
  const row = (exerciseId: string, name: string) => ({ exerciseId, exerciseSource: 'global', name, sets: 3, targetReps: 8, targetWeight: 0 })
  mocks.getTemplates.mockResolvedValue([{
    id: 'ppl', userId: 'user-1', name: 'Push Pull Legs', createdAt: 1, updatedAt: 1,
    days: [
      { id: 'push', name: 'Push', exercises: [row('bench-press', 'Bench Press')] },
      { id: 'pull', name: 'Pull', exercises: [row('pull-up', 'Pull-up')] },
    ],
  }])

  render(<ExerciseDetailPage />)

  fireEvent.click(await screen.findByRole('button', { name: 'Add to plan' }))
  const push = await screen.findByRole('button', { name: 'Add to Push from plan Push Pull Legs' })
  expect(push).toBeDisabled()
  expect(push).toHaveTextContent('Already in this day')
  fireEvent.click(screen.getByRole('button', { name: 'Add to Pull from plan Push Pull Legs' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/templates/ppl/edit', {
    state: { addExercise: { exerciseId: 'bench-press', name: 'Bench Press', source: 'global', dayId: 'pull' } },
  })
})

it('shows a not-found state for an unknown global exercise without loading history', async () => {
  mocks.params.source = 'global'
  mocks.params.id = 'does-not-exist'

  render(<ExerciseDetailPage />)

  expect(await screen.findByRole('heading', { name: 'Exercise not found' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Start workout' })).not.toBeInTheDocument()
  expect(mocks.getExerciseSessions).not.toHaveBeenCalled()
  expect(mocks.getExerciseRecord).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Back to library' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/exercises')
})

it('keeps deleted user exercises readable when materialized history remains', async () => {
  mocks.getUserExercises.mockResolvedValue([])
  mocks.getExerciseSessions.mockResolvedValue([{
    id: 'session-1',
    workoutId: 'workout-1',
    startedAt: Date.now() - 86_400_000,
    label: 'Day siły',
    totalSets: 3,
    totalReps: 24,
    totalVolume: 1_800,
    bestSetWeight: 80,
    bestSetReps: 8,
    sets: [{ weight: 80, reps: 8 }],
  }])
  mocks.getExerciseRecord.mockResolvedValue({
    exerciseId: 'custom-row',
    exerciseName: 'Archiwalne wiosłowanie',
    maxWeight: 95,
    maxReps: 10,
    totalSessions: 4,
    bestVolume: 2_100,
    lastPerformedAt: Date.now() - 86_400_000,
  })

  render(<ExerciseDetailPage />)

  expect(await screen.findByRole('heading', { name: 'Archiwalne wiosłowanie' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Exercise not found' })).not.toBeInTheDocument()
  expect(screen.getByText(/Day siły/)).toBeInTheDocument()
})

it('only shows an empty exercise after the server confirms the missing history', async () => {
  mocks.getUserExercises.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([{
    id: 'custom-row',
    name: 'Wiosłowanie custom',
    category: 'back',
    equipment: 'cable',
    muscles: ['back'],
  }])
  mocks.getExerciseSessions.mockResolvedValue([])
  mocks.getExerciseRecord.mockResolvedValue(null)
  mocks.cachedSessions = true

  render(<ExerciseDetailPage />)

  expect(await screen.findByText('Could not load exercise')).toBeInTheDocument()
  expect(screen.queryByText(/No history|Similar exercises/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Back' })).toBeVisible()
  mocks.cachedSessions = false
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(/No history/)).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Wiosłowanie custom' })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Start workout' })).not.toBeInTheDocument()
  expect(mocks.navigate).not.toHaveBeenCalled()
})

it('renders the real global exercise header immediately on first frame while history is still pending, without premature empty state', async () => {
  mocks.params.source = 'global'
  mocks.params.id = 'hip-thrust'
  let resolveSessions!: (rows: unknown[]) => void
  let resolveRecord!: (row: unknown) => void
  mocks.getExerciseSessions.mockReturnValue(new Promise((resolve) => { resolveSessions = resolve }))
  mocks.getExerciseRecord.mockReturnValue(new Promise((resolve) => { resolveRecord = resolve }))

  const { container } = render(<ExerciseDetailPage />)

  expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'Hip Thrust' })).toBeInTheDocument()
  expect(screen.getByText('Legs · Barbell · Glutes · Hamstrings')).toBeInTheDocument()
  expect(container.querySelector('.lift-detail')).not.toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('Loading exercise...')
  expect(screen.queryByText(/No history|No sessions|Similar exercises/i)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Add to plan' })).not.toBeInTheDocument()

  await act(async () => {
    resolveSessions([])
    resolveRecord(null)
  })

  expect(await screen.findByText('No history yet')).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'Hip Thrust' })).toBeInTheDocument()
  expect(screen.getByText('Legs · Barbell · Glutes · Hamstrings')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Add to plan' })).toBeInTheDocument()
})

it('renders the real known header while loading in embedded mode and still transitions cleanly to error state on failure', async () => {
  let rejectSessions!: (error: Error) => void
  let rejectRecord!: (error: Error) => void
  mocks.getExerciseSessions.mockReturnValue(new Promise((_, reject) => { rejectSessions = reject }))
  mocks.getExerciseRecord.mockReturnValue(new Promise((_, reject) => { rejectRecord = reject }))

  const { container } = render(<ExerciseDetail source="global" id="hip-thrust" onBack={mocks.navigate} />)

  expect(container.querySelector('.lib-detail.lib-embedded .lift-detail')).not.toBeNull()
  expect(screen.getByRole('heading', { level: 1, name: 'Hip Thrust' })).toBeInTheDocument()
  expect(screen.getByText('Legs · Barbell · Glutes · Hamstrings')).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('Loading exercise...')
  expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
  expect(screen.queryByText(/No history|Similar exercises/i)).not.toBeInTheDocument()

  await act(async () => {
    rejectSessions(new Error('offline'))
    rejectRecord(new Error('offline'))
  })

  expect(await screen.findByText('Could not load exercise')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
})

it('shows a warm custom exercise header only for its owning account while history loads', async () => {
  mocks.params.source = 'user'
  mocks.params.id = 'custom-row'
  const customRow = {
    id: 'custom-row',
    name: 'Wiosłowanie custom',
    category: 'back',
    equipment: 'cable',
    muscles: ['back'],
  }

  let resolveColdCatalog!: (rows: typeof customRow[]) => void
  let resolveColdSessions!: (rows: unknown[]) => void
  let resolveColdRecord!: (row: unknown) => void
  mocks.getUserExercises.mockReturnValueOnce(new Promise((resolve) => { resolveColdCatalog = resolve }))
  mocks.getExerciseSessions.mockReturnValueOnce(new Promise((resolve) => { resolveColdSessions = resolve }))
  mocks.getExerciseRecord.mockReturnValueOnce(new Promise((resolve) => { resolveColdRecord = resolve }))

  const first = render(<ExerciseDetailPage />)
  expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('Loading exercise...')

  await act(async () => {
    resolveColdCatalog([customRow])
    resolveColdSessions([])
    resolveColdRecord(null)
  })
  expect(await screen.findByRole('heading', { level: 1, name: 'Wiosłowanie custom' })).toBeInTheDocument()
  first.unmount()

  let resolveWarmSessions!: (rows: unknown[]) => void
  let resolveWarmRecord!: (row: unknown) => void
  mocks.getUserExercises.mockReturnValueOnce(new Promise(() => undefined))
  mocks.getExerciseSessions.mockReturnValueOnce(new Promise((resolve) => { resolveWarmSessions = resolve }))
  mocks.getExerciseRecord.mockReturnValueOnce(new Promise((resolve) => { resolveWarmRecord = resolve }))

  const warm = render(<ExerciseDetailPage />)
  expect(screen.getByRole('heading', { level: 1, name: 'Wiosłowanie custom' })).toBeInTheDocument()
  expect(screen.getByText('Back · Cable · Custom')).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('Loading exercise...')
  expect(screen.queryByText(/No history/i)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Edit exercise' })).not.toBeInTheDocument()

  mocks.user = { uid: 'user-2' }
  mocks.getUserExercises.mockReturnValueOnce(new Promise(() => undefined))
  mocks.getExerciseSessions.mockReturnValueOnce(new Promise(() => undefined))
  mocks.getExerciseRecord.mockReturnValueOnce(new Promise(() => undefined))
  warm.rerender(<ExerciseDetailPage />)

  expect(screen.queryByRole('heading', { name: 'Wiosłowanie custom' })).not.toBeInTheDocument()
  expect(screen.queryByText('Back · Cable · Custom')).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('Loading exercise...')

  resolveWarmSessions([])
  resolveWarmRecord(null)
  warm.unmount()
})
