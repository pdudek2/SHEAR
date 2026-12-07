import assert from 'node:assert/strict'
import test from 'node:test'

import { pickBudget } from '../../src/shared/sessionCut'
import { offeredPick, spendChoice, trainCutRowHeight, trainNameSize, trainRowHeight, weightsKey } from './trainFit'

test('rows grow when the day is short and shrink to 48 px before the list scrolls', () => {
  assert.equal(trainRowHeight(3, 3, null), 64)
  assert.equal(trainRowHeight(5, 5, null), 64)
  assert.equal(Math.round(trainRowHeight(6, 6, null)), 59)
  assert.equal(trainRowHeight(8, 8, null), 48)
  assert.equal(trainRowHeight(12, 12, null), 48)
  // A 360x780 phone leaves about 280 px for five rows.
  assert.equal(trainRowHeight(5, 5, 280), 56)
  assert.equal(trainRowHeight(5, 5, 400), 64)
  assert.equal(trainRowHeight(5, 5, 100), 48)
  assert.equal(trainRowHeight(5, 5, -40), 48)
  // Cut rows count toward the size, not toward the rows that share the space.
  assert.equal(trainRowHeight(8, 6, 600), 48)
  assert.equal(trainRowHeight(6, 0, 300), trainRowHeight(6, 0, null))
  // Struck rows keep 44 px while the screen has room and give way to 38 px once the kept rows are at 48 px.
  assert.equal(trainCutRowHeight(5, 2, null), 44)
  assert.equal(trainCutRowHeight(5, 2, 338), 44)
  assert.equal(trainCutRowHeight(5, 2, 330), 40)
  assert.equal(trainCutRowHeight(5, 2, 300), 38)
  assert.deepEqual([4, 5, 6, 7, 8, 9].map(trainNameSize), [19, 19, 18, 17, 16, 16])
})

test('a minutes pick the day no longer offers is Usual, a finish time stays and is measured from now', () => {
  const half = { kind: 'left', min: 30 } as const
  assert.equal(offeredPick(half, 54 * 60), half)
  assert.equal(offeredPick(half, 28 * 60), null)
  assert.equal(offeredPick(half, 30 * 60), null)
  assert.equal(offeredPick(null, 28 * 60), null)
  const noon = new Date(2026, 11, 7, 12).getTime()
  const by = { kind: 'clock', at: noon + 30 * 60_000 } as const
  assert.equal(offeredPick(by, 10 * 60), by)
  assert.equal(pickBudget(by, noon), 30)
  assert.equal(pickBudget(by, noon + 15 * 60_000), 15)
  assert.equal(pickBudget(by, noon + 45 * 60_000), 1)
})

test('the weights of a plan day read again stay, and go once the day, its exercises or the saved workouts change', () => {
  const day = [{ exerciseSource: 'global', exerciseId: 'squat', sets: 3 }, { exerciseSource: 'user', exerciseId: 'own', sets: 2 }]
  const key = weightsKey('u1', 'plan', 0, day, 4)
  assert.equal(weightsKey('u1', 'plan', 0, day.map((exercise) => ({ ...exercise, sets: 5 })), 4), key)
  assert.notEqual(weightsKey('u1', 'plan', 1, day, 4), key)
  assert.notEqual(weightsKey('u1', 'plan', 0, [day[1]!, day[0]!], 4), key)
  assert.notEqual(weightsKey('u1', 'plan', 0, [{ ...day[0]!, exerciseSource: 'user' }, day[1]!], 4), key)
  assert.notEqual(weightsKey('u1', 'plan', 0, day, 5), key)
})

test('a started workout spends the time chosen, which Train drops only once it shows again', () => {
  const choice = { pick: { kind: 'left', min: 15 } as const, spent: false }
  assert.equal(spendChoice(null, true, true), null)
  assert.equal(spendChoice(choice, false, true), choice)
  // Started from Train: the held layout keeps it until Train shows again, also after the workout ended.
  const spent = spendChoice(choice, true, false)
  assert.deepEqual(spent, { ...choice, spent: true })
  assert.equal(spendChoice(spent, true, false), spent)
  assert.equal(spendChoice(spent, false, false), spent)
  assert.equal(spendChoice(spent, false, true), null)
  // Started on another device while Train is on screen.
  assert.equal(spendChoice(choice, true, true), null)
})
