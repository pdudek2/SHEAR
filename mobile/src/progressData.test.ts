import assert from 'node:assert/strict'
import { test } from 'node:test'

import { aggregateStrengthProgression, progressView, summarizeAllExercises, type ProgressSessionLite, type RecordSummary } from '../../src/shared/progress'
import { forgetReads, readGeneration } from './scopedRead'
import { canReuseProgress, rememberProgress, rememberProgressRecent, recallProgressRecent, loadProgressData, mergeProgressSnapshot, parseProgressRecord, parseProgressSession, recentProgressRead, startProgressRead, type ProgressLoadResult } from './progressData'

const now = new Date('2026-09-28T12:00:00Z').getTime()
const session = (overrides: Partial<ProgressSessionLite> = {}): ProgressSessionLite => ({
  id: 'entry', workoutId: 'workout', exerciseId: 'bench', exerciseSource: 'global', finishedAt: now,
  totalVolume: 240, totalSets: 3, bestSetWeight: 80, exerciseName: 'Bench Press', muscleGroups: ['chest'], ...overrides,
})
const record: RecordSummary = { id: 'record', exerciseId: 'bench', exerciseSource: 'global', exerciseName: 'Bench Press',
  maxWeight: 80, maxReps: 3, bestVolume: 240, totalSessions: 1, lastPerformedAt: now }
const successful = (sessions = [session()]): ProgressLoadResult => ({
  sessions: { status: 'success', value: { sessions, omittedAt: null } },
  records: { status: 'success', value: { records: [record], truncated: false } }, firstWorkoutAt: now - 400 * 86_400_000, recentWorkouts: null, weeklyGoal: null, freshness: 'fresh', fetchedAt: now,
})

test('native progress parser preserves source identity and rejects other owners or malformed data', () => {
  const rawSession = { userId: 'alice', workoutId: 'workout', exerciseId: 'bench', exerciseSource: 'user', finishedAt: now,
    totalVolume: 240, totalSets: 3, bestSetWeight: 80, exerciseName: 'Bench Press', muscleGroups: ['chest'] }
  assert.equal(parseProgressSession('entry', 'alice', rawSession).exerciseSource, 'user')
  for (const exerciseName of [undefined, '  ']) {
    const saved = parseProgressSession('entry', 'alice', { ...rawSession, exerciseName })
    assert.deepEqual(saved, { ...parseProgressSession('entry', 'alice', rawSession), exerciseName: '' })
  }
  assert.throws(() => parseProgressSession('entry', 'alice', { ...rawSession, exerciseId: '' }), /text/)
  assert.throws(() => parseProgressSession('entry', 'alice', { ...rawSession, workoutId: '' }), /text/)
  assert.throws(() => parseProgressSession('entry', 'bob', rawSession), /another account/)
  assert.throws(() => parseProgressSession('entry', 'alice', { ...rawSession, exerciseSource: 'unknown' }), /source/)
  assert.throws(() => parseProgressSession('entry', 'alice', { ...rawSession, totalVolume: -1 }), /number/)
  const rawRecord = { userId: 'alice', exerciseId: 'bench', exerciseSource: 'global', exerciseName: 'Bench Press',
    maxWeight: 80, maxReps: 3, bestVolume: 240, totalSessions: 1, lastPerformedAt: now }
  assert.equal(parseProgressRecord('record', 'alice', rawRecord).maxWeight, 80)
  assert.equal(parseProgressRecord('record', 'alice', { ...rawRecord, exerciseName: '  ' }).exerciseName, '')
  assert.throws(() => parseProgressRecord('record', 'alice', { ...rawRecord, exerciseId: '' }), /text/)
  assert.throws(() => parseProgressRecord('record', 'bob', rawRecord), /another account/)
})

