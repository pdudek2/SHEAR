import { beforeEach, describe, expect, it, vi } from 'vitest'

const { auth, firestore, snapshots } = vi.hoisted(() => {
  const snapshots: Array<{ docs: Array<{ id: string; data: () => Record<string, unknown> }> }> = []
  const firestore = {
    collection: vi.fn((_: unknown, name: string) => ({ type: 'collection', name })),
    getDocs: vi.fn(),
    documentId: () => '__name__',
    limit: vi.fn((count: number) => ({ type: 'limit', count })),
    orderBy: vi.fn((field: string, direction: string) => ({ type: 'orderBy', field, direction })),
    query: vi.fn((...tokens: unknown[]) => ({ type: 'query', tokens })),
    startAfter: vi.fn((cursor: unknown) => ({ type: 'startAfter', cursor })),
    where: vi.fn((field: string, operator: string, value: unknown) => ({ type: 'where', field, operator, value })),
  }

  return { auth: { currentUser: { uid: 'user-1' } }, firestore, snapshots }
})

vi.mock('../firebase', () => ({ auth, db: { app: {} } }))
vi.mock('firebase/firestore/lite', () => ({
  ...firestore,
  getFirestore: () => ({}),
  connectFirestoreEmulator: vi.fn(),
  startAfter: (finishedAt: number, id: string) => ({ type: 'startAfter', finishedAt, id }),
}))
vi.mock('firebase/firestore', () => firestore)

import { getLatestProgressRecord, getProgressSessions, getRecords } from '../progressService'

function snapshot(docs: Array<{ id: string; data: () => Record<string, unknown> }>) {
  return { docs, metadata: { fromCache: false } }
}

function progressSessionDocument(index: number) {
  return {
    id: `session-${String(index).padStart(4, '0')}`,
    data: () => ({
      userId: 'user-1',
      workoutId: `workout-${index}`,
      exerciseId: `exercise-${index}`,
      exerciseSource: 'global',
      finishedAt: index,
      totalVolume: index * 10,
      totalSets: 3,
      bestSetWeight: 80,
      exerciseName: `Exercise ${index}`,
      muscleGroups: ['chest'],
    }),
  }
}

function recordDocument(
  id: string,
  overrides: Partial<Record<string, unknown>> = {},
) {
  return {
    id,
    data: () => ({
      exerciseId: id,
      exerciseSource: 'global',
      exerciseName: id,
      maxWeight: 10,
      maxReps: 1,
      bestVolume: 10,
      totalSessions: 1,
      lastPerformedAt: 1,
      ...overrides,
    }),
  }
}

beforeEach(() => {
  auth.currentUser.uid = 'user-1'
  snapshots.length = 0
  firestore.getDocs.mockReset()
  firestore.getDocs.mockImplementation(async () => {
    const next = snapshots.shift()
    if (!next) throw new Error('Unexpected Firestore query')
    return next
  })
})

function queuePages(docs: Array<{ id: string; data: () => Record<string, unknown> }>) {
  for (let offset = 0; offset <= docs.length; offset += 1_000) {
    snapshots.push(snapshot(docs.slice(offset, offset + 1_000)))
  }
}

