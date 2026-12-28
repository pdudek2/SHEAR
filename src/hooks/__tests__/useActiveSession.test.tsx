import { act, renderHook } from '@testing-library/react'
import { onSnapshot, runTransaction } from 'firebase/firestore'
import type { User } from 'firebase/auth'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAuthStore } from '../../store/authStore'
import { useWorkoutStore } from '../../store/workoutStore'
import { useActiveSession } from '../useActiveSession'

vi.mock('../../lib/firebase', () => ({ auth: {}, db: {} }))
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  getDocFromServer: vi.fn(),
  onSnapshot: vi.fn(() => () => {}),
  runTransaction: vi.fn(),
}))

type Stored = Record<string, unknown> & { sessionRevision: string }

let server: Stored

const snapshotOf = (data: Stored) => ({ exists: () => true, data: () => data, metadata: { fromCache: false, hasPendingWrites: false } })
const session = (reps: string[]): Stored => ({
  sessionId: 'session-1', startedAt: Date.now(), sessionRevision: crypto.randomUUID(),
  exercises: [{
    exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press',
    sets: reps.map((value, index) => ({ weight: '80', reps: value, done: index === 0 })),
  }],
})
const reps = () => useWorkoutStore.getState().active?.exercises[0]!.sets.map((set) => set.reps)

async function deliver(data: Stored) {
  const onNext = vi.mocked(onSnapshot).mock.lastCall![2] as unknown as (snapshot: unknown) => void
  await act(async () => onNext(snapshotOf(data)))
}

async function addSetAndSave() {
  act(() => useWorkoutStore.getState().addSet(0))
  await act(async () => { await vi.advanceTimersByTimeAsync(400) })
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  useWorkoutStore.getState().clearWorkout()
  useAuthStore.getState().setUser({ uid: 'user-1' } as User)
  vi.mocked(runTransaction).mockImplementation(async (_db, update) => update({
    get: async () => snapshotOf(server),
    set: (_ref: unknown, data: Stored) => { server = data },
  } as never))
})

afterEach(() => vi.useRealTimers())

it('keeps a confirmed save when the listener then delivers the state from before it, and the next save is no conflict', async () => {
  const before = server = session(['5'])
  const { result } = renderHook(() => useActiveSession('user-1'))
  await deliver(before)
  await addSetAndSave()
  expect(server.sessionRevision).not.toBe(before.sessionRevision)

  await deliver(before)
  expect(reps()).toEqual(['5', '5'])
  await addSetAndSave()
  expect(result.current.activeSessionSyncStatus).toBe('idle')
  expect((server.exercises as { sets: unknown[] }[])[0]!.sets).toHaveLength(3)
})

it('still takes another device\'s later change, and stops at a conflict when it lands under an unsent edit', async () => {
  server = session(['5'])
  const { result } = renderHook(() => useActiveSession('user-1'))
  await deliver(server)
  await addSetAndSave()

  server = session(['9'])
  await deliver(server)
  expect(reps()).toEqual(['9'])

  const others = server = session(['7'])
  await addSetAndSave()
  expect(result.current.activeSessionSyncStatus).toBe('conflict')
  expect(server).toBe(others)
  expect(reps()).toEqual(['9', '9'])
})
