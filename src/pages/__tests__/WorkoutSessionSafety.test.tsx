import { Profiler } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { User } from 'firebase/auth'
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes, useNavigate } from 'react-router-dom'
import { Toaster } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MobileInteractionProvider from '../../components/MobileInteractionProvider'
import { usePassiveActiveSessionSync } from '../../hooks/usePassiveActiveSessionSync'
import { saveActiveSession, subscribeToActiveSession } from '../../lib/activeSessionService'
import { getReadiness } from '../../lib/readinessService'
import { MAX_ACTIVE_SESSION_AGE_MS } from '../../lib/sessionDuration'
import * as templates from '../../lib/templateService'
import { readWorkoutClosureIntent, writeWorkoutClosureIntent, type WorkoutClosureIntent } from '../../lib/workoutClosureIntent'
import { discardWorkoutSession, finalizeWorkout, WorkoutClosureError } from '../../lib/workoutClosureService'
import { ROUGH_DAY, todayKey } from '../../shared/readiness'
import { useAuthStore } from '../../store/authStore'
import { useWorkoutStore, type ActiveWorkout } from '../../store/workoutStore'
import WorkoutPage from '../WorkoutPage'

vi.mock('../../lib/firebase', () => ({ auth: {}, db: {} }))
vi.mock('../../lib/activeSessionService', () => ({
  subscribeToActiveSession: vi.fn(() => () => {}),
  saveActiveSession: vi.fn(),
}))
vi.mock('../../lib/workoutClosureService', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/workoutClosureService')>(),
  discardWorkoutSession: vi.fn(),
  finalizeWorkout: vi.fn(),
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

async function receive(workout: ActiveWorkout | null, fromCache = false) {
  const [, onChange] = vi.mocked(subscribeToActiveSession).mock.lastCall!
  await act(async () => onChange({ session: workout, sessionRevision: workout && crypto.randomUUID(), fromCache, hasPendingWrites: false }))
}

beforeEach(async () => {
  vi.useFakeTimers()
  localStorage.clear()
  vi.mocked(saveActiveSession).mockReset().mockImplementation(async (_uid, workout) => ({ session: workout, sessionRevision: 'saved' }) as never)
  vi.mocked(finalizeWorkout).mockReset().mockImplementation(async (workoutId) => ({ workoutId, status: 'materialized' }))
  vi.mocked(discardWorkoutSession).mockReset().mockResolvedValue({ status: 'discarded' })
  vi.mocked(getReadiness).mockReset().mockResolvedValue(null)
  useWorkoutStore.getState().clearWorkout()
  useAuthStore.getState().setUser({ uid: 'user-1' } as User)
  await openWorkout()
})

async function openWorkout() {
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
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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

it.each([
  ['Finish', 'Save 1 set and finish'],
  ['Remove set 1', 'Remove set'],
  ['More for Bench Press', 'Remove exercise'],
])('dismisses the pending %s question on return to an old workout', async (trigger, confirm) => {
  const logged = { ...bench, sets: [{ ...bench.sets[0], done: true }, bench.sets[1]] }
  await receive({ ...session, exercises: [logged] })
  fireEvent.click(screen.getAllByRole('button', { name: trigger })[0])
  expect(screen.getByRole('button', { name: confirm })).toBeEnabled()

  vi.setSystemTime(session.startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1)
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  expect(screen.queryByRole('button', { name: confirm })).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue' })) })

  expect(screen.queryByRole('button', { name: confirm })).toBeNull()
  expect(useWorkoutStore.getState().active?.exercises).toMatchObject([logged])
  expect(finalizeWorkout).not.toHaveBeenCalled()
})

it.each(['minimizing', 'reviewing an old session', 'returning from the background'])('cannot log through a stale question after %s', async (action) => {
  await receive(session)
  askToLog()
  const log = screen.getByRole('button', { name: 'Log anyway' })
  if (action === 'minimizing') {
    fireEvent.click(screen.getByRole('button', { name: 'Back to Train' }))
    expect(screen.getByRole('heading', { name: 'Train' })).toBeVisible()
  } else {
    vi.setSystemTime(session.startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1)
    if (action === 'reviewing an old session') await receive({ ...session, startedAt: session.startedAt - 1000 })
    else await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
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

const drawnTicks = () => document.querySelectorAll('.workout-set-toggle svg:not(.lucide)').length
const threeSets = { ...bench, clientId: 'bench', sets: ['a', 'b', 'c'].map(clientId => ({ clientId, weight: '40', reps: '8', done: false })) }

it('draws the tick when a set is logged, not again after a look at that set', async () => {
  await receive({ ...session, exercises: [threeSets] })
  askToLog()
  expect(drawnTicks()).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: /^Edit set 1:/ }))
  expect(drawnTicks()).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: 'Back to set 2' }))

  expect(screen.getByRole('button', { name: 'Unmark set 1 for Bench Press' }).querySelector('svg')).toBeVisible()
  expect(drawnTicks()).toBe(0)
})

