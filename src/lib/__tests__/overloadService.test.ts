import { expect, it, vi } from 'vitest'
import { readProgressionSessions } from '../overloadService'

const getDocs = vi.hoisted(() => vi.fn())
vi.mock('../firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), limit: vi.fn(), orderBy: vi.fn(), query: vi.fn(), where: vi.fn(), getDocs,
}))

it('only returns an empty progression history when the server confirms it', async () => {
  const read = () => readProgressionSessions('u', 'bench', 'global')
  getDocs.mockResolvedValueOnce({ docs: [], empty: true, metadata: { fromCache: true } })
  await expect(read()).rejects.toThrow('No connection')
  getDocs.mockResolvedValueOnce({ docs: [], empty: true, metadata: { fromCache: false } })
  await expect(read()).resolves.toEqual([])
  const session = { finishedAt: 1, sets: [{ weight: 60, reps: 6 }] }
  getDocs.mockResolvedValueOnce({ docs: [{ data: () => session }], empty: false, metadata: { fromCache: true } })
  await expect(read()).resolves.toMatchObject([session])
})
