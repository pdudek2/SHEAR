import { act, fireEvent, render, screen } from '@testing-library/react'
import type { User } from 'firebase/auth'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import MobileInteractionProvider from '../../components/MobileInteractionProvider'
import { subscribeToActiveSession } from '../../lib/activeSessionService'
import { getReadiness } from '../../lib/readinessService'
import { MAX_ACTIVE_SESSION_AGE_MS } from '../../lib/sessionDuration'
import * as templates from '../../lib/templateService'
import { ROUGH_DAY, todayKey } from '../../shared/readiness'
import { useAuthStore } from '../../store/authStore'
import { useWorkoutStore, type ActiveWorkout } from '../../store/workoutStore'
import WorkoutPage from '../WorkoutPage'

vi.mock('../../lib/firebase', () => ({ auth: {}, db: {} }))
vi.mock('../../lib/activeSessionService', () => ({
  subscribeToActiveSession: vi.fn(() => () => {}),
  saveActiveSession: async () => ({ sessionRevision: 'saved' }),
}))
vi.mock('../../lib/workoutClosureService', () => ({
  finalizeWorkout: async (workoutId: string) => ({ workoutId, status: 'materialized' }),
}))
vi.mock('../../lib/workoutService', () => ({ getRecentWorkouts: async () => [] }))
vi.mock('../../lib/userExercisesService', () => ({ getUserExercises: async () => [] }))
vi.mock('../../lib/exerciseDetailService', () => ({ getExerciseSessions: async () => [] }))
vi.mock('../../lib/readinessService', () => ({ getReadiness: vi.fn() }))
vi.mock('../../lib/overloadService', () => ({
  readProgressionSessions: async () => [{ finishedAt: Date.now(), sets: [{ weight: 40, reps: 8 }] }],
}))

const bench = {
  exerciseId: 'bench-press', exerciseSource: 'global' as const, name: 'Bench Press',
  sets: [{ weight: '100', reps: '8', done: false }, { weight: '140', reps: '5', done: false }],
}
const unweighted = { ...bench, sets: [{ weight: '', reps: '8', done: false }] }
const session: ActiveWorkout = { sessionId: 'original', startedAt: Date.now(), exercises: [bench] }

async function receive(workout: ActiveWorkout, fromCache = false) {
  const [, onChange] = vi.mocked(subscribeToActiveSession).mock.lastCall!
  await act(async () => onChange({ session: workout, sessionRevision: crypto.randomUUID(), fromCache, hasPendingWrites: false }))
}

