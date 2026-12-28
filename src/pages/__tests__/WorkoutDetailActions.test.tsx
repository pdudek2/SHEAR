import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { createMemoryRouter, Link, Outlet, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiRejectedError } from '../../lib/authedApi'
import { clearWorkoutDeleteRecovery, writeWorkoutDeleteRecovery } from '../../lib/workoutDeleteRecovery'
import type { WorkoutSummary } from '../../lib/workoutService'
import WorkoutDetailPage from '../WorkoutDetailPage'
import { useAuthStore } from '../../store/authStore'
import { useDashboardStore } from '../../store/dashboardStore'
import { useProfileStore } from '../../store/profileStore'
import type { User } from 'firebase/auth'

const workout: WorkoutSummary = {
  id: 'workout-1',
  startedAt: Date.UTC(2026, 6, 11, 8),
  finishedAt: Date.UTC(2026, 6, 11, 9),
  materialized: true,
  label: 'Push day',
  exercises: [{
    exerciseId: 'bench-press',
    exerciseSource: 'global',
    name: 'Wyciskanie',
    sets: [{ weight: 80, reps: 5 }],
  }],
}

const mocks = vi.hoisted(() => ({
  getWorkout: vi.fn(),
  readWorkoutMutationState: vi.fn(),
  deleteWorkout: vi.fn(),
  deleteGuards: [] as unknown[],
  retryWorkoutMaterialization: vi.fn(),
  updateWorkout: vi.fn(),
  getUserExercises: vi.fn(),
  toast: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('../../lib/workoutService', async () => {
  const actual = await vi.importActual<typeof import('../../lib/workoutService')>('../../lib/workoutService')
  return {
    ...actual,
    getWorkout: mocks.getWorkout,
    readWorkoutMutationState: mocks.readWorkoutMutationState,
    // Persistence belongs to the service; reproduce its resolved-result contract in this UI mock.
    deleteWorkout: async (id: string, guard?: unknown) => {
      mocks.deleteGuards.push(guard)
      const uid = useAuthStore.getState().user!.uid
      const result = await mocks.deleteWorkout(id)
      if (result.status === 'deleted') clearWorkoutDeleteRecovery(uid, id)
      else writeWorkoutDeleteRecovery(uid, { workoutId: id, status: result.status })
      return result
    },
    retryWorkoutMaterialization: mocks.retryWorkoutMaterialization,
    updateWorkout: mocks.updateWorkout,
  }
})

vi.mock('../../lib/userExercisesService', () => ({
  getUserExercises: mocks.getUserExercises,
}))

vi.mock('../../components/ExercisePicker', () => ({ default: () => null }))

vi.mock('sonner', () => ({
  toast: Object.assign(mocks.toast, { success: mocks.toastSuccess, error: mocks.toastError, dismiss: () => undefined }),
}))

vi.mock('framer-motion', () => {
  // One component per tag: a fresh function per access would remount every motion subtree on each render.
  const components = new Map<string, (props: { children?: ReactNode } & Record<string, unknown>) => ReactNode>()
  return {
    useReducedMotion: () => true,
    useDragControls: () => ({ start: () => undefined }),
    useIsPresent: () => true,
    AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
    motion: new Proxy({}, {
      get: (_target, tag: string | symbol) => {
        if (typeof tag !== 'string') return undefined
        if (!components.has(tag)) components.set(tag, ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
          for (const key of ['initial', 'animate', 'exit', 'transition', 'whileTap', 'drag', 'dragControls', 'dragListener', 'dragConstraints', 'dragElastic', 'dragMomentum', 'onDragEnd']) delete props[key]
          return createElement(tag, props, children)
        })
        return components.get(tag)
      },
    }),
  }
})

// Delete lives in the ⋯ sheet next to the title.
async function clickDeleteWorkout() {
  fireEvent.click(screen.getByRole('button', { name: 'More workout actions' }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete workout' })) })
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

function renderPage(initialEntries: Array<string | { pathname: string; state?: unknown }> = [
  { pathname: '/workout/workout-1', state: { workoutPreview: workout, previewUid: 'user-1' } },
]) {
  // A data router, as in the app: the editor's leave guard uses useBlocker.
  const router = createMemoryRouter([
    { path: '/workout/:id', element: <WorkoutDetailPage /> },
    { path: '/history', element: <p>History workouts</p> },
    { path: '/dashboard', element: <p>Dashboard home</p> },
  ], { initialEntries })
  return render(<RouterProvider router={router} />)
}

describe('WorkoutDetailPage delete action', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { uid: 'user-1' } as User })
    mocks.getWorkout.mockReset()
    mocks.getWorkout.mockResolvedValue(workout)
    mocks.readWorkoutMutationState.mockReset()
    mocks.readWorkoutMutationState.mockImplementation(async (_id: string, operationId?: string) => {
      const last = mocks.updateWorkout.mock.calls.at(-1)?.[1]
      return { status: 'available', baseline: 'a'.repeat(64), projection: 'ready',
        workout: operationId && last ? { ...workout, ...last } : workout,
        operation: operationId ? { action: 'update', status: 'complete', revision: 2 } : null }
    })
    mocks.deleteWorkout.mockReset()
    mocks.deleteGuards.length = 0
    mocks.retryWorkoutMaterialization.mockReset()
    mocks.retryWorkoutMaterialization.mockResolvedValue(undefined)
    mocks.updateWorkout.mockReset()
    mocks.updateWorkout.mockResolvedValue({ status: 'materialized' })
    mocks.getUserExercises.mockReset()
    mocks.getUserExercises.mockResolvedValue([])
    mocks.toast.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.toastError.mockReset()
    localStorage.clear()
    useProfileStore.getState().setProfile('user-1', {
      displayName: 'Tester', weeklyGoal: 3, primaryGoal: 'strength', units: 'kg', createdAt: 1,
    })
  })

  it.each([
    { label: 'Push day', expectedName: 'Push day' },
    { label: null, expectedName: 'Wyciskanie' },
  ])('identifies the delete target $expectedName and initially focuses cancellation', async ({ label, expectedName }) => {
    mocks.getWorkout.mockResolvedValueOnce({ ...workout, label })
    mocks.readWorkoutMutationState.mockResolvedValueOnce({ status: 'available', baseline: 'a'.repeat(64), workout: { ...workout, label }, operation: null, projection: 'ready' })
    renderPage(['/workout/workout-1'])
    await screen.findByRole('button', { name: 'More workout actions' })
    await clickDeleteWorkout()
    const dialog = screen.getByRole('dialog', { name: 'Delete workout?' })
    const date = new Date(workout.startedAt).toLocaleDateString('en-US', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    })
    expect(dialog).toHaveAccessibleDescription(`“${expectedName}” · ${date}. This cannot be undone.`)
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    await waitFor(() => expect(cancel).toHaveFocus())
    fireEvent.click(cancel)
    expect(screen.queryByRole('dialog', { name: 'Delete workout?' })).not.toBeInTheDocument()
    expect(mocks.deleteWorkout).not.toHaveBeenCalled()
  })

  it('shows a read error instead of absence and retries successfully', async () => {
    const retryRead = deferred<WorkoutSummary>()
    mocks.getWorkout.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(retryRead.promise)
    renderPage(['/workout/workout-1'])
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load workout.')
    expect(screen.queryByText('Workout not found.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('Loading workout...')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await act(async () => { retryRead.resolve(workout) })
    expect(screen.getByRole('heading', { name: 'Push day' })).toBeInTheDocument()
    expect(mocks.getWorkout).toHaveBeenNthCalledWith(2, 'workout-1')
  })

  it('shows a scoped completion state and sends its onward action home', async () => {
    useDashboardStore.getState().setSnapshot('user-1', { workouts: [], streak: 0 })
    renderPage([{
      pathname: '/workout/workout-1',
      state: { workoutResult: { workoutId: 'workout-1', status: 'materialized' } },
    }])

    expect(await screen.findByRole('heading', { name: 'Workout saved' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Push day' })).toBeInTheDocument()
    // Train's last read predates this workout; it shows the workout at once on return.
    expect(useDashboardStore.getState().workouts).toEqual([workout])
    fireEvent.click(screen.getByRole('button', { name: 'Back to Train' }))

    expect(await screen.findByText('Dashboard home')).toBeInTheDocument()
  })

  it('keeps warm Progress when viewing an identical confirmed materialized workout, and invalidates if the server copy differs', async () => {
    const store = useDashboardStore.getState()
    store.setSnapshot('user-1', { workouts: [workout], streak: 1 })
    store.setHistory('user-1', { workouts: [workout], truncated: false })
    store.setProgress('user-1', {
      day: '2026-12-27',
      snapshot: { rangeDays: 90, sessions: [], omittedAt: null, firstWorkoutAt: workout.startedAt, records: [], fetchedAt: workout.finishedAt },
      recent: { workouts: [workout], at: workout.finishedAt, firstWorkoutAt: workout.startedAt },
    })

    mocks.getWorkout.mockResolvedValueOnce({ ...workout, fromCache: false })
    const first = renderPage([{ pathname: '/workout/workout-1', state: { workoutPreview: workout, previewUid: 'user-1' } }])
    await act(async () => { await mocks.getWorkout.mock.results[0]!.value })

    expect(useDashboardStore.getState().progress).not.toBeNull()
    first.unmount()

    const editedOnOtherDevice: WorkoutSummary = {
      ...workout,
      exercises: [{ ...workout.exercises[0]!, sets: [{ weight: 85, reps: 5 }] }],
    }
    mocks.getWorkout.mockResolvedValueOnce({ ...editedOnOtherDevice, fromCache: false })
    renderPage([{ pathname: '/workout/workout-1', state: { workoutPreview: workout, previewUid: 'user-1' } }])
    await act(async () => { await mocks.getWorkout.mock.results[1]!.value })

    expect(useDashboardStore.getState().progress).toBeNull()
    expect(useDashboardStore.getState().history?.workouts[0]?.exercises[0]?.sets[0]?.weight).toBe(85)
  })

  it('drops a workout from warm results only once the server confirms to the current page and account that it is gone', async () => {
    const other: WorkoutSummary = { ...workout, id: 'workout-2' }
    const seed = () => {
      const store = useDashboardStore.getState()
      store.setSnapshot('user-1', { workouts: [workout, other], streak: 1 })
      store.setHistory('user-1', { workouts: [workout, other], truncated: false })
      store.setProgress('user-1', {
        day: '2026-12-27',
        snapshot: { rangeDays: 90, sessions: [], omittedAt: null, firstWorkoutAt: workout.startedAt, records: [], fetchedAt: workout.finishedAt },
        recent: { workouts: [workout, other], at: workout.finishedAt, firstWorkoutAt: workout.startedAt },
      })
    }
    const ids = () => useDashboardStore.getState().history?.workouts.map((item) => item.id)
    const openPreview = () => renderPage([{ pathname: '/workout/workout-1', state: { workoutPreview: workout, previewUid: 'user-1' } }])
    seed()

    mocks.getWorkout.mockRejectedValueOnce(new Error('No connection.'))
    const failed = openPreview()
    await act(async () => { await mocks.getWorkout.mock.results.at(-1)!.value.catch(() => undefined) })
    failed.unmount()

    const lateRead = deferred<null>()
    mocks.getWorkout.mockReturnValueOnce(lateRead.promise)
    openPreview().unmount()
    await act(async () => lateRead.resolve(null))

    const otherAccountRead = deferred<null>()
    mocks.getWorkout.mockReturnValueOnce(otherAccountRead.promise)
    const switched = openPreview()
    await act(async () => {
      useAuthStore.setState({ user: { uid: 'user-2' } as never })
      otherAccountRead.resolve(null)
    })
    switched.unmount()
    useAuthStore.setState({ user: { uid: 'user-1' } as never })

    expect(ids()).toEqual(['workout-1', 'workout-2'])
    expect(useDashboardStore.getState().progress).not.toBeNull()

    mocks.getWorkout.mockResolvedValueOnce(null)
    openPreview()
    expect(await screen.findByText('Workout not found.')).toBeInTheDocument()
    expect(ids()).toEqual(['workout-2'])
    expect(useDashboardStore.getState().workouts.map((item) => item.id)).toEqual(['workout-2'])
    expect(useDashboardStore.getState().progress).toBeNull()
  })

  it('shows truthful syncing feedback from the saved workout projection state', async () => {
    mocks.getWorkout.mockResolvedValueOnce({ ...workout, materialized: false })
    renderPage([{
      pathname: '/workout/workout-1',
      state: { workoutResult: { workoutId: 'workout-1', status: 'projection_pending' } },
    }])

    expect(await screen.findByRole('heading', { name: 'Workout saved' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Stats are waiting to sync.')
    expect(screen.getByText('400 kg')).toBeInTheDocument()
  })

  it.each(['direct', 'preview'])('labels a cached %s read and leaves the confirmed Train snapshot intact', async path => {
    const confirmed = { ...workout, label: 'Newer name' }
    useDashboardStore.getState().setSnapshot('user-1', { workouts: [confirmed], streak: 0 })
    mocks.getWorkout.mockResolvedValueOnce({ ...workout, fromCache: true }).mockResolvedValueOnce(confirmed)
    renderPage([path === 'direct' ? '/workout/workout-1'
      : { pathname: '/workout/workout-1', state: { workoutPreview: confirmed, previewUid: 'user-1' } }])
    await act(async () => { await mocks.getWorkout.mock.results[0].value })

    expect(screen.getByRole('alert')).toHaveTextContent('Showing the last available data.')
    expect(screen.getByRole('heading', { name: path === 'direct' ? workout.label! : confirmed.label })).toBeVisible()
    expect(useDashboardStore.getState().workouts[0]?.label).toBe(confirmed.label)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(await screen.findByRole('heading', { name: confirmed.label })).toBeVisible()
  })

  it.each(['reading the preview', 'editing'])('finishes a projection retry while %s', async mode => {
    const retry = deferred<void>()
    const older = deferred<WorkoutSummary>()
    const pending = { ...workout, materialized: false }
    mocks.retryWorkoutMaterialization.mockReturnValueOnce(retry.promise)
    mocks.getWorkout.mockReturnValueOnce(older.promise).mockResolvedValueOnce(workout)
    renderPage([{ pathname: '/workout/workout-1', state: { workoutPreview: pending, previewUid: 'user-1' } }])

    fireEvent.click(await screen.findByRole('button', { name: 'Retry sync' }))
    expect(screen.getByRole('button', { name: 'Syncing…' })).toBeDisabled()
    if (mode === 'editing') {
      mocks.readWorkoutMutationState.mockResolvedValueOnce({ workout: pending, baseline: 'a'.repeat(64) })
      fireEvent.click(screen.getByRole('button', { name: 'Edit workout' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Save changes' }))
      expect(screen.getByRole('button', { name: 'Syncing…' })).toBeDisabled()
    }
    await act(async () => retry.resolve())

    await waitFor(() => expect(screen.queryByText('Stats are waiting to sync.')).not.toBeInTheDocument())
    await act(async () => older.resolve(pending))
    expect(screen.queryByRole('button', { name: 'Retry sync' })).not.toBeInTheDocument()
    expect(mocks.retryWorkoutMaterialization).toHaveBeenCalledWith('workout-1')
  })

  it.each([
    ['the sync request fails', () => mocks.retryWorkoutMaterialization.mockRejectedValueOnce(new Error('503'))],
    ['the workout cannot be re-read', () => mocks.getWorkout.mockRejectedValueOnce(new Error('offline'))],
    ['stats are still pending', () => mocks.getWorkout.mockResolvedValueOnce({ ...workout, materialized: false })],
  ])('keeps manual sync available when %s', async (_case, arrange) => {
    mocks.getWorkout.mockResolvedValueOnce({ ...workout, materialized: false })
    arrange()
    renderPage(['/workout/workout-1'])

    fireEvent.click(await screen.findByRole('button', { name: 'Retry sync' }))

    expect(await screen.findByText('Sync failed.')).toBeInTheDocument()
    expect(screen.getByText('Stats are waiting to sync.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry sync' })).toBeEnabled()
  })

  it.each(['success', 'failure'] as const)('ignores a projection retry %s after leaving the workout', async (outcome) => {
    const retry = deferred<void>()
    mocks.retryWorkoutMaterialization.mockReturnValueOnce(retry.promise)
    mocks.getWorkout
      .mockResolvedValueOnce({ ...workout, materialized: false })
      .mockResolvedValueOnce({ ...workout, id: 'workout-2', label: 'Other workout', materialized: false })
    const router = createMemoryRouter([{
      element: <><Link to="/workout/workout-2">Next workout</Link><Outlet /></>,
      children: [{ path: '/workout/:id', element: <WorkoutDetailPage /> }],
    }], { initialEntries: ['/workout/workout-1'] })
    render(<RouterProvider router={router} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Retry sync' }))
    fireEvent.click(screen.getByRole('link', { name: 'Next workout' }))
    await screen.findByRole('heading', { name: 'Other workout' })
    await act(async () => {
      if (outcome === 'success') retry.resolve()
      else retry.reject(new Error('late failure'))
    })

    expect(mocks.getWorkout).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Sync failed.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry sync' })).toBeEnabled()
  })

  it('hides manual sync while the workout has an unresolved deletion', async () => {
    writeWorkoutDeleteRecovery('user-1', { workoutId: 'workout-1', status: 'cleanup_pending' })
    mocks.getWorkout.mockResolvedValueOnce({ ...workout, materialized: false })
    renderPage(['/workout/workout-1'])

    expect(await screen.findByRole('alert')).toHaveTextContent('Workout deleted. Could not refresh stats.')
    expect(screen.queryByRole('button', { name: 'Retry sync' })).not.toBeInTheDocument()
  })

  it('keeps confirmed save success distinct from a failed summary read and retries only the read', async () => {
    const retryRead = deferred<WorkoutSummary>()
    mocks.getWorkout.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(retryRead.promise)
    renderPage([{
      pathname: '/workout/workout-1',
      state: { workoutResult: { workoutId: 'workout-1', status: 'materialized' } },
    }])

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Workout saved, but its summary could not load.',
    )
    expect(screen.queryByText('Workout not found.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to Train' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await act(async () => { retryRead.resolve(workout) })

    expect(await screen.findByRole('heading', { name: 'Workout saved' })).toBeInTheDocument()
    expect(mocks.getWorkout).toHaveBeenCalledTimes(2)
  })

  it('ignores completion state scoped to another workout', async () => {
    renderPage([{
      pathname: '/workout/workout-1',
      state: { workoutResult: { workoutId: 'another-workout', status: 'materialized' } },
    }])

    expect(await screen.findByRole('heading', { name: 'Push day' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Workout saved' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'History' })).toBeInTheDocument()
  })

  it('shows confirmed absence separately from a failed read', async () => {
    mocks.getWorkout.mockResolvedValueOnce(null)
    renderPage(['/workout/workout-1'])
    expect(await screen.findByText('Workout not found.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('preserves preview on a read error and replaces it after retry', async () => {
    mocks.getWorkout.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...workout, label: 'Updated workout' })
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('Showing the last available data.')
    expect(screen.getByRole('heading', { name: 'Push day' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Updated workout' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps deletion recovery available when the workout read fails', async () => {
    writeWorkoutDeleteRecovery('user-1', { workoutId: 'workout-1', status: 'unknown' })
    mocks.getWorkout.mockRejectedValueOnce(new Error('offline'))
    mocks.deleteWorkout.mockResolvedValueOnce({ status: 'deleted' })
    renderPage(['/workout/workout-1'])
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm workout deletion')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('History workouts')
    expect(mocks.deleteWorkout).toHaveBeenCalledWith('workout-1')
    expect(mocks.getWorkout).toHaveBeenCalledTimes(1)
  })

  it('ignores the old route response after navigating to another workout', async () => {
    const oldRead = deferred<WorkoutSummary>()
    mocks.getWorkout.mockReturnValueOnce(oldRead.promise)
      .mockResolvedValueOnce({ ...workout, id: 'workout-2', label: 'Other workout' })
    const router = createMemoryRouter([{
      element: <><Link to="/workout/workout-2">Next workout</Link><Outlet /></>,
      children: [{ path: '/workout/:id', element: <WorkoutDetailPage /> }],
    }], { initialEntries: ['/workout/workout-1'] })
    render(<RouterProvider router={router} />)
    fireEvent.click(screen.getByRole('link', { name: 'Next workout' }))
    await screen.findByRole('heading', { name: 'Other workout' })
    await act(async () => { oldRead.resolve(workout) })
    expect(screen.getByRole('heading', { name: 'Other workout' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Push day' })).not.toBeInTheDocument()
  })

  it('drops the old account preview and ignores its late read failure', async () => {
    const oldRead = deferred<WorkoutSummary>()
    const newRead = deferred<WorkoutSummary | null>()
    mocks.getWorkout.mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise)
    renderPage()
    await act(async () => { useAuthStore.setState({ user: { uid: 'user-2' } as User }) })
    expect(screen.queryByRole('heading', { name: 'Push day' })).not.toBeInTheDocument()
    expect(screen.getByText('Loading workout...')).toBeInTheDocument()
    await act(async () => { newRead.resolve(null) })
    await act(async () => { oldRead.reject(new Error('old account request failed')) })
    expect(screen.getByText('Workout not found.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('deletes against the version seen when the dialog opened', async () => {
    const older = deferred<WorkoutSummary>()
    mocks.getWorkout.mockReturnValueOnce(older.promise)
    mocks.deleteWorkout.mockResolvedValueOnce({ status: 'deleted' })
    renderPage()

    await clickDeleteWorkout()
    await act(async () => older.resolve({ ...workout, label: 'Older name' }))
    expect(screen.getByRole('dialog', { name: 'Delete workout?' })).toHaveAccessibleDescription(/Push day/)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await screen.findByText('History workouts')
    expect(mocks.deleteGuards).toEqual([{ baseline: 'a'.repeat(64), operationId: expect.any(String) }])
  })

  it.each(['reload', 'another pending edit'])('ends recovery after %s and offers a new review if the workout changed', async entry => {
    const guard = { baseline: 'a'.repeat(64), operationId: 'delete-operation-1' }
    writeWorkoutDeleteRecovery('user-1', { workoutId: workout.id, status: 'unknown', guard })
    const fresh = { ...workout, label: 'Newer name' }
    const earlier = { ...workout, id: 'other', label: 'Earlier attempt' }
    const pending = deferred<{ workout: WorkoutSummary; baseline: string }>()
    if (entry === 'another pending edit') {
      mocks.getWorkout.mockResolvedValueOnce(earlier)
      mocks.readWorkoutMutationState.mockReturnValueOnce(pending.promise)
    }
    mocks.getWorkout.mockResolvedValueOnce(workout).mockResolvedValueOnce(fresh)
    mocks.deleteWorkout.mockImplementationOnce(async () => {
      clearWorkoutDeleteRecovery('user-1', workout.id)
      throw new ApiRejectedError('Review the workout again.')
    })
    if (entry === 'reload') renderPage()
    else {
      renderPage(['/workout/other'])
      fireEvent.click(await screen.findByRole('button', { name: 'Edit workout' }))
      fireEvent.click(screen.getByRole('button', { name: 'Go to recovery' }))
      await screen.findByRole('heading', { name: 'Push day' })
      await act(async () => pending.resolve({ workout: earlier, baseline: 'c'.repeat(64) }))
    }
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Review the workout again.'))
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: fresh.label })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Edit workout' })).toBeEnabled()
    mocks.readWorkoutMutationState.mockResolvedValueOnce({ workout: fresh, baseline: 'b'.repeat(64) })
    await clickDeleteWorkout()
    expect(screen.getByRole('dialog', { name: 'Delete workout?' })).toHaveAccessibleDescription(/Newer name/)
  })

  it('shows the server reason when a delete is rejected', async () => {
    const reason = 'Workout changed. Review it before deleting.'
    mocks.deleteWorkout.mockRejectedValueOnce(new ApiRejectedError(reason))
    renderPage()

    await clickDeleteWorkout()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(reason))
  })

  it('keeps the workout visible after failure and retries the exact deletion before navigating', async () => {
    const firstDelete = deferred<{ status: 'cleanup_pending' }>()
    const failedCleanupRetry = deferred<{ status: 'deleted' }>()
    const retryDelete = deferred<{ status: 'deleted' }>()
    mocks.deleteWorkout
      .mockReturnValueOnce(firstDelete.promise)
      .mockReturnValueOnce(failedCleanupRetry.promise)
      .mockReturnValueOnce(retryDelete.promise)

    renderPage()

    expect(screen.getByRole('heading', { name: 'Push day' })).toBeInTheDocument()
    await clickDeleteWorkout()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    expect(screen.getByRole('status')).toHaveTextContent('Deleting workout…')
    expect(screen.getByRole('heading', { name: 'Push day' })).toBeInTheDocument()
    expect(mocks.deleteWorkout).toHaveBeenLastCalledWith('workout-1')

    firstDelete.resolve({ status: 'cleanup_pending' })
    await act(async () => {
      await firstDelete.promise
    })

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Workout deleted. Could not refresh stats.')
    expect(document.querySelector('.workout-detail-mobile-actions')).toContainElement(alert)
    expect(screen.getByRole('heading', { name: 'Push day' })).toBeInTheDocument()
    expect(screen.queryByText('History workouts')).not.toBeInTheDocument()
    screen.getAllByRole('button', { name: 'Edit workout' }).forEach((button) => {
      expect(button).toBeDisabled()
    })
    screen.getAllByRole('button', { name: 'More workout actions' }).forEach((button) => {
      expect(button).toBeDisabled()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(screen.getByRole('status')).toHaveTextContent('Deleting workout…')
    expect(mocks.deleteWorkout).toHaveBeenNthCalledWith(2, 'workout-1')

    failedCleanupRetry.reject(new Error('offline'))
    await act(async () => {
      await failedCleanupRetry.promise.catch(() => undefined)
    })

    const retryAlert = screen.getByRole('alert')
    expect(retryAlert).toHaveTextContent('Workout deleted. Could not refresh stats.')
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
    screen.getAllByRole('button', { name: 'Edit workout' }).forEach((button) => {
      expect(button).toBeDisabled()
    })
    screen.getAllByRole('button', { name: 'More workout actions' }).forEach((button) => {
      expect(button).toBeDisabled()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(mocks.deleteWorkout).toHaveBeenNthCalledWith(3, 'workout-1')

    retryDelete.resolve({ status: 'deleted' })
    await act(async () => {
      await retryDelete.promise
    })

    await waitFor(() => expect(screen.getByText('History workouts')).toBeInTheDocument())
  })

  it('restores cleanup retry after reload when the workout document is already gone', async () => {
    const firstDelete = deferred<{ status: 'cleanup_pending' }>()
    const retryDelete = deferred<{ status: 'deleted' }>()
    mocks.deleteWorkout
      .mockReturnValueOnce(firstDelete.promise)
      .mockReturnValueOnce(retryDelete.promise)

    const firstRender = renderPage()

    await clickDeleteWorkout()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    firstDelete.resolve({ status: 'cleanup_pending' })
    await act(async () => {
      await firstDelete.promise
    })

    expect(await screen.findByText('Workout deleted. Could not refresh stats.')).toBeInTheDocument()

    firstRender.unmount()
    mocks.getWorkout.mockResolvedValueOnce(null)
    renderPage(['/workout/workout-1'])

    expect(await screen.findByText('Workout deleted. Could not refresh stats.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(mocks.deleteWorkout).toHaveBeenNthCalledWith(2, 'workout-1')

    retryDelete.resolve({ status: 'deleted' })
    await act(async () => {
      await retryDelete.promise
    })

    await waitFor(() => expect(screen.getByText('History workouts')).toBeInTheDocument())
  })

  it('keeps committed cleanup recovery available after reload when the retry request fails', async () => {
    const firstDelete = deferred<{ status: 'cleanup_pending' }>()
    const failedRetry = deferred<{ status: 'deleted' }>()
    mocks.deleteWorkout
      .mockReturnValueOnce(firstDelete.promise)
      .mockReturnValueOnce(failedRetry.promise)

    const firstRender = renderPage()

    await clickDeleteWorkout()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    firstDelete.resolve({ status: 'cleanup_pending' })
    await act(async () => {
      await firstDelete.promise
    })

    firstRender.unmount()
    mocks.getWorkout.mockResolvedValueOnce(null)
    renderPage(['/workout/workout-1'])

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(mocks.deleteWorkout).toHaveBeenNthCalledWith(2, 'workout-1')

    failedRetry.reject(new Error('offline'))
    await act(async () => {
      await failedRetry.promise.catch(() => undefined)
    })

    expect(screen.getByText('Workout deleted. Could not refresh stats.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('does not restore recovery after a definite delete rejection', async () => {
    mocks.deleteWorkout.mockRejectedValueOnce(new Error('offline'))

    const firstRender = renderPage()

    await clickDeleteWorkout()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await act(async () => {
      await expect(mocks.deleteWorkout.mock.results[0]?.value).rejects.toThrow('offline')
    })

    firstRender.unmount()
    mocks.getWorkout.mockResolvedValueOnce(null)
    renderPage(['/workout/workout-1'])

    expect(await screen.findByText('Workout not found.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('dismisses deletion feedback without navigating or mutating the workout', async () => {
    mocks.deleteWorkout.mockRejectedValueOnce(new Error('offline'))

    renderPage()

    await clickDeleteWorkout()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    await act(async () => {
      await expect(mocks.deleteWorkout.mock.results[0]?.value).rejects.toThrow('offline')
    })
    const alert = await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(alert).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Push day' })).toBeInTheDocument()
    expect(screen.queryByText('History workouts')).not.toBeInTheDocument()
    expect(mocks.deleteWorkout).toHaveBeenCalledTimes(1)
  })

  it('restores an unknown delete after reload without claiming success when its document is gone', async () => {
    mocks.deleteWorkout.mockResolvedValueOnce({ status: 'unknown' }).mockResolvedValueOnce({ status: 'deleted' })
    const firstRender = renderPage()
    await clickDeleteWorkout()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm workout deletion')
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
    firstRender.unmount()
    mocks.getWorkout.mockResolvedValueOnce(null)
    renderPage(['/workout/workout-1'])
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm workout deletion')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('History workouts')
    expect(mocks.deleteWorkout).toHaveBeenNthCalledWith(2, 'workout-1')
  })

  it('does not navigate or notify another account when an old delete completes', async () => {
    const deletion = deferred<{ status: 'deleted' }>()
    mocks.deleteWorkout.mockReturnValueOnce(deletion.promise)
    renderPage()
    await clickDeleteWorkout()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await act(async () => { useAuthStore.setState({ user: { uid: 'user-2' } as User }) })
    await act(async () => { deletion.resolve({ status: 'deleted' }) })
    expect(screen.queryByText('History workouts')).not.toBeInTheDocument()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(screen.queryByText('Deleting workout…')).not.toBeInTheDocument()
  })

  it('blocks another deletion and leads to the workout with unresolved recovery', async () => {
    writeWorkoutDeleteRecovery('user-1', { workoutId: 'other-workout', status: 'unknown' })
    renderPage()
    await waitFor(() => expect(mocks.getWorkout).toHaveBeenCalled())
    screen.getAllByRole('button', { name: 'More workout actions' }).forEach((button) => expect(button).toBeDisabled())
    expect(mocks.deleteWorkout).not.toHaveBeenCalled()
    // Without this class the panel, and so the notice, is hidden from 1024 px.
    expect(document.querySelector('.workout-detail-mobile-action-panel')).toHaveClass('has-feedback')

    mocks.getWorkout.mockResolvedValueOnce(null)
    mocks.deleteWorkout.mockResolvedValueOnce({ status: 'deleted' })
    fireEvent.click(screen.getByRole('button', { name: 'Go to recovery' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm workout deletion')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('History workouts')
    expect(mocks.deleteWorkout).toHaveBeenCalledWith('other-workout')
  })

  it('does not save a set after its repetitions are cleared', async () => {
    renderPage()

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]) })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Reps, Wyciskanie, set 1' }), {
      target: { value: '' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(mocks.updateWorkout).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledWith(
      'Each set must contain at least one rep.',
    )
  })

  it('asks before saving a weight over twice its own value before the edit, and Save anyway saves the edits made since', async () => {
    renderPage()
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]) })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Weight, Wyciskanie, set 1, kg' }), { target: { value: '200' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(mocks.toast).toHaveBeenCalledWith('200 kg? Before 80 kg', expect.anything())
    expect(mocks.updateWorkout).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Session type'), { target: { value: 'Pull' } })
    await act(async () => { mocks.toast.mock.calls[0]![1].action.onClick() })
    await waitFor(() => expect(mocks.updateWorkout).toHaveBeenCalledTimes(1))
    expect(mocks.updateWorkout.mock.calls[0]![1]).toMatchObject({ label: 'Pull', exercises: [{ sets: [{ weight: 200, reps: 5 }] }] })
  })

  it('compares each set with its own weight after an earlier set is removed', async () => {
    const twoSets = { ...workout, exercises: [{ ...workout.exercises[0]!, sets: [{ weight: 40, reps: 5 }, { weight: 100, reps: 5 }] }] }
    mocks.getWorkout.mockResolvedValue(twoSets)
    mocks.readWorkoutMutationState.mockResolvedValue({ status: 'available', baseline: 'a'.repeat(64), workout: twoSets, operation: null, projection: 'ready' })
    renderPage([{ pathname: '/workout/workout-1', state: { workoutPreview: twoSets, previewUid: 'user-1' } }])
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]!) })
    fireEvent.click(screen.getByRole('button', { name: 'Remove set 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(mocks.updateWorkout).toHaveBeenCalledTimes(1))
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('asks before leaving an edit with unsaved changes', async () => {
    renderPage()

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]) })
    fireEvent.change(screen.getByLabelText('Session type'), { target: { value: 'Pull' } })
    fireEvent.keyDown(document, { key: 'Escape' })
    const discard = await screen.findByRole('dialog', { name: 'Leave this edit?' })
    fireEvent.click(within(discard).getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByLabelText('Session type')).toHaveValue('Pull')

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'History' })[0]) })

    const dialog = await screen.findByRole('dialog', { name: 'Leave this edit?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByLabelText('Session type')).toHaveValue('Pull')

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'History' })[0]) })
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Leave this edit?' })).getByRole('button', { name: 'Discard changes' }))
    expect(await screen.findByText('History workouts')).toBeInTheDocument()
  })

  it('accepts a committed update whose projection is pending', async () => {
    mocks.updateWorkout.mockResolvedValue({ status: 'projection_pending' })
    renderPage()

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]) })
    fireEvent.change(screen.getByLabelText('Session type'), {
      target: { value: 'Pull' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByRole('heading', { name: 'Pull' })).toBeInTheDocument()
    expect(screen.queryByText(/Save error/)).not.toBeInTheDocument()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Workout saved. Stats will be synced.')
  })

  it('keeps a custom workout label selected when editing starts', async () => {
    renderPage()

    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]) })

    expect(screen.getByRole('combobox', { name: 'Session type' })).toHaveValue('Push day')
  })

  it.each([
    { origin: '/dashboard', expected: 'Dashboard home' },
    { origin: '/history', expected: 'History workouts' },
  ])('returns to the $origin route through the Back action', async ({ origin, expected }) => {
    window.history.pushState({}, '', '/workout-detail-origin')
    renderPage([origin, { pathname: '/workout/workout-1', state: { workoutPreview: workout, previewUid: 'user-1' } }])

    fireEvent.click(screen.getByRole('button', { name: 'History' }))

    expect(await screen.findByText(expected)).toBeInTheDocument()
  })

  it('does not open a preview left in history by another account', async () => {
    mocks.getWorkout.mockReturnValue(new Promise(() => undefined))

    const foreign = renderPage([{ pathname: '/workout/workout-1', state: { workoutPreview: workout, previewUid: 'user-2' } }])
    expect(screen.queryByText(workout.exercises[0]!.name)).not.toBeInTheDocument()
    foreign.unmount()

    renderPage([{ pathname: '/workout/workout-1', state: { workoutPreview: workout, previewUid: 'user-1' } }])
    expect(screen.getByText(workout.exercises[0]!.name)).toBeInTheDocument()
  })

  it('uses history as the Back fallback on a direct workout URL', async () => {
    renderPage(['/workout/workout-1'])

    fireEvent.click(await screen.findByRole('button', { name: 'History' }))

    expect(await screen.findByText('History workouts')).toBeInTheDocument()
  })

  it('shows no volume for assistance, read or edited', async () => {
    const assisted: WorkoutSummary = { ...workout, exercises: [...workout.exercises, {
      exerciseId: 'assisted-pull-up', exerciseSource: 'global', name: 'Assisted Pull-up', sets: [{ weight: 30, reps: 8 }],
    }] }
    mocks.getWorkout.mockResolvedValue(assisted)
    mocks.readWorkoutMutationState.mockResolvedValue({ status: 'available', baseline: 'a'.repeat(64), workout: assisted, operation: null, projection: 'ready' })
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: /Assisted Pull-up/ }))
    expect(screen.getByRole('cell', { name: '30' }).closest('tr')).toHaveTextContent(/^1308—$/)
    expect(screen.getAllByText('400 kg').length).toBeGreaterThan(0)
    expect(screen.queryByText('240')).not.toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]) })
    expect(screen.getByRole('spinbutton', { name: /^Weight, Assisted Pull-up, set 1/ })).toBeInTheDocument()
    expect(screen.queryByText('240')).not.toBeInTheDocument()
  })

  it.each(['stale', 'missing', 'failed'])('keeps the editor confirmation over a %s preview read without rewriting displayed lbs', async (outcome) => {
    const previewRead = deferred<WorkoutSummary | null>()
    mocks.getWorkout.mockReturnValueOnce(previewRead.promise)
    useDashboardStore.getState().setSnapshot('user-1', { workouts: [workout], streak: 0 })
    useProfileStore.getState().setProfile('user-1', {
      displayName: 'Tester', weeklyGoal: 3, primaryGoal: 'strength', units: 'lbs', createdAt: 1,
    })
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: /Wyciskanie/ }))
    expect(screen.getByRole('cell', { name: '176.4' })).toBeInTheDocument()
    const { sets, ...details } = workout.exercises[0]!
    mocks.readWorkoutMutationState.mockResolvedValueOnce({
      status: 'available', baseline: 'b'.repeat(64), projection: 'ready', operation: null,
      workout: { ...workout, label: 'Renamed', exercises: [{ sets, ...details }] },
    })
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]) })
    expect(screen.getByRole('spinbutton', { name: 'Weight, Wyciskanie, set 1, lbs' })).toHaveValue('176.4')
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await screen.findAllByRole('button', { name: 'Edit workout' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await act(async () => {
      if (outcome === 'failed') previewRead.reject(new Error('offline'))
      else previewRead.resolve(outcome === 'stale' ? workout : null)
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(useDashboardStore.getState().workouts[0]?.label).toBe('Renamed')
    expect(mocks.updateWorkout).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Renamed' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '176.4' })).toBeInTheDocument()
  })

  it('converts only the changed lbs input and freezes an ambiguous save for retry', async () => {
    useProfileStore.getState().setProfile('user-1', {
      displayName: 'Tester', weeklyGoal: 3, primaryGoal: 'strength', units: 'lbs', createdAt: 1,
    })
    mocks.updateWorkout.mockRejectedValueOnce(new Error('offline'))
    renderPage()
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]) })
    const weightInput = screen.getByRole('spinbutton', { name: 'Weight, Wyciskanie, set 1, lbs' })

    fireEvent.change(weightInput, { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Save error: offline'))
    expect(mocks.updateWorkout.mock.calls[0]?.[1].exercises[0].sets[0].weight).toBeCloseTo(45.3592, 4)
    expect(weightInput).toHaveValue('100')
    expect(screen.getAllByRole('button', { name: 'Cancel' })[0]).toBeDisabled()
    mocks.readWorkoutMutationState.mockResolvedValueOnce({ status: 'available', baseline: 'a'.repeat(64), workout, operation: null, projection: 'ready' })
    fireEvent.click(screen.getAllByRole('button', { name: 'Check and retry' })[0])
    await waitFor(() => expect(mocks.updateWorkout).toHaveBeenCalledTimes(2))
    expect(mocks.updateWorkout.mock.calls[1]).toEqual(mocks.updateWorkout.mock.calls[0])
  })
  it('reconciles a lost save acknowledgement before retrying and does not resend completed content', async () => {
    mocks.updateWorkout.mockRejectedValueOnce(new Error('lost response'))
    renderPage()
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Edit workout' })[0]) })
    fireEvent.change(screen.getByLabelText('Session type'), { target: { value: 'Pull' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Save error: lost response'))
    fireEvent.click(screen.getAllByRole('button', { name: 'Check and retry' })[0])
    await screen.findAllByRole('button', { name: 'Edit workout' })
    expect(mocks.updateWorkout).toHaveBeenCalledTimes(1)
    expect(mocks.readWorkoutMutationState).toHaveBeenCalledWith('workout-1', mocks.updateWorkout.mock.calls[0]?.[2].operationId)
  })

})