test('recent pending projection recovery precedes independent period and record reads', async () => {
  const calls: string[] = []
  const result = await loadProgressData('alice', 90, {
    recent: async (uid) => { calls.push(`recent:${uid}`); return { data: [{ id: 'pending', materialized: false }], fromCache: false } },
    retryMaterialization: async (uid, id) => { calls.push(`retry:${uid}:${id}`) },
    sessions: async (uid, from) => { calls.push(`sessions:${uid}:${from}`); return { data: { sessions: [], omittedAt: null }, fromCache: false } },
    records: async (uid) => { calls.push(`records:${uid}`); throw new Error('offline') },
    firstWorkout: async () => now - 400 * 86_400_000,
    weeklyGoal: async () => 4,
  }, now)
  assert.deepEqual(result.recentWorkouts, [{ id: 'pending', materialized: false }])
  assert.equal(result.weeklyGoal, 4)
  assert.deepEqual(calls.slice(0, 2), ['recent:alice', 'retry:alice:pending'])
  assert.ok(calls.includes(`sessions:alice:${now - 180 * 86_400_000}`))
  assert.equal(result.sessions.status, 'success')
  assert.equal(result.records.status, 'error')
  assert.equal(result.firstWorkoutAt, now - 400 * 86_400_000)
  assert.equal(result.freshness, 'fresh')
  // A goal that could not be read hides This week, so the load asks for a retry.
  const goalFailed = await loadProgressData('alice', 90, {
    recent: async () => ({ data: [], fromCache: false }), retryMaterialization: async () => {},
    sessions: async () => ({ data: { sessions: [], omittedAt: null }, fromCache: false }), records: async () => ({ data: { records: [], truncated: false }, fromCache: false }),
    firstWorkout: async () => null, weeklyGoal: async () => { throw new Error('offline') },
  }, now)
  assert.equal(goalFailed.weeklyGoal, null)
  assert.equal(goalFailed.freshness, 'uncertain')
})

test('only a complete server page supplies the first finish or confirms an empty account without another query', async () => {
  const workouts = [
    { id: 'later', startedAt: now - 20, finishedAt: now - 10, materialized: true },
    { id: 'first', startedAt: now - 30, finishedAt: now, materialized: true },
  ]
  const server = { fromCache: false, hasPendingWrites: false }
  let queries = 0
  const load = (data: typeof workouts, rawCount = data.length, metadata = server) => loadProgressData('alice', 30, {
    recent: async () => recentProgressRead({ data, rawCount, metadata }),
    retryMaterialization: async () => {},
    sessions: async () => ({ data: { sessions: [], omittedAt: null }, fromCache: false }),
    records: async () => ({ data: { records: [], truncated: false }, fromCache: false }),
    firstWorkout: async () => { queries++; return now - 100 },
    weeklyGoal: async () => 3,
  }, now)
  const short = await load(workouts)
  assert.equal(short.firstWorkoutAt, now)
  const empty = await load([])
  assert.equal(empty.firstWorkoutAt, null)
  assert.deepEqual(empty.recentWorkouts, [])
  assert.equal(empty.freshness, 'fresh')
  const full = Array.from({ length: 50 }, (_, i) => ({ ...workouts[0]!, id: String(i) }))
  assert.equal((await load(full.slice(1))).firstWorkoutAt, now - 10)
  assert.equal(queries, 0)
  assert.equal((await load(full)).firstWorkoutAt, now - 100)
  assert.equal((await load(workouts, 3)).firstWorkoutAt, now - 100)
  assert.equal((await load([], 1)).firstWorkoutAt, now - 100)
  assert.equal((await load(workouts, 2, { ...server, fromCache: true })).firstWorkoutAt, now - 100)
  assert.equal((await load(workouts, 2, { ...server, hasPendingWrites: true })).firstWorkoutAt, now - 100)
})

