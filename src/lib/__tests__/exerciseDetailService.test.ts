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

  docs.splice(0, docs.length, { id: 'help', data: () => ({
    startedAt: 3, bestSetWeight: 40, bestSetReps: 8, totalVolume: 410,
    sets: [{ weight: 40, reps: 8 }, { weight: 15, reps: 6 }],
  }) })
  const load = (source: 'global' | 'user') => getExerciseSessions('user-1', 'assisted-pull-up', source, 1)
  expect((await load('global'))[0]).toMatchObject({ bestSetWeight: 15, bestSetReps: 6, totalVolume: 0 })
  expect((await load('user'))[0]).toMatchObject({ bestSetWeight: 40, bestSetReps: 8, totalVolume: 410 })
})
