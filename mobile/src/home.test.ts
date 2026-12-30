import assert from 'node:assert/strict'
import test from 'node:test'

import { canShowHomeSummary, parseHomeProfile } from './home'
import { confirmedEntryData, entryRefreshing, forgetReads, readGeneration, readStateForKey, retainMountedRead, startRead, subscribeReadGeneration, type ReadState, type ScopedReadEntry } from './scopedRead'
import { parseSavedWorkout, type SavedWorkout } from './history'
import { activePlanDay } from '../../src/shared/activePlan'

function workout(id: string, startedAt: number, weight = 100): SavedWorkout {
  return { id, startedAt, finishedAt: startedAt + 30 * 60_000, materialized: true, exercises: [{ exerciseSource: 'global', name: 'Squat', sets: [{ weight, reps: 10 }] }] }
}

test('validates owner/profile fields', () => {
  assert.deepEqual(parseHomeProfile('owner', { userId: 'owner', displayName: '  Athlete ', weeklyGoal: 3, units: 'lbs' }), { displayName: 'Athlete', weeklyGoal: 3, units: 'lbs', activePlan: null, createdAt: 0 })
  const activePlan = { templateId: 'plan-a', dayId: 'day-2', setAt: 5 }
  assert.deepEqual(parseHomeProfile('owner', { displayName: 'A', weeklyGoal: 3, units: 'kg', activePlan }).activePlan, activePlan)
  // A malformed choice reads as none instead of breaking Home.
  assert.equal(parseHomeProfile('owner', { displayName: 'A', weeklyGoal: 3, units: 'kg', activePlan: { templateId: 'plan-a' } }).activePlan, null)
  assert.throws(() => parseHomeProfile('owner', { userId: 'foreign', displayName: 'Other', weeklyGoal: 3, units: 'kg' }))
  assert.throws(() => parseHomeProfile('owner', undefined))
  assert.throws(() => parseHomeProfile('owner', { displayName: 'A', weeklyGoal: 0, units: 'kg' }))
})

test('read state distinguishes error/cache/empty and disposes stale account requests', async () => {
  let resolveOld!: (value: { data: number; fromCache: boolean }) => void
  const old = new Promise<{ data: number; fromCache: boolean }>((resolve) => { resolveOld = resolve })
  let state: ReadState<number> = { status: 'loading' }
  const dispose = startRead(() => old, (value) => { state = value })
  dispose()
  resolveOld({ data: 7, fromCache: false })
  await old
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(state.status, 'loading')
  assert.deepEqual(readStateForKey('new', { key: 'old', state: { status: 'ready', data: 7, fromCache: false } }), { status: 'loading' })
  assert.equal(canShowHomeSummary({ status: 'ready', data: { workouts: [] }, fromCache: true }), false)
  assert.equal(canShowHomeSummary({ status: 'ready', data: { workouts: [] }, fromCache: false }), true)
  assert.equal(canShowHomeSummary({ status: 'ready', data: { workouts: [workout('one', Date.now())] }, fromCache: true }), true)
  assert.equal(canShowHomeSummary({ status: 'error' }), false)
})