test('cached reads and failed materialization stay uncertain without replacing verified datasets', async () => {
  const result = await loadProgressData('alice', 30, {
    recent: async () => ({ data: [{ id: 'pending', materialized: false }], fromCache: false }),
    retryMaterialization: async () => { throw new Error('offline') },
    sessions: async () => ({ data: { sessions: [], omittedAt: null }, fromCache: true }),
    records: async () => ({ data: { records: [], truncated: false }, fromCache: false }),
    firstWorkout: async () => { throw new Error('offline') },
    weeklyGoal: async () => { throw new Error('offline') },
  }, now)
  assert.equal(result.weeklyGoal, null)
  // A device copy with no workouts is not an empty week; one with workouts still shows.
  const offline = { retryMaterialization: async () => {}, sessions: async () => ({ data: { sessions: [], omittedAt: null }, fromCache: true }), records: async () => ({ data: { records: [], truncated: false }, fromCache: true }), firstWorkout: async () => null, weeklyGoal: async () => 3 }
  const cached = await loadProgressData('alice', 30, { ...offline, recent: async () => ({ data: [], fromCache: true }) }, now)
  assert.equal(cached.recentWorkouts, null)
  assert.equal((await loadProgressData('alice', 30, { ...offline, recent: async () => ({ data: [{ id: 'kept', materialized: true }], fromCache: true }) }, now)).recentWorkouts?.length, 1)
  const failedRecent = await loadProgressData('alice', 30, {
    ...offline, recent: async () => { throw new Error('offline') }, firstWorkout: async () => now,
  }, now)
  assert.equal(failedRecent.recentWorkouts, null)
  assert.equal(failedRecent.firstWorkoutAt, now)
  assert.equal(result.firstWorkoutAt, null)
  assert.equal(result.freshness, 'uncertain')
  assert.equal(result.sessions.status, 'error')
  const previous = mergeProgressSnapshot(null, successful(), 90)
  rememberProgress('alice', previous, readGeneration())
  assert.equal(canReuseProgress('alice', previous, 30, now), true)
  assert.equal(canReuseProgress('alice', previous, 365, now), false)
  assert.equal(canReuseProgress('bob', previous, 30, now), false)
  const midnight = new Date(now).setHours(24, 0, 0, 0)
  assert.equal(canReuseProgress('alice', previous, 30, midnight - 1), true)
  assert.equal(canReuseProgress('alice', previous, 30, midnight), false)
  forgetReads()
  assert.equal(canReuseProgress('alice', previous, 30, now), false)
  const unconfirmed = mergeProgressSnapshot(previous, cached, 30)
  assert.equal(unconfirmed.recordsError, true)
  assert.deepEqual(unconfirmed.records, previous.records)
  const merged = mergeProgressSnapshot(previous, result, 30)
  assert.equal(merged.sessions?.rangeDays, 90)
  assert.equal(merged.sessions?.sessions.length, 1)
  assert.equal(merged.sessions?.firstWorkoutAt, now - 400 * 86_400_000)
  assert.equal(mergeProgressSnapshot(previous, failedRecent, 30).sessions, previous.sessions)
  for (const snapshot of [unconfirmed, merged, { ...previous, freshness: 'uncertain' as const }, { ...previous, recordsError: true }]) {
    rememberProgress('alice', snapshot, readGeneration())
    assert.equal(canReuseProgress('alice', snapshot, 30, now), false)
  }
  forgetReads()
  assert.equal(merged.records?.records.length, 0)
  assert.equal(merged.sessionsError, true)
  assert.equal(merged.recordsError, false)
  assert.equal((merged.sessions?.rangeDays ?? 0) >= 365, false, 'shorter coverage cannot represent a requested year')
  const view = progressView({
    sessions: merged.sessions.sessions, records: merged.records.records, recent: null, rangeDays: 30,
    fetchedAt: merged.sessions.fetchedAt, sessionsError: merged.sessionsError, freshness: merged.freshness,
  })
  assert.equal(view.content, 'results')
  assert.ok(view.retryableIssues.length > 0)
})

test('fresh sessions discard a deleted first workout even if its replacement cannot be read', async () => {
  const previous = mergeProgressSnapshot(null, successful(), 90)
  const recent = [{ id: 'kept', finishedAt: now, materialized: true }]
  const refreshed = await loadProgressData('alice', 30, {
    recent: async () => recentProgressRead({ data: recent, rawCount: 2, metadata: { fromCache: false, hasPendingWrites: false } }),
    retryMaterialization: async () => {},
    sessions: async () => ({ data: { sessions: [session({ workoutId: 'kept' })], omittedAt: null }, fromCache: false }),
    records: async () => ({ data: { records: [record], truncated: false }, fromCache: false }),
    firstWorkout: async () => { throw new Error('offline') },
    weeklyGoal: async () => 3,
  }, now)
  assert.equal(refreshed.firstWorkoutAt, null)
  assert.equal(refreshed.freshness, 'missing-start')
  assert.deepEqual(refreshed.recentWorkouts, recent)
  const merged = mergeProgressSnapshot(previous, refreshed, 30)
  assert.equal(merged.sessions?.sessions[0]?.workoutId, 'kept')
  assert.equal(merged.sessions?.firstWorkoutAt, null)
  const view = progressView({
    sessions: merged.sessions.sessions, records: merged.records?.records ?? null, recent: { workouts: recent, firstWorkoutAt: null },
    rangeDays: 30, fetchedAt: now, sessionsError: merged.sessionsError, freshness: merged.freshness,
  })
  assert.equal(view.content, 'results')
  assert.equal(view.retryableIssues.length, 1)
  rememberProgress('alice', merged, readGeneration())
  assert.equal(canReuseProgress('alice', merged, 30, now), false)
  forgetReads()
})

