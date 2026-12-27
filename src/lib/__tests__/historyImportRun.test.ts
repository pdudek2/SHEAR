import { afterEach, expect, it, vi } from 'vitest'
import type { ImportRequestWorkout } from '../../shared/historyCsv'
import { importHistory, undoHistoryImport } from '../historyImportRun'

vi.mock('../firebase', () => ({ auth: { currentUser: { uid: 'owner', getIdToken: async () => 'demo' } }, db: {} }))

const workouts: ImportRequestWorkout[] = Array.from({ length: 12 }, (_, index) => ({
  key: 'set-' + index, startedAt: Date.now(), label: null,
  exercises: [{ exerciseId: 'squat', exerciseSource: 'global', name: 'Squat', sets: [{ reps: 5, weight: 80 }] }],
}))
const progress = () => {}
const reply = (rows: ImportRequestWorkout[]) => Response.json({
  results: rows.map(({ key }) => ({ key, workoutId: 'import_' + key, status: 'created' })),
})

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('keeps an uncertain first batch available for Undo even if the next attempt is refused', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ results: [] }))
    .mockResolvedValueOnce(Response.json({ error: 'Rejected' }, { status: 400 }))
  vi.stubGlobal('fetch', request)
  const first = await importHistory('owner', 'run', workouts, new Map(), progress)
  expect(first.phase.kind).toBe('failed')
  expect(first.run.size).toBe(10)
  const retry = await importHistory('owner', 'run', workouts, first.run, progress)
  expect(retry.run).toEqual(first.run)
  request.mockResolvedValueOnce(Response.json({ status: 'cleanup_pending' }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ status: 'kept_edited' }))
    .mockImplementation(async () => Response.json({ status: 'deleted' }))
  const { left, keptEdited } = await undoHistoryImport('owner', 'run', retry.run, progress)
  expect(keptEdited).toBe(1)
  expect([...left.keys()]).toEqual(['set-0', 'set-1'])
  expect(await undoHistoryImport('owner', 'run', left, progress)).toEqual({ left: new Map(), keptEdited: 0 })
})

it('resumes at the first unconfirmed workout and preserves earlier pending stats', async () => {
  const results = workouts.slice(0, 10).map(({ key }) => ({
    key, workoutId: 'import_' + key, status: key === 'set-2' ? 'projection_pending' : 'created',
  }))
  const request = vi.fn().mockResolvedValueOnce(Response.json({ results })).mockRejectedValueOnce(new Error('lost reply'))
  vi.stubGlobal('fetch', request)
  const first = await importHistory('owner', 'run', workouts, new Map(), progress)
  expect(first.phase.kind).toBe('failed')
  expect(first.run.size).toBe(12)
  request.mockResolvedValueOnce(reply(workouts.slice(10))).mockRejectedValueOnce(new Error('stats unavailable'))
  const next = await importHistory('owner', 'run', workouts, first.run, progress)
  expect(next.phase).toEqual({ kind: 'done', pending: 1 })
  expect([...next.run.values()].every(Boolean)).toBe(true)
  expect(first.run.get('set-10')).toBeNull()
})

it('does not lock a file after a validation refusal before the first write', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ error: 'Invalid input.' }, { status: 400 }))
  const { phase, run } = await importHistory('owner', 'run', workouts, new Map(), progress)
  expect(phase.kind).toBe('failed')
  expect(run.size).toBe(0)
})

it('stops waiting for an offline server without losing the outstanding deletes or stats', async () => {
  vi.useFakeTimers()
  const pending = new Map(workouts.map(({ key }) => [key, { key, workoutId: key, status: 'projection_pending' as const }]))
  const stall = (_: string, { signal }: RequestInit) => new Promise<Response>((_, reject) => {
    signal!.addEventListener('abort', () => reject(new Error('timeout')))
  })
  const request = vi.fn<typeof stall>(async () => Response.json({ status: 'deleted' }))
    .mockResolvedValueOnce(Response.json({ status: 'deleted' }))
    .mockImplementationOnce(stall).mockImplementationOnce(stall)
  vi.stubGlobal('fetch', request)
  const undo = undoHistoryImport('owner', 'run', pending, progress)
  await vi.runAllTimersAsync()
  const { left } = await undo
  expect([...left.keys()]).toEqual(workouts.slice(1).map(w => w.key))
  expect(await undoHistoryImport('owner', 'run', left, progress)).toEqual({ left: new Map(), keptEdited: 0 })

  request.mockImplementation(async () => Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockImplementationOnce(stall).mockImplementationOnce(stall)
  const stats = importHistory('owner', 'run', workouts, pending, progress)
  await vi.runAllTimersAsync()
  expect((await stats).phase).toEqual({ kind: 'done', pending: 11 })
})

it('continues past per-workout refusals and isolated failures but stops when the account changes', async () => {
  const request = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({}, { status: 409 }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ status: 'deleted' }))
    .mockResolvedValueOnce(Response.json({ error: 'Auth' }, { status: 401 }))
    .mockImplementation(async () => Response.json({ status: 'deleted' }))
  vi.stubGlobal('fetch', request)
  const pending = new Map(workouts.map(({ key }) => [key, null]))
  const { left } = await undoHistoryImport('owner', 'run', pending, progress)
  pending.delete('set-3')
  expect(left).toEqual(pending)
})
