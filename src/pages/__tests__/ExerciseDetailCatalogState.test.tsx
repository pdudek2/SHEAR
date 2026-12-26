import { createElement, type ReactNode } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ExerciseDetailPage from '../ExerciseDetailPage'

const mocks = vi.hoisted(() => ({
  getUserExercises: vi.fn(),
  getExerciseSessions: vi.fn(),
  getExerciseRecord: vi.fn(),
  navigate: vi.fn(),
  getTemplates: vi.fn(),
  params: { source: 'user', id: 'custom-row' } as { source: string; id: string },
}))

vi.mock('../../store/authStore', () => ({
  useAuthStore: () => ({ user: { uid: 'user-1' } }),
}))

vi.mock('../../lib/userExercisesService', () => ({
  getUserExercises: mocks.getUserExercises,
}))

vi.mock('../../lib/exerciseDetailService', () => ({
  getExerciseSessions: mocks.getExerciseSessions,
  getExerciseRecord: mocks.getExerciseRecord,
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
  useDragControls: () => ({ start: () => {} }),
  useIsPresent: () => true,
  useReducedMotion: () => true,
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
  motion: new Proxy({}, {
    get: (target: Record<string, unknown>, tag: string | symbol) => {
      if (typeof tag !== 'string') return undefined
      return target[tag] ??= ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
        for (const key of Object.keys(props)) if (/^(initial|animate|exit|transition|whileTap|drag|onDrag)/.test(key)) delete props[key]
        return createElement(tag, props, children)
      }
    },
  }),
}))

beforeEach(() => {
  mocks.getUserExercises.mockReset()
  mocks.getExerciseSessions.mockReset()
  mocks.getExerciseRecord.mockReset()
  mocks.navigate.mockReset()
  mocks.params.source = 'user'
  mocks.params.id = 'custom-row'
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => vi.restoreAllMocks())

it('keeps sessions and records visible while user exercise metadata is retryable', async () => {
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
  expect(screen.getByText(/best 95 kg × 10 · est\. max 127 kg/)).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Could not load this exercise name and category. History and records are still available.',
  )

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('heading', { name: 'Wiosłowanie custom' })).toBeInTheDocument()
})

it('labels the capped session slice separately from the all-time session count', async () => {
  mocks.getUserExercises.mockResolvedValue([{
    id: 'custom-row',
    name: 'Wiosłowanie custom',
    category: 'back',
    equipment: 'cable',
    muscles: ['back'],
  }])
  mocks.getExerciseSessions.mockResolvedValue(Array.from({ length: 10 }, (_, index) => ({
    id: `session-${index}`,
    workoutId: `workout-${index}`,
    startedAt: Date.now() - (index + 1) * 86_400_000,
    label: null,
    totalSets: 3,
    totalReps: 24,
    totalVolume: 1_000,
    bestSetWeight: 80,
    bestSetReps: 8,
    sets: [{ weight: 80, reps: 8 }],
  })))
  mocks.getExerciseRecord.mockResolvedValue({
    exerciseId: 'custom-row',
    exerciseName: 'Wiosłowanie custom',
    maxWeight: 95,
    maxReps: 10,
    totalSessions: 14,
    bestVolume: 2_100,
    lastPerformedAt: Date.now() - 86_400_000,
  })

  render(<ExerciseDetailPage />)

  expect(await screen.findByText(/^14 sessions total · best 95 kg × 10/)).toBeInTheDocument()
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
  expect(mocks.getExerciseSessions).toHaveBeenCalledWith('user-1', 'custom-row', 'user', 300)
  expect(screen.getByRole('button', { name: 'Edit exercise' })).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(mocks.navigate).toHaveBeenCalledWith('/exercises')
})

it.each([2, 410])('reports a best assisted set only with all %i sessions available', async totalSessions => {
  mocks.params.source = 'global'
  mocks.params.id = 'assisted-pull-up'
  const latest = session('latest', 2, 30, 8)
  latest.sets[1] = { weight: 0, reps: 2 }
  mocks.getExerciseSessions.mockResolvedValue([latest, session('older', 100, 50, 5)])
  mocks.getExerciseRecord.mockResolvedValue({ maxWeight: 50, maxReps: 5, totalSessions, bestVolume: 750 })

  render(<ExerciseDetailPage />)

  expect(await screen.findByRole('heading', { name: '0 kg assist × 2' })).toBeInTheDocument()
  expect(screen.queryByText(/est\. max|best 50 kg/)).not.toBeInTheDocument()
  const record = screen.getByText(/sessions total/)
  if (totalSessions === 2) expect(record).toHaveTextContent('0 kg assist × 2')
  else expect(record).not.toHaveTextContent('best')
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

it('does not repeat the global workout start action in an empty exercise state', async () => {
  mocks.getUserExercises.mockResolvedValue([{
    id: 'custom-row',
    name: 'Wiosłowanie custom',
    category: 'back',
    equipment: 'cable',
    muscles: ['back'],
  }])
  mocks.getExerciseSessions.mockResolvedValue([])
  mocks.getExerciseRecord.mockResolvedValue(null)

  render(<ExerciseDetailPage />)

  expect(await screen.findByText(/No history/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Start workout' })).not.toBeInTheDocument()
  expect(mocks.navigate).not.toHaveBeenCalled()
})