test('empty projections need verified history and cannot hide a saved workout awaiting results', () => {
  const empty = {
    sessions: [], records: [], recent: { workouts: [], firstWorkoutAt: null },
    rangeDays: 30, fetchedAt: now, sessionsError: false, freshness: 'fresh' as const,
  }
  assert.equal(progressView(empty).content, 'empty')
  const cutoff = now - 30 * 86_400_000
  const earlier = { workouts: [{ finishedAt: cutoff - 1 }], firstWorkoutAt: null }
  assert.equal(progressView({ ...empty, recent: earlier }).content, 'earlier')
  const missingStart = { ...empty, freshness: 'missing-start' as const }
  assert.equal(progressView(missingStart).content, 'unknown')
  const knownHistory = progressView({ ...missingStart, recent: earlier })
  assert.equal(knownHistory.content, 'earlier')
  assert.equal(knownHistory.retryableIssues.length, 1)
  const pending = { workouts: [{ finishedAt: cutoff }], firstWorkoutAt: null }
  assert.equal(progressView({ ...missingStart, recent: pending }).content, 'unknown')
  for (const change of [
    { records: null }, { sessionsError: true }, { freshness: 'uncertain' as const, recent: null },
    { recent: pending }, { records: [record] }, { recent: { workouts: [], firstWorkoutAt: now } },
  ]) {
    const view = progressView({ ...empty, ...change })
    assert.equal(view.content, 'unknown')
    assert.ok(view.retryableIssues.length > 0)
  }
})

test('leaving Progress while recent workouts load skips pending repairs and the period reads', async () => {
  const request = new AbortController()
  const started: string[] = []
  const stale = loadProgressData('alice', 365, {
    signal: request.signal,
    recent: async () => {
      request.abort()
      return { data: [{ id: 'later', materialized: false }], fromCache: false }
    },
    retryMaterialization: async (_uid, id) => { started.push(id) },
    sessions: async () => { started.push('sessions'); return { data: { sessions: [], omittedAt: null }, fromCache: false } },
    records: async () => { started.push('records'); return { data: { records: [], truncated: false }, fromCache: false } },
    firstWorkout: async () => { started.push('first'); return now },
    weeklyGoal: async () => { started.push('goal'); return 3 },
  }, now)
  await assert.rejects(stale)
  assert.deepEqual(started, [])
})

test('disposed range/account request cannot publish after a newer request', async () => {
  let finishOld!: (value: ProgressLoadResult) => void
  const pending = new Promise<ProgressLoadResult>((resolve) => { finishOld = resolve })
  const published: number[] = []
  const dispose = startProgressRead(() => pending, (result) => published.push(result.fetchedAt), () => {}, () => {})
  await Promise.resolve()
  dispose()
  startProgressRead(async () => ({ ...successful(), fetchedAt: now + 1 }), (result) => published.push(result.fetchedAt), () => {}, () => {})
  finishOld(successful())
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(published, [now + 1])
})

test('shared calculations keep source-aware days, zero weights, boundaries, and lbs presentation', () => {
  const current = session({ finishedAt: now - 89 * 86_400_000, exerciseSource: 'global' })
  const previous = session({ id: 'older', workoutId: 'older', finishedAt: now - 91 * 86_400_000, exerciseSource: 'user' })
  const sameId = session({ id: 'mine', workoutId: 'mine', exerciseSource: 'user', bestSetWeight: 100 })
  const zero = session({ id: 'zero', workoutId: 'zero', exerciseId: 'squat', bestSetWeight: 0 })
  const summary = summarizeAllExercises([current, previous], 90, now)
  assert.equal(summary.workouts, 1)
  assert.equal(summary.previousWorkouts, 1)
  const strength = aggregateStrengthProgression([current, sameId, zero])
  assert.deepEqual(strength.series.map((item) => item.key).sort(), ['global:bench', 'user:bench'])
})

test('remembered Progress recent tiles stay account-scoped, day-scoped, and clear on failure or write', () => {
  forgetReads()
  const gen = readGeneration()
  const tile = { workouts: [{ id: 'w1' }], goal: 3, at: now, firstWorkoutAt: now }
  rememberProgressRecent('alice', tile, gen)
  assert.deepEqual(recallProgressRecent('alice', now), tile)
  assert.equal(recallProgressRecent('bob', now), null)
  const nextDay = new Date(now).setHours(24, 0, 0, 0)
  assert.equal(recallProgressRecent('alice', nextDay), null)

  rememberProgressRecent('alice', null, gen)
  assert.equal(recallProgressRecent('alice', now), null)

  rememberProgressRecent('alice', tile, gen)
  forgetReads()
  assert.equal(recallProgressRecent('alice', now), null)
  rememberProgressRecent('alice', tile, gen)
  assert.equal(recallProgressRecent('alice', now), null)
})