it('does not draw another set’s tick when a set above it is removed', async () => {
  await receive({ ...session, exercises: [threeSets] })
  askToLog('Mark set 3 for Bench Press')
  askToLog('Mark set 2 for Bench Press')
  const third = screen.getByRole('button', { name: 'Unmark set 3 for Bench Press' }).querySelector('svg')
  fireEvent.click(screen.getByRole('button', { name: 'Remove set 1' }))
  fireEvent.click(screen.getByRole('button', { name: 'Remove set' }))

  expect(screen.getByRole('button', { name: 'Unmark set 2 for Bench Press' }).querySelector('svg')).toBe(third)
})

it('confirms a logged set with a drawn tick and a buzz only when this device kept it', async () => {
  const vibrate = vi.fn()
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { vibrate }))
  const setItem = Storage.prototype.setItem
  let full = false
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (full && key.startsWith('ironlog-active-session-backup:')) throw new DOMException('refused', 'QuotaExceededError')
    setItem.call(this, key, value)
  })
  const buzzes = () => vibrate.mock.calls.filter(([pattern]) => pattern === 12).length
  const undo = () => fireEvent.click(screen.getByRole('button', { name: 'Unmark set 1 for Bench Press' }))
  const warning = () => screen.queryByText('Your latest changes aren’t saved yet.')
  const done = () => useWorkoutStore.getState().active?.exercises[0]!.sets.map(set => set.done)
  await receive({ ...session, exercises: [threeSets] })

  askToLog()
  expect([drawnTicks(), buzzes(), warning()]).toEqual([1, 1, null])

  undo()
  full = true
  askToLog()
  expect([drawnTicks(), buzzes()]).toEqual([0, 1])
  expect(warning()).toBeVisible()
  expect(done()).toEqual([true, false, false])
  expect(screen.getByRole('button', { name: 'Unmark set 1 for Bench Press' }).querySelector('svg')).toBeVisible()
  expect(useWorkoutStore.getState().restTimer).not.toBeNull()

  full = false
  askToLog('Log set 2 for Bench Press')
  expect([drawnTicks(), buzzes(), warning()]).toEqual([1, 2, null])
  await act(async () => { await vi.advanceTimersByTimeAsync(400) })
  expect(vi.mocked(saveActiveSession).mock.lastCall![1].exercises[0]!.sets.map(set => set.done)).toEqual([true, true, false])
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

it.each(['ordinary', 'restart', 'legacy restart'])('retries the original discard choice after a reload at twelve hours (%s)', async choice => {
  const startedAt = session.startedAt
  const createdAt = startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1
  const press = async (name: string) => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
  }
  if (choice === 'ordinary') await receive(session)
  vi.setSystemTime(createdAt)
  if (choice === 'legacy restart') {
    writeWorkoutClosureIntent('user-1', { action: 'discard', createdAt, session })
  } else {
    vi.mocked(discardWorkoutSession).mockRejectedValueOnce(new WorkoutClosureError('ambiguous', 'Interrupted'))
    if (choice === 'ordinary') {
      await press('Finish')
      await press('Discard session')
    } else {
      await receive(session)
      await press('Discard and start again')
    }
    expect(readWorkoutClosureIntent('user-1')?.action).toBe('discard')
  }
  cleanup()
  useWorkoutStore.getState().clearWorkout()
  await openWorkout()
  await receive(session)
  await press('Try again')

  expect(readWorkoutClosureIntent('user-1')).toBeNull()
  if (choice === 'ordinary') {
    expect(useWorkoutStore.getState().active).toBeNull()
    expect(screen.getByRole('heading', { name: 'Train' })).toBeVisible()
    expect(saveActiveSession).not.toHaveBeenCalled()
  } else {
    expect(useWorkoutStore.getState().active?.sessionId).not.toBe(session.sessionId)
    expect(useWorkoutStore.getState().active?.exercises).toEqual([])
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
  }
})