test('a remembered read shows the last result before the fresh one, per account, and never after a write or as fresh after a failure', async () => {
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
  const read = (uid: string, load: () => Promise<{ data: number; fromCache: boolean }>) => {
    const states: ReadState<number>[] = []
    startRead(load, (value) => { states.push(value) }, `history:${uid}`)
    return states
  }
  forgetReads()
  const first = read('alice', async () => ({ data: 1, fromCache: false }))
  await settle()
  assert.deepEqual(first, [{ status: 'loading' }, { status: 'ready', data: 1, fromCache: false }])

  const second = read('alice', async () => ({ data: 2, fromCache: false }))
  assert.deepEqual(second, [{ status: 'ready', data: 1, fromCache: false }], 'the last result is on screen before the refresh returns')
  await settle()
  assert.deepEqual(second.at(-1), { status: 'ready', data: 2, fromCache: false })
  assert.deepEqual(readStateForKey('history:alice', null, 'history:alice'), { status: 'ready', data: 2, fromCache: false })
  assert.deepEqual(read('bob', () => new Promise(() => {})), [{ status: 'loading' }], 'another account sees nothing')

  const failed = read('alice', async () => { throw new Error('offline') })
  await settle()
  assert.deepEqual(failed.at(-1), { status: 'ready', data: 2, fromCache: true }, 'a failed refresh keeps the data marked as not confirmed')

  let finishCancelled!: (value: { data: number; fromCache: boolean }) => void
  const cancel = startRead(() => new Promise<{ data: number; fromCache: boolean }>((resolve) => { finishCancelled = resolve }), () => undefined, 'history:alice')
  cancel()
  read('alice', async () => ({ data: 4, fromCache: false }))
  await settle()
  finishCancelled({ data: 1, fromCache: false })
  await settle()
  assert.deepEqual(readStateForKey('history:alice', null, 'history:alice'), { status: 'ready', data: 4, fromCache: false }, 'a cancelled slower read does not replace a newer result')

  let finishLate!: (value: { data: number; fromCache: boolean }) => void
  read('alice', () => new Promise((resolve) => { finishLate = resolve }))
  forgetReads() // a workout finished meanwhile
  await settle()
  finishLate({ data: 3, fromCache: false })
  await settle()
  assert.deepEqual(read('alice', () => new Promise(() => {})), [{ status: 'loading' }], 'neither the old result nor one read before the write comes back')

  read('alice', async () => ({ data: 4, fromCache: false }))
  await settle()
  const mounted: ReadState<number>[] = []
  let finishOld!: (result: { data: number; fromCache: boolean }) => void
  let workouts = 4
  const stop = startRead<number>(
    () => workouts === 4
      ? new Promise(resolve => { finishOld = resolve })
      : Promise.resolve({ data: workouts, fromCache: false }),
    state => { mounted.push(state) }, 'history:alice', { refreshOnWrite: true },
  )
  await settle()
  workouts++
  forgetReads()
  await settle()
  finishOld({ data: 4, fromCache: false })
  await settle()
  assert.deepEqual(mounted, [
    { status: 'ready', data: 4, fromCache: false },
    { status: 'ready', data: 5, fromCache: false },
  ], 'a late finish refreshes open history without blanking it or replaying a slower read')
  stop()
  workouts++
  forgetReads()
  await settle()
  assert.equal(mounted.length, 2)
  assert.deepEqual(readStateForKey('history:alice', null, 'history:alice'), { status: 'loading' })
})

test('a plan start whose profile write was lost is recovered from its saved workout, once', () => {
  // The launch was confirmed, but the app died before the fire-and-forget profile write reached the server.
  const profile = parseHomeProfile('owner', { displayName: 'A', weeklyGoal: 3, units: 'kg', createdAt: 1, activePlan: { templateId: 'plan-a', dayId: 'pull', setAt: 50 } })
  const finished = parseSavedWorkout('w1', 'owner', { userId: 'owner', startedAt: 100, finishedAt: 200, materialized: true, label: 'Legs', templateId: 'plan-b', planDayId: 'legs', exercises: [{ exerciseId: 'squat', exerciseSource: 'global', name: 'Squat', sets: [{ weight: 100, reps: 5 }] }] })
  const plans = [
    { id: 'plan-a', days: [{ id: 'push', exercises: [{}] }, { id: 'pull', exercises: [{}] }] },
    { id: 'plan-b', days: [{ id: 'legs', exercises: [{}] }, { id: 'arms', exercises: [{}] }] },
  ]
  const repaired = activePlanDay(plans, [finished], profile.activePlan, profile.createdAt)
  assert.deepEqual(repaired, { target: { templateId: 'plan-b', dayIndex: 1 }, next: { templateId: 'plan-b', dayId: null, setAt: 100 }, changed: true })
  assert.equal(activePlanDay(plans, [finished], repaired.next, profile.createdAt).changed, false)
})

