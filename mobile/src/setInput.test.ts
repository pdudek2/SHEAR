import assert from 'node:assert/strict'
import test from 'node:test'

import {
  reconcileSetInputSubmissions,
  setInputToStoredValue,
  storedValueToSetInput,
} from './setInput'

test('keeps newer focused text while older local submissions are published', () => {
  const first = setInputToStoredValue('1', 'weight', 'lbs')
  const second = setInputToStoredValue('12', 'weight', 'lbs')

  const olderAcknowledgement = reconcileSetInputSubmissions([first, second], first)
  assert.equal(olderAcknowledgement.keepText, true)
  assert.deepEqual(olderAcknowledgement.pending, [second])

  const latestAcknowledgement = reconcileSetInputSubmissions(olderAcknowledgement.pending, second)
  assert.equal(latestAcknowledgement.keepText, true)
  assert.deepEqual(latestAcknowledgement.pending, [])
})

test('treats a value outside the local submission sequence as an external adjustment', () => {
  const reconciliation = reconcileSetInputSubmissions(['10', '20'], '22.5')
  assert.equal(reconciliation.keepText, false)
  assert.deepEqual(reconciliation.pending, [])
})

test('does not parse a numeric prefix from malformed pounds input', () => {
  assert.equal(setInputToStoredValue('12abc', 'weight', 'lbs'), '12abc')
  assert.equal(storedValueToSetInput('12abc', 'weight', 'lbs'), '12abc')
  const stored = setInputToStoredValue('143,3', 'weight', 'lbs')
  assert.equal(storedValueToSetInput(stored, 'weight', 'lbs'), '143.3')
})

// Rejection must reconcile even when the stored prop remains unchanged.
test('rejected input keeps the text being typed until its edit ends, then returns to the stored value', () => {
  const typed = reconcileSetInputSubmissions(['7'], '65', true, true)
  assert.deepEqual(typed, { pending: ['7'], keepText: true })
  assert.deepEqual(reconcileSetInputSubmissions([...typed.pending, '70'], '70', false, true), { pending: [], keepText: true })
  assert.deepEqual(reconcileSetInputSubmissions(typed.pending, '65', false, true), { pending: [], keepText: false })
  assert.deepEqual(reconcileSetInputSubmissions(['7', '70'], '7', true, true), { pending: ['70'], keepText: true })
  assert.deepEqual(reconcileSetInputSubmissions(['7', '70'], '7', true), { pending: [], keepText: false })
  // Nothing typed is outstanding when a refused step belongs to the same field.
  assert.deepEqual(reconcileSetInputSubmissions([], '70', true, true), { pending: [], keepText: false })
})