it('opens the recovered summary without a new workout frame after starting from Today', async () => {
  cleanup()
  function Today() {
    const navigate = useNavigate()
    const active = useWorkoutStore(state => state.active)
    usePassiveActiveSessionSync('user-1')
    return <button onClick={() => navigate('/workout/new', active ? undefined : { state: { startNew: 'user-1' } })}>{active ? 'Resume' : 'Start workout'}</button>
  }
  const router = createMemoryRouter([
    { path: '/dashboard', element: <Today /> },
    { path: '/workout/new', element: <WorkoutPage /> },
    { path: '/workout/:id', element: <h1>Saved workout</h1> },
  ], { initialEntries: ['/dashboard', '/workout/new'] })
  const frames: string[] = []
  await act(async () => {
    render(
      <MobileInteractionProvider>
        <Profiler id="app" onRender={() => { frames.push(document.querySelector('h1')?.textContent ?? '') }}>
          <RouterProvider router={router} />
        </Profiler>
      </MobileInteractionProvider>,
    )
  })
  await receive({ ...session, exercises: [{ ...bench, sets: [{ ...bench.sets[0], done: true }] }] })
  vi.mocked(finalizeWorkout).mockRejectedValueOnce(new WorkoutClosureError('ambiguous', 'No answer'))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Finish' })) })
  await receive(null)
  expect(screen.getByText('Could not confirm session closure.')).toBeVisible()

  await act(() => router.navigate(-1))
  await receive(null)
  let answer!: (result: Awaited<ReturnType<typeof finalizeWorkout>>) => void
  vi.mocked(finalizeWorkout).mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start workout' })) })
  await receive(null)
  expect(vi.mocked(finalizeWorkout).mock.calls).toEqual([['original', 'saved'], ['original', 'saved']])
  expect(router.state.location.state).toBeNull()

  frames.length = 0
  await act(async () => answer({ workoutId: 'original', status: 'materialized' }))
  expect(screen.getByRole('heading', { name: 'Saved workout' })).toBeVisible()
  expect(frames).not.toContain('New workout')
  expect(saveActiveSession).toHaveBeenCalledOnce()
  expect(useWorkoutStore.getState().active).toBeNull()
})

const oneSet = { ...bench, sets: bench.sets.slice(0, 1) }
const superset = [{ ...oneSet, group: 'g1' }, { ...oneSet, group: 'g1', exerciseId: 'deadlift', name: 'Deadlift' }]

it.each([
  // Third: set 1 no longer fits beside the new one, and the longer list must not pull the page back to it.
  // Fourth: set 1 is out of sight, so the panel names it and grows; the button stays above it in the same tap.
  ['Add set', [oneSet], [0, 17, 61, 155, 199], 'Bench Press · set 1'],
  ['Add round', superset, [61, 199, 287], 'A · Bench Press · round 1'],
])('scrolls after %s on a phone only as far as the button is under the panel', async (name, exercises, positions, status) => {
  cleanup()
  const ROW = 44
  const HEADER = 100
  const PANEL_TOP = 300
  const STATUS = 50
  let keyboard = 0
  let scroll = 0
  let resized = () => {}
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resized = callback }
    observe() {}
    disconnect() {}
  })
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll)
  vi.spyOn(window, 'scrollTo').mockImplementation(((options: ScrollToOptions) => { scroll = options.top! }) as typeof window.scrollTo)
  vi.spyOn(window, 'scrollBy').mockImplementation(((options: ScrollToOptions) => { scroll = Math.trunc(scroll + options.top!) }) as typeof window.scrollBy)
  const centred = vi.fn()
  const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: centred })
  // The list starts 40.625px below the header; each row and the button are one row tall. WebKit scrolls by whole pixels only.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const rows = [...document.querySelectorAll('.workout-set-row')]
    const list = HEADER + 40.625 - scroll
    const box = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect
    if (this.matches('.workout-session-top')) return box(0, HEADER)
    if (this.matches('.workout-set-panel')) return box(PANEL_TOP - keyboard - (/(set|round) 1$/.test(this.querySelector('.workout-set-panel-status')?.textContent ?? '') ? STATUS : 0), 300)
    if (this.matches('.workout-set-row')) return box(list + rows.indexOf(this) * ROW, ROW)
    if (this.matches('.workout-add-set')) return box(list + rows.length * ROW, ROW)
    if (this.matches('.workout-block, .workout-exercise-stack')) return box(list, (rows.length + 1) * ROW)
    return box(0, 0)
  })
  try {
    await openWorkout()
    await receive({ ...session, exercises })
    act(() => { vi.advanceTimersToNextFrame() })
    const add = () => {
      fireEvent.click(screen.getByRole('button', { name }))
      const atOnce = scroll
      act(() => { resized(); vi.advanceTimersByTime(500) })
      return [atOnce, scroll]
    }

    for (const position of positions) expect(add()).toEqual([position, position])
    expect(document.querySelector('.workout-set-panel-status')).toHaveTextContent(status)
    expect(useWorkoutStore.getState().active?.exercises.map(({ sets }) => sets.length)).toEqual(exercises.map(() => 1 + positions.length))
    keyboard = 80
    act(() => { resized(); vi.advanceTimersByTime(500) })
    expect(scroll).toBe(positions.at(-1))
    expect(centred).not.toHaveBeenCalled()
  } finally {
    cleanup()
    vi.unstubAllGlobals()
    if (scrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', scrollIntoView)
    else delete (Element.prototype as Partial<Element>).scrollIntoView
  }
})

