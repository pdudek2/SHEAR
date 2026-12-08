import { expect, it, vi } from 'vitest'

const docs = vi.hoisted(() => [] as { id: string; data: () => Record<string, unknown> }[])
vi.mock('../firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), limit: vi.fn(), orderBy: vi.fn(), query: vi.fn(), where: vi.fn(),
  getDocs: async () => ({ docs, empty: docs.length === 0, metadata: { fromCache: false } }),
}))

import { getExerciseSessions } from '../exerciseDetailService'

it('takes best-set reps from the stored sets of a session saved before they were recorded', async () => {
  docs.push(
    { id: 'old', data: () => ({ startedAt: 1, bestSetWeight: 0, sets: [{ weight: 0, reps: 8 }, { weight: 0, reps: 11 }] }) },
    { id: 'new', data: () => ({ startedAt: 2, bestSetWeight: 0, bestSetReps: 12, sets: [{ weight: 0, reps: 12 }] }) },
  )

  const sessions = await getExerciseSessions('user-1', 'pull-up', 'global', 300)

  expect(sessions.map((session) => session.bestSetReps)).toEqual([11, 12])
})
