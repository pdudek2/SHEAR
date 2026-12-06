import assert from 'node:assert/strict'
import test from 'node:test'

import { formatCompactVolume } from '../../src/shared/weightUnits'
import { canShowHomeSummary, deriveHome, getGreeting, getWeekDates, parseHomeProfile } from './home'
import { forgetReads, readStateForKey, startRead, type ReadState } from './scopedRead'
import { parseSavedWorkout, type SavedWorkout } from './history'
import { activePlanDay } from '../../src/shared/activePlan'

function workout(id: string, startedAt: number, weight = 100): SavedWorkout {
  return { id, startedAt, finishedAt: startedAt + 30 * 60_000, materialized: true, exercises: [{ exerciseSource: 'global', name: 'Squat', sets: [{ weight, reps: 10 }] }] }
}

test('uses local Monday/day boundaries and caps duration', () => {
  const now = new Date(2026, 8, 23, 12)
  const monday = getWeekDates(now)[0]!
  const nextMonday = new Date(2026, 8, 28).getTime()
  const previousSunday = new Date(2026, 8, 20, 23, 59).getTime()
  const currentSunday = new Date(2026, 8, 27, 23, 59).getTime()
  const data = deriveHome([
    workout('previous', previousSunday), workout('monday', monday.getTime()),
    workout('sunday', currentSunday), workout('next', nextMonday),
  ], now)
  assert.equal(monday.getDay(), 1)
  assert.equal(monday.getHours(), 0)
  assert.equal(data.weeklyDone, 2)
  assert.equal(data.sessionsDelta, 1)
  assert.equal(data.days[0]?.workouts, 1)
  assert.equal(data.days[6]?.workouts, 1)
  assert.equal(data.weeklyVolume, 2_000)
  assert.equal(data.averageMinutes, 30)
  // An imported workout has no time and leaves the average alone.
  const imported = { ...workout('imported', monday.getTime() + 3_600_000), finishedAt: monday.getTime() + 3_600_000 }
  assert.equal(deriveHome([workout('monday', monday.getTime()), imported], now).averageMinutes, 30)
  assert.equal(data.recent.length, 4)
  assert.equal(getGreeting(new Date(2026, 8, 23, 5)), 'Good night')
})

test('validates owner/profile fields and converts only display volume', () => {
  assert.deepEqual(parseHomeProfile('owner', { userId: 'owner', displayName: '  Athlete ', weeklyGoal: 3, units: 'lbs' }), { displayName: 'Athlete', weeklyGoal: 3, units: 'lbs', activePlan: null, createdAt: 0 })
  const activePlan = { templateId: 'plan-a', dayId: 'day-2', setAt: 5 }
  assert.deepEqual(parseHomeProfile('owner', { displayName: 'A', weeklyGoal: 3, units: 'kg', activePlan }).activePlan, activePlan)
  // A malformed choice reads as none instead of breaking Home.
  assert.equal(parseHomeProfile('owner', { displayName: 'A', weeklyGoal: 3, units: 'kg', activePlan: { templateId: 'plan-a' } }).activePlan, null)
  assert.throws(() => parseHomeProfile('owner', { userId: 'foreign', displayName: 'Other', weeklyGoal: 3, units: 'kg' }))
  assert.throws(() => parseHomeProfile('owner', undefined))
  assert.throws(() => parseHomeProfile('owner', { displayName: 'A', weeklyGoal: 0, units: 'kg' }))
  const kg = deriveHome([workout('one', new Date(2026, 8, 23).getTime())], new Date(2026, 8, 23)).weeklyVolume
  assert.equal(kg, 1000)
  assert.notEqual(formatCompactVolume(kg, 'lbs'), formatCompactVolume(kg, 'kg'))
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