it.each([
  ['Add set', [oneSet], [0, 0, 40]],
  ['Add round', superset, [40, 128]],
])('scrolls after %s on a desktop only when the button leaves the window', async (name, exercises, positions) => {
  cleanup()
  const ROW = 44
  const VIEW = 300
  let scroll = 0
  const desktop = { matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList
  const phone = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => query === '(min-width: 1024px)' ? desktop : phone(query))
  const button = () => ({ top: 120 + document.querySelectorAll('.workout-set-row').length * ROW - scroll, height: ROW })
  const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true, writable: true,
    value(this: Element, options: ScrollIntoViewOptions) {
      if (!this.matches('.workout-add-set')) return
      const { top, height } = button()
      scroll += options.block === 'center' ? top + height / 2 - VIEW / 2 : Math.max(0, top + height - VIEW)
    },
  })
  try {
    await openWorkout()
    await receive({ ...session, exercises })
    const add = () => {
      fireEvent.click(screen.getByRole('button', { name }))
      const atOnce = scroll
      act(() => { vi.advanceTimersByTime(500) })
      return [atOnce, scroll]
    }

    expect(document.querySelector('.workout-set-row + div .workout-set-panel')).not.toBeNull()
    for (const position of positions) expect(add()).toEqual([position, position])
    expect(useWorkoutStore.getState().active?.exercises.map(({ sets }) => sets.length)).toEqual(exercises.map(() => 1 + positions.length))
  } finally {
    cleanup()
    if (scrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', scrollIntoView)
    else delete (Element.prototype as Partial<Element>).scrollIntoView
  }
})