test('a mounted refresh keeps display data until settled while never treating held or out-of-scope data as server-confirmed', () => {
  forgetReads()
  const scope = `${readGeneration()}:0:`
  const plansScope = `${readGeneration()}:0`
  const ready: ScopedReadEntry<number> = { key: 'home:alice', state: { status: 'ready', data: 1, fromCache: false }, scope, refreshing: false }
  const held = retainMountedRead(ready, 'home:alice', { status: 'loading' }, scope)
  assert.equal(held.state, ready.state)
  assert.equal(held.refreshing, true)
  assert.equal(entryRefreshing(held, 'home:alice', scope), true)
  assert.equal(confirmedEntryData(held, 'home:alice', scope), null)

  const settled = retainMountedRead(held, 'home:alice', { status: 'ready', data: 2, fromCache: false }, scope)
  assert.equal(entryRefreshing(settled, 'home:alice', scope), false)
  assert.equal(confirmedEntryData(settled, 'home:alice', scope), 2)

  const cached = retainMountedRead(held, 'home:alice', { status: 'ready', data: 1, fromCache: true }, scope)
  assert.equal(entryRefreshing(cached, 'home:alice', scope), false)
  assert.equal(confirmedEntryData(cached, 'home:alice', scope), null)
  assert.equal(retainMountedRead(held, 'home:alice', { status: 'error' }, scope).state.status, 'error')
  assert.equal(retainMountedRead(ready, 'home:bob', { status: 'loading' }, scope).state.status, 'loading')

  const plansReady: ScopedReadEntry<string> = { key: 'alice', state: { status: 'ready', data: 'v1', fromCache: false }, scope: plansScope, refreshing: false }
  const homeRefreshing = retainMountedRead(ready, 'home:alice', { status: 'loading' }, scope)
  const plansNew = retainMountedRead(plansReady, 'alice', { status: 'ready', data: 'v2', fromCache: false }, plansScope)
  assert.equal(confirmedEntryData(homeRefreshing, 'home:alice', scope), null)
  assert.equal(confirmedEntryData(plansNew, 'alice', plansScope), 'v2')

  const homeNew = retainMountedRead(ready, 'home:alice', { status: 'ready', data: 3, fromCache: false }, scope)
  const plansRefreshing = retainMountedRead(plansReady, 'alice', { status: 'loading' }, plansScope)
  assert.equal(confirmedEntryData(homeNew, 'home:alice', scope), 3)
  assert.equal(confirmedEntryData(plansRefreshing, 'alice', plansScope), null)

  const epochMoved = `${readGeneration()}:1:`
  assert.equal(confirmedEntryData(homeNew, 'home:alice', epochMoved), null)
  assert.equal(entryRefreshing(homeNew, 'home:alice', epochMoved), true)
  assert.equal(readStateForKey('home:alice', homeNew, undefined, scope).status, 'ready')
  assert.equal(readStateForKey('home:alice', homeNew, undefined, epochMoved).status, 'loading')
  assert.equal(retainMountedRead(homeNew, 'home:alice', { status: 'loading' }, epochMoved).state.status, 'loading')

  const completionMoved = `${readGeneration()}:0:finish:w1`
  assert.equal(confirmedEntryData(homeNew, 'home:alice', completionMoved), null)
  assert.equal(readStateForKey('home:alice', homeNew, undefined, completionMoved).status, 'loading')
  assert.equal(retainMountedRead(homeNew, 'home:alice', { status: 'loading' }, completionMoved).state.status, 'loading')

  let generationTicks = 0
  const unsubscribe = subscribeReadGeneration(() => { generationTicks += 1 })
  forgetReads()
  assert.equal(generationTicks, 1)
  unsubscribe()
  const nextScope = `${readGeneration()}:0:`
  assert.equal(confirmedEntryData(homeNew, 'home:alice', nextScope), null)
  assert.equal(readStateForKey('home:alice', homeNew, undefined, nextScope).status, 'loading')
  assert.equal(retainMountedRead(ready, 'home:alice', { status: 'loading' }, nextScope).state.status, 'loading')
  const failed: ScopedReadEntry<number> = { key: 'home:alice', state: { status: 'error' }, scope: nextScope, refreshing: false }
  assert.equal(retainMountedRead(failed, 'home:alice', { status: 'loading' }, nextScope).state.status, 'loading')
})

