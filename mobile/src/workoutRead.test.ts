import assert from 'node:assert/strict'
import test from 'node:test'
import type { WorkoutMutationState } from '../../src/shared/workoutMutation'
import { confirmWorkoutChange, forgetWorkoutChanges, workoutReader } from './workoutRead'

const prior = { userId: 'owner', startedAt: 1, finishedAt: 2, label: 'Before', materialized: true, exercises: [], templateId: 'plan' }
const edit: WorkoutMutationState = {
  status: 'available', baseline: 'a'.repeat(64), projection: 'ready',
  workout: { id: 'a', startedAt: 1, finishedAt: 2, label: 'After', materialized: true, exercises: [] },
  operation: { action: 'update', status: 'complete', revision: 3 },
}

test('a late read and local copies cannot replace a confirmed edit or restore a deleted workout', () => {
  const startedBefore = workoutReader('owner')
  confirmWorkoutChange('owner', 'a', edit)
  confirmWorkoutChange('owner', 'b', {
    status: 'gone', baseline: null, workout: null, projection: 'deleted',
    operation: { action: 'delete', status: 'committed', revision: 2 },
  })
  assert.equal(startedBefore('a', prior, false)?.label, 'After')
  const read = workoutReader('owner')
  assert.equal(read('a', prior, true)?.templateId, 'plan')
  assert.equal(read('a', prior, true)?.label, 'After')
  assert.equal(read('b', prior, true), null)
  assert.equal(read('c', prior, true)?.label, 'Before')
  assert.equal(workoutReader('other')('a', { ...prior, userId: 'other' }, true)?.label, 'Before')
  assert.throws(() => workoutReader('other')('a', prior, true), /owner/)
  const fresh = { ...prior, label: 'Newer on server' }
  assert.equal(read('a', fresh, false)?.label, fresh.label)
  assert.equal(workoutReader('owner')('a', fresh, true)?.label, fresh.label)
  forgetWorkoutChanges()
  assert.equal(workoutReader('owner')('b', prior, true)?.label, 'Before')
})

test('only a current receipt can override the native cache', () => {
  confirmWorkoutChange('owner', 'a', { ...edit, operation: null })
  assert.equal(workoutReader('owner')('a', prior, true)?.label, 'Before')
  confirmWorkoutChange('owner', 'a', edit)
  const older = { ...edit, workout: { ...edit.workout!, label: 'Older' } }
  confirmWorkoutChange('owner', 'a', { ...older, operation: { action: 'update', revision: 2, status: 'complete' } })
  confirmWorkoutChange('owner', 'a', { ...older, operation: { action: 'update', revision: 4, status: 'superseded' } })
  assert.equal(workoutReader('owner')('a', prior, true)?.label, 'After')
  forgetWorkoutChanges()
})