describe('when the browser refuses the closure request storage', () => {
  const logged = { ...session, exercises: [{ ...bench, sets: [{ weight: '100', reps: '8', done: true }] }] }
  const pendingFinish: WorkoutClosureIntent = { action: 'finish', session: logged, createdAt: 1, sessionRevision: 'sent-revision' }

  function refuse(method: 'getItem' | 'setItem' | 'removeItem', when: (value?: string) => boolean = () => true) {
    const original = Storage.prototype[method] as (...args: string[]) => string | null
    return vi.spyOn(Storage.prototype, method).mockImplementation(function (this: Storage, ...args: string[]) {
      if (args[0].startsWith('ironlog:workout-closure:') && when(args[1])) throw new DOMException('refused', 'QuotaExceededError')
      return original.apply(this, args) as never
    })
  }

  async function press(name: string) {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
    await act(async () => { vi.advanceTimersByTime(0) })
  }

  const edit = (reps: string) => act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', reps))
  const savedReps = () => vi.mocked(saveActiveSession).mock.calls.map(([, workout]) => workout.exercises[0].sets[0].reps)

  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined) })

  it.each([
    ['finish', logged, ['Finish']],
    ['discard', session, ['Finish', 'Discard session']],
  ])('sends no %s, says why and still saves the last edit', async (_action, workout, buttons) => {
    writeWorkoutClosureIntent('user-2', pendingFinish)
    await receive(workout)
    edit('9')
    const storage = refuse('setItem')
    for (const name of buttons) await press(name)

    expect(finalizeWorkout).not.toHaveBeenCalled()
    expect(discardWorkoutSession).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(400) })
    expect(savedReps()).toEqual(['9'])
    expect(screen.getByText(/nothing was sent/)).toBeInTheDocument()
    expect(screen.queryByText('Could not confirm session closure.')).not.toBeInTheDocument()
    edit('10')
    await act(async () => { vi.advanceTimersByTime(400) })
    expect(savedReps()).toEqual(['9', '10'])
    expect(readWorkoutClosureIntent('user-2')).toEqual(pendingFinish)

    storage.mockRestore()
    for (const name of buttons) await press(name)
    expect(vi.mocked(finalizeWorkout).mock.calls.length + vi.mocked(discardWorkoutSession).mock.calls.length).toBe(1)
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
  })

  it('returns to editing when the saved revision cannot be stored before the first finish', async () => {
    await receive(logged)
    const storage = refuse('setItem', (value) => value!.includes('sessionRevision'))
    await press('Finish')

    expect(finalizeWorkout).not.toHaveBeenCalled()
    expect(screen.getByText(/nothing was sent/)).toBeInTheDocument()
    expect(screen.queryByText('Could not finish the workout.')).not.toBeInTheDocument()
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    edit('9')
    await act(async () => { vi.advanceTimersByTime(400) })
    expect(savedReps()).toEqual(['8', '9'])

    storage.mockRestore()
    vi.mocked(finalizeWorkout).mockImplementation(async (workoutId, sessionRevision) => {
      expect(readWorkoutClosureIntent('user-1')).toMatchObject({ action: 'finish', sessionRevision })
      return { workoutId, status: 'materialized' }
    })
    await press('Finish')
    expect(screen.getByRole('heading', { name: 'Saved workout' })).toBeVisible()
  })

  it('repeats an unresolved finish with its stored revision, and never without a stored copy', async () => {
    cleanup()
    writeWorkoutClosureIntent('user-1', pendingFinish)
    vi.mocked(finalizeWorkout).mockRejectedValue(new WorkoutClosureError('ambiguous', 'No answer'))
    refuse('setItem')
    await openWorkout()
    await receive(logged)
    expect(vi.mocked(finalizeWorkout).mock.calls).toEqual([['original', 'sent-revision']])

    expect(readWorkoutClosureIntent('user-1')).toEqual(pendingFinish)
    localStorage.removeItem('ironlog:workout-closure:user-1')
    await press('Try again')
    expect(finalizeWorkout).toHaveBeenCalledOnce()
    expect(screen.getByText(/earlier request may still go through/)).toBeInTheDocument()
    expect(screen.getByText('Could not confirm session closure.')).toBeVisible()
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it.each(['saved', 'refused', 'replaced'])('waits for this tab’s last save before sending a discard (%s)', async (result) => {
    await receive(session)
    let acknowledge!: (saved: { sessionRevision: string }) => void
    vi.mocked(saveActiveSession).mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve }))
    edit('9')
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(savedReps()).toEqual(['9'])
    await press('Finish')
    await press('Discard session')
    const sentEarly = vi.mocked(discardWorkoutSession).mock.calls.length

    if (result === 'refused') refuse('setItem')
    if (result === 'replaced') await receive({ ...session, sessionId: 'new-session' })
    let stored: WorkoutClosureIntent | null = null
    vi.mocked(discardWorkoutSession).mockImplementationOnce(async () => {
      stored = readWorkoutClosureIntent('user-1')
      return { status: 'discarded' }
    })
    await act(async () => acknowledge({ sessionRevision: 'mine' }))
    expect(sentEarly).toBe(0)

    if (result === 'saved') {
      expect(stored).toMatchObject({ action: 'discard', discardRevision: 'mine' })
      expect(discardWorkoutSession).toHaveBeenCalledExactlyOnceWith(session.sessionId, 'mine')
      expect(screen.getByRole('heading', { name: 'Train' })).toBeVisible()
    } else {
      expect(discardWorkoutSession).not.toHaveBeenCalled()
      expect(useWorkoutStore.getState().active?.sessionId).toBe(result === 'refused' ? session.sessionId : 'new-session')
    }
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
  })

  it('keeps the choice about an old session when its discard cannot be stored', async () => {
    await receive({ ...logged, startedAt: Date.now() - MAX_ACTIVE_SESSION_AGE_MS - 1 })
    refuse('setItem')
    await press('Discard and start again')

    expect(discardWorkoutSession).not.toHaveBeenCalled()
    expect(screen.getByText(/nothing was sent/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
  })

  it('keeps damaged closure data and blocks editing until a readable request is available', async () => {
    cleanup()
    const key = 'ironlog:workout-closure:user-1'
    localStorage.setItem(key, '{"uid":"user-1","intent":')
    useWorkoutStore.getState().hydrateFromDoc(logged)
    await openWorkout()

    expect(screen.getByRole('alert')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Finish' })).not.toBeInTheDocument()
    await press('Try again')
    expect(localStorage.getItem(key)).toBe('{"uid":"user-1","intent":')
    expect(finalizeWorkout).not.toHaveBeenCalled()
    expect(discardWorkoutSession).not.toHaveBeenCalled()
    expect(saveActiveSession).not.toHaveBeenCalled()

    localStorage.setItem(key, JSON.stringify({ uid: 'user-1', intent: pendingFinish }))
    await press('Try again')
    await receive(logged)
    expect(vi.mocked(finalizeWorkout).mock.calls).toEqual([['original', 'sent-revision']])
  })

  it('does not take an unreadable request for a missing one', async () => {
    cleanup()
    writeWorkoutClosureIntent('user-1', pendingFinish)
    useWorkoutStore.getState().hydrateFromDoc(logged)
    const storage = refuse('getItem')
    await openWorkout()
    expect(screen.getByRole('alert')).toHaveTextContent('Could not read')
    expect(screen.queryByRole('button', { name: 'Finish' })).not.toBeInTheDocument()
    await press('Try again')
    expect(screen.getByRole('alert')).toHaveTextContent('Could not read')
    expect(finalizeWorkout).not.toHaveBeenCalled()

    storage.mockRestore()
    await press('Try again')
    await receive(logged)
    expect(vi.mocked(finalizeWorkout).mock.calls).toEqual([['original', 'sent-revision']])
    expect(screen.getByRole('heading', { name: 'Saved workout' })).toBeVisible()
  })

  it('sends the last edit on leaving when the request can no longer be read', async () => {
    await receive(logged)
    edit('9')
    refuse('getItem')
    await press('Back to Train')
    expect(savedReps()).toEqual(['9'])
  })

  it.each(['before', 'preparing', 'sent'])('preserves a different tab’s request when it arrives %s', async (phase) => {
    await receive(logged)
    const later = { ...pendingFinish, session: { ...logged, sessionId: 'other' } }
    const saveLater = () => localStorage.setItem('ironlog:workout-closure:user-1', JSON.stringify({ uid: 'user-1', intent: later }))
    if (phase === 'before') saveLater()
    if (phase === 'preparing') {
      vi.mocked(saveActiveSession).mockImplementationOnce(async (_uid, workout) => {
        saveLater()
        return { session: workout, sessionRevision: 'mine' } as never
      })
    }
    if (phase === 'sent') {
      vi.mocked(finalizeWorkout).mockImplementationOnce(async (workoutId) => {
        saveLater()
        return { workoutId, status: 'materialized' }
      })
    }
    await press('Finish')
    expect(readWorkoutClosureIntent('user-1')).toEqual(later)
    expect(finalizeWorkout).toHaveBeenCalledTimes(phase === 'sent' ? 1 : 0)
    if (phase === 'before') expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it('does not take a newly signed in user to the previous account’s result', async () => {
    await receive(logged)
    vi.mocked(finalizeWorkout).mockImplementationOnce(async (workoutId) => {
      useAuthStore.getState().setUser({ uid: 'user-2' } as User)
      useWorkoutStore.getState().hydrateFromDoc({ ...logged, sessionId: 'second-user' })
      return { workoutId, status: 'materialized' }
    })

    await press('Finish')
    expect(finalizeWorkout).toHaveBeenCalledOnce()
    expect(screen.queryByRole('heading', { name: 'Saved workout' })).not.toBeInTheDocument()
    expect(useWorkoutStore.getState().active?.sessionId).toBe('second-user')
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
  })

  it('opens the confirmed workout when the finished request cannot be removed', async () => {
    await receive(logged)
    refuse('removeItem')
    await press('Finish')
    expect(screen.getByRole('heading', { name: 'Saved workout' })).toBeVisible()
    expect(useWorkoutStore.getState().active).toBeNull()
  })
})