beforeEach(async () => {
  vi.useFakeTimers()
  localStorage.clear()
  vi.mocked(getReadiness).mockReset().mockResolvedValue(null)
  useWorkoutStore.getState().clearWorkout()
  useAuthStore.getState().setUser({ uid: 'user-1' } as User)
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/workout/new']}>
        <MobileInteractionProvider>
          <Routes>
            <Route path="/workout/new" element={<WorkoutPage />} />
            <Route path="/workout/:id" element={<h1>Saved workout</h1>} />
            <Route path="/dashboard" element={<h1>Train</h1>} />
          </Routes>
        </MobileInteractionProvider>
        <Toaster />
      </MemoryRouter>,
    )
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function askToLog(name = 'Log set 1 for Bench Press') {
  fireEvent.click(screen.getByRole('button', { name }))
  // Sonner mounts the question in a task and starts dismissing it on a later animation frame.
  act(() => { vi.advanceTimersByTime(0) })
}

it('cannot log the next set with an old weight confirmation when another device removes the first set', async () => {
  await receive(session)
  askToLog()
  const log = screen.getByRole('button', { name: 'Log anyway' })
  await receive(session, true)
  window.dispatchEvent(new Event('online'))
  await receive({ ...session, exercises: [{ ...bench, sets: bench.sets.slice(1) }] })
  fireEvent.click(log)

  expect(useWorkoutStore.getState().active?.exercises[0].sets[0]).toMatchObject({ weight: '140', done: false })
})

it('cannot use a no-weight confirmation to log a newly entered weight', async () => {
  await receive({ ...session, exercises: [unweighted] })
  askToLog()
  const log = screen.getByRole('button', { name: 'Log without weight' })
  fireEvent.change(screen.getByRole('spinbutton', { name: /Weight, Bench Press/ }), { target: { value: '140' } })
  fireEvent.click(log)

  expect(useWorkoutStore.getState().active?.exercises[0].sets[0]).toMatchObject({ weight: '140', done: false })
})

it('keeps a fresh weight confirmation while the previous question is closing', async () => {
  await receive(session)
  await act(async () => { vi.runOnlyPendingTimers() })
  askToLog()
  fireEvent.change(screen.getByRole('spinbutton', { name: /Weight, Bench Press/ }), { target: { value: '120' } })
  act(() => { vi.advanceTimersToNextFrame() })
  act(() => { vi.advanceTimersToNextFrame() })
  askToLog()
  await act(async () => { vi.runOnlyPendingTimers() })
  fireEvent.click(screen.getByRole('button', { name: 'Log anyway' }))

  expect(useWorkoutStore.getState().active?.exercises[0].sets[0]).toMatchObject({ weight: '120', done: true })
})

it('does not send Enter weight to an exercise that replaced the one in the question', async () => {
  await receive({ ...session, exercises: [unweighted] })
  askToLog()
  const enter = screen.getByRole('button', { name: 'Enter weight' })
  await receive({ ...session, exercises: [{ ...unweighted, exerciseId: 'deadlift', name: 'Deadlift' }] })
  fireEvent.click(enter)

  expect(screen.getByRole('spinbutton', { name: /Weight, Deadlift/ })).not.toHaveFocus()
})

it.each(['original', 'replacement'])('only logs and finishes the session that asked for confirmation (current session: %s)', async (sessionId) => {
  await receive({ ...session, exercises: [unweighted] })
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
  askToLog('Log 1 set and finish')
  const log = screen.getByRole('button', { name: 'Log without weight' })
  if (sessionId === 'replacement') await receive({ ...session, sessionId })
  await act(async () => { fireEvent.click(log) })

  if (sessionId === 'replacement') expect(useWorkoutStore.getState().active).toMatchObject({ ...session, sessionId })
  else expect(screen.getByRole('heading', { name: 'Saved workout' })).toBeVisible()
})

it.each(['minimizing', 'reviewing an old session'])('cannot log through a stale question after %s', async (action) => {
  await receive(session)
  askToLog()
  const log = screen.getByRole('button', { name: 'Log anyway' })
  if (action === 'minimizing') {
    fireEvent.click(screen.getByRole('button', { name: 'Back to Train' }))
    expect(screen.getByRole('heading', { name: 'Train' })).toBeVisible()
  } else {
    vi.setSystemTime(session.startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1)
    await receive(session)
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
  }
  fireEvent.click(log)

  expect(useWorkoutStore.getState().active).toMatchObject(session)
})

it('still logs the requested superset member when only its partner changed', async () => {
  const pair = (weight: string) => ({
    ...session, exercises: [
      { ...bench, group: 'pair', exerciseId: 'deadlift', name: 'Deadlift', sets: [{ weight, reps: '6', done: false }] },
      { ...bench, group: 'pair' },
    ],
  })
  await receive(pair('60'))
  askToLog('Mark set 1B for Bench Press')
  await receive(pair('65'))
  fireEvent.click(screen.getByRole('button', { name: 'Log anyway' }))

  expect(useWorkoutStore.getState().active?.exercises.map(exercise => exercise.sets[0])).toMatchObject([
    { weight: '65', done: false },
    { weight: '100', done: true },
  ])
})

it('waits for the new session’s target before offering progression from the same plan', async () => {
  const plan = (targetReps: number) => ({
    id: 'my-plan', userId: 'user-1', name: 'Push', editBaseline: null, createdAt: 1, updatedAt: targetReps,
    days: [{ id: 'a', name: 'Push', exercises: [{ ...bench, sets: 1, targetWeight: 40, targetReps }] }],
  })
  const original = plan(8)
  const updated = plan(12)
  let resolve!: (plan: typeof updated) => void
  const pending = new Promise<typeof updated>(done => { resolve = done })
  vi.spyOn(templates, 'getTemplate').mockResolvedValueOnce(original).mockReturnValueOnce(pending)
  const first = templates.buildActiveWorkoutFromTemplate(original)
  await receive(first)
  expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled()
  await receive(first, true)
  window.dispatchEvent(new Event('online'))
  await receive(templates.buildActiveWorkoutFromTemplate(updated))
  expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument()

  await act(async () => resolve(updated))
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  expect(useWorkoutStore.getState().active?.exercises[0].sets[0]).toMatchObject({ weight: '40', reps: '10' })
})

it('does not carry a raise into a new session on a low-readiness day', async () => {
  const first = { ...session, exercises: [{ ...bench, sets: [{ weight: '40', reps: '8', done: false }] }] }
  await receive(first)
  expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled()
  vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000)
  const entry = { ...ROUGH_DAY, userId: 'user-1', date: todayKey(), createdAt: Date.now() }
  vi.mocked(getReadiness).mockImplementationOnce(async (uid, date) => uid === entry.userId && date === entry.date ? entry : null)
  await receive({ ...first, startedAt: Date.now(), sessionId: 'new-day' })
  expect(screen.queryByRole('button', { name: 'Apply' })).not.toBeInTheDocument()
})