describe('progress queries', () => {
  it.each([0, 999, 1_000, 1_001, 5_000, 5_001])('pages %i sessions in batches of 1000 and preserves cap/order', async (count) => {
    const docs = Array.from({ length: count }, (_, index) => progressSessionDocument(count - index))
    queuePages(docs)

    const result = await getProgressSessions('user-1', 123)

    expect(result.omittedAt).toBe(docs[5_000]?.data().finishedAt ?? null)
    expect(result.sessions).toHaveLength(Math.min(count, 5_000))
    expect(result.sessions.map((session) => session.finishedAt)).toEqual(
      Array.from({ length: Math.min(count, 5_000) }, (_, index) => count - index),
    )
    const pageCount = Math.floor(count / 1_000) + 1
    expect(firestore.getDocs).toHaveBeenCalledTimes(pageCount)
    for (let page = 0; page < pageCount; page++) {
      expect(firestore.getDocs).toHaveBeenNthCalledWith(page + 1, {
        type: 'query',
        tokens: [
          { type: 'collection', name: 'exerciseSessions' },
          { type: 'where', field: 'userId', operator: '==', value: 'user-1' },
          { type: 'where', field: 'finishedAt', operator: '>=', value: 123 },
          { type: 'orderBy', field: 'finishedAt', direction: 'desc' },
          ...(page > 0 ? [
            { type: 'orderBy', field: '__name__', direction: 'desc' },
            { type: 'startAfter', finishedAt: docs[page * 1_000 - 1].data().finishedAt, id: docs[page * 1_000 - 1].id },
          ] : []),
          { type: 'limit', count: Math.min(1_000, 5_001 - page * 1_000) },
        ],
      })
    }
  })

  it('can finish with the regular client if an open tab loses the older reader chunk', async () => {
    vi.resetModules()
    vi.doMock('../olderProgressSessions', () => { throw new TypeError('Module unavailable') })
    try {
      const service = await import('../progressService')
      const docs = Array.from({ length: 1_001 }, (_, i) => progressSessionDocument(1_001 - i))
      queuePages(docs)
      const result = await service.getProgressSessions('user-1', 0)
      expect(result.sessions.map(s => s.id)).toEqual(docs.map(doc => doc.id))
      expect(result.omittedAt).toBeNull()
    } finally {
      vi.doUnmock('../olderProgressSessions')
      vi.resetModules()
    }
  })

  it('allows a slow transfer but releases a stalled page and never paginates its late answer', async () => {
    vi.useFakeTimers()
    try {
      const page = snapshot(Array.from({ length: 1_000 }, (_, i) => progressSessionDocument(2_001 - i)))
      let notify!: () => void
      const started = new Promise<void>(resolve => { notify = resolve })
      let finish!: (value: typeof page) => void
      const late = new Promise<typeof page>(resolve => { finish = resolve })
      firestore.getDocs.mockResolvedValueOnce(page).mockImplementationOnce(() => {
        notify()
        return late
      }).mockResolvedValueOnce(snapshot([]))

      let status = 'pending'
      const result = getProgressSessions('user-1', 0).then(
        () => { status = 'ready' },
        () => { status = 'error' },
      )
      await started
      await vi.advanceTimersByTimeAsync(22_000)
      expect(status).toBe('pending')
      await vi.advanceTimersByTimeAsync(8_000)
      const afterDeadline = status
      finish(page)
      await result
      expect(afterDeadline).toBe('error')
      expect(firestore.getDocs).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('discards the entire window when an older page fails', async () => {
    firestore.getDocs
      .mockResolvedValueOnce(snapshot(Array.from({ length: 1_000 }, (_, i) => progressSessionDocument(1_001 - i))))
      .mockRejectedValueOnce(new Error('offline'))

    await expect(getProgressSessions('user-1', 0)).rejects.toThrow('offline')
  })

  it.each(['account switch', 'navigation'])('stops pagination on %s during an older read', async (reason) => {
    const controller = new AbortController()
    const page = snapshot(Array.from({ length: 1_000 }, (_, i) => progressSessionDocument(2_001 - i)))
    firestore.getDocs.mockResolvedValueOnce(page).mockImplementationOnce(async () => {
      if (reason === 'navigation') controller.abort()
      else auth.currentUser.uid = 'user-2'
      return snapshot(Array.from({ length: 1_000 }, (_, i) => progressSessionDocument(1_001 - i)))
    }).mockResolvedValueOnce(snapshot([]))

    await expect(getProgressSessions('user-1', 0, controller.signal)).rejects.toThrow()
    expect(firestore.getDocs).toHaveBeenCalledTimes(2)
  })

  it.each([{ userId: 'user-2' }, { finishedAt: 'invalid' }])('rejects an invalid boundary document %o', async (invalid) => {
    const page = Array.from({ length: 1_000 }, (_, i) => progressSessionDocument(1_001 - i))
    const last = page[999]
    queuePages([...page.slice(0, -1), { id: last.id, data: () => ({ ...last.data(), ...invalid }) }])

    await expect(getProgressSessions('user-1', 0)).rejects.toThrow()
    expect(firestore.getDocs).toHaveBeenCalledTimes(1)
  })

  it('refuses to complete a cached first page with newer data from the server', async () => {
    const docs = Array.from({ length: 1_000 }, (_, i) => progressSessionDocument(1_001 - i))
    firestore.getDocs.mockResolvedValueOnce({ docs, metadata: { fromCache: true } })

    await expect(getProgressSessions('user-1', 0)).rejects.toThrow()
    expect(firestore.getDocs).toHaveBeenCalledTimes(1)
  })

  it.each([0, 999, 1_000, 1_001])('pages %i records and excludes the cap probe before sorting', async (count) => {
    const docs = Array.from({ length: count }, (_, index) => recordDocument(
      `record-${String(index + 1).padStart(4, '0')}`,
      { maxWeight: index + 1 },
    ))
    queuePages(docs)

    const result = await getRecords('user-1')

    expect(result.truncated).toBe(count > 1_000)
    expect(result.records).toHaveLength(Math.min(count, 1_000))
    expect(result.records.some((record) => record.id === 'record-1001')).toBe(false)
    expect(result.records.map((record) => record.maxWeight)).toEqual(
      Array.from({ length: Math.min(count, 1_000) }, (_, index) => Math.min(count, 1_000) - index),
    )
    const pageCount = Math.floor(count / 1_000) + 1
    expect(firestore.getDocs).toHaveBeenCalledTimes(pageCount)
    for (let page = 0; page < pageCount; page++) {
      expect(firestore.getDocs).toHaveBeenNthCalledWith(page + 1, {
        type: 'query',
        tokens: [
          { type: 'collection', name: 'records' },
          { type: 'where', field: 'userId', operator: '==', value: 'user-1' },
          ...(page > 0 ? [{ type: 'startAfter', cursor: docs[page * 1_000 - 1] }] : []),
          { type: 'limit', count: page === 0 ? 1_000 : 1 },
        ],
      })
    }
  })

  it('sorts more than 500 records deterministically by weight, volume, reps, name and ID', async () => {
    const fillers = Array.from({ length: 498 }, (_, index) => recordDocument(`record-filler-${String(index).padStart(3, '0')}`))
    snapshots.push(snapshot([
      ...fillers,
      recordDocument('record-zeta', { exerciseName: 'Zeta', maxWeight: 100, maxReps: 5, bestVolume: 500 }),
      recordDocument('record-alpha-2', { exerciseName: 'Alpha', maxWeight: 100, maxReps: 5, bestVolume: 500 }),
      recordDocument('record-alpha-1', { exerciseName: 'Alpha', maxWeight: 100, maxReps: 5, bestVolume: 500 }),
      recordDocument('record-reps', { exerciseName: 'Reps', maxWeight: 100, maxReps: 10, bestVolume: 500 }),
      recordDocument('record-volume', { exerciseName: 'Volume', maxWeight: 100, maxReps: 1, bestVolume: 600 }),
      recordDocument('record-weight', { exerciseName: 'Weight', maxWeight: 120, maxReps: 1, bestVolume: 1 }),
    ]))

    const result = await getRecords('user-1')

    expect(result.truncated).toBe(false)
    expect(result.records).toHaveLength(504)
    expect(result.records.slice(0, 6).map((record) => record.id)).toEqual([
      'record-weight',
      'record-volume',
      'record-reps',
      'record-alpha-1',
      'record-alpha-2',
      'record-zeta',
    ])
    expect(firestore.getDocs).toHaveBeenCalledTimes(1)
  })

  it.each([0, 1, 1_001])('reads only the latest of %i records for this account', async (count) => {
    const mine = Array.from({ length: count }, (_, index) => recordDocument(`record-${index}`, { userId: 'user-1', lastPerformedAt: index + 1 }))
    const all = snapshot([recordDocument('other', { userId: 'user-2', lastPerformedAt: count + 1 }), ...mine])
    let returned = 0
    firestore.getDocs.mockImplementation(async ({ tokens }) => {
      const [collection, filter] = tokens
      expect(collection.name).toBe('records')
      expect(filter.operator).toBe('==')
      let docs = all.docs.filter(doc => doc.data()[filter.field] === filter.value)
      for (const token of tokens.slice(2)) {
        if (token.type === 'orderBy') {
          docs.sort((a, b) => (Number(a.data()[token.field]) - Number(b.data()[token.field])) * (token.direction === 'desc' ? -1 : 1))
        }
        if (token.type === 'limit') docs = docs.slice(0, token.count)
      }
      returned += docs.length
      return snapshot(docs)
    })

    const result = await getLatestProgressRecord('user-1')

    expect(returned).toBe(Math.min(count, 1))
    expect(result.records.map(record => record.id)).toEqual(count ? [`record-${count - 1}`] : [])
    expect(result.truncated).toBe(false)
  })

  it.each([false, true])('rejects cache-only evidence of record history (empty = %s)', async (empty) => {
    firestore.getDocs.mockResolvedValueOnce({ docs: empty ? [] : [recordDocument('old')], empty, metadata: { fromCache: true } })
    await expect(getLatestProgressRecord('user-1')).rejects.toThrow()
  })
})
