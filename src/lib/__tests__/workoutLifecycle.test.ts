import { describe, expect, it, vi } from 'vitest'
import type { ActiveWorkout } from '../../store/workoutStore'
import { WorkoutClosureError } from '../workoutClosureService'
import {
  discardStaleSessionLifecycle,
  discardWorkoutLifecycle,
  finishWorkoutLifecycle,
} from '../workoutLifecycle'

const session: ActiveWorkout = {
  sessionId: 'session-1',
  startedAt: 100,
  exercises: [{
    exerciseId: 'bench-press',
    exerciseSource: 'global',
    name: 'Bench Press',
    sets: [{ weight: '80', reps: '5', done: true }],
  }],
}

describe('finishWorkoutLifecycle', () => {
  it('clears only after confirmed success', async () => {
    const order: string[] = []

    const result = await finishWorkoutLifecycle({
      request: vi.fn(async () => {
        order.push('request')
        return { workoutId: 'session-1', status: 'materialized' as const }
      }),
      clearConfirmed: vi.fn(async () => { order.push('confirmed-clear') }),
    })

    expect(result).toEqual({ workoutId: 'session-1', status: 'materialized' })
    expect(order).toEqual(['request', 'confirmed-clear'])
  })

  it('returns closure_unconfirmed and keeps the intent and session on ambiguous failure', async () => {
    const order: string[] = []
    const clearConfirmed = vi.fn()

    const result = await finishWorkoutLifecycle({
      request: vi.fn(async () => {
        order.push('request-fails')
        throw new WorkoutClosureError('ambiguous', 'No acknowledgement')
      }),
      clearConfirmed,
    })

    expect(result.status).toBe('closure_unconfirmed')
    expect(order).toEqual(['request-fails'])
    expect(clearConfirmed).not.toHaveBeenCalled()
  })
})

describe('discardWorkoutLifecycle', () => {
  it('uses the same request-confirmed-clear ordering', async () => {
    const order: string[] = []

    const result = await discardWorkoutLifecycle({
      session,
      sessionRevision: 'revision-1',
      request: vi.fn(async () => { order.push('request'); return { status: 'discarded' as const } }),
      clearConfirmed: vi.fn(async () => { order.push('confirmed-clear') }),
    })

    expect(result).toEqual({ status: 'discarded' })
    expect(order).toEqual(['request', 'confirmed-clear'])
  })
})

describe('discardStaleSessionLifecycle', () => {
  it('creates and persists a replacement only after confirmed discard', async () => {
    const order: string[] = []
    const replacement = { sessionId: 'session-2', startedAt: 200, exercises: [] }

    const result = await discardStaleSessionLifecycle({
      session,
      sessionRevision: 'revision-stale',
      request: vi.fn(async () => { order.push('request-confirmed'); return { status: 'discarded' as const } }),
      clearConfirmed: vi.fn(async () => { order.push('confirmed-clear') }),
      startReplacement: vi.fn(() => { order.push('start-replacement'); return replacement }),
      persistReplacement: vi.fn(async () => { order.push('persist-replacement') }),
    })

    expect(result).toEqual({ status: 'discarded', replacement })
    expect(order).toEqual([
      'request-confirmed',
      'confirmed-clear',
      'start-replacement',
      'persist-replacement',
    ])
  })

  it('does not create a replacement after an ambiguous discard', async () => {
    const startReplacement = vi.fn()

    const result = await discardStaleSessionLifecycle({
      session,
      sessionRevision: 'revision-stale',
      request: vi.fn().mockRejectedValue(new WorkoutClosureError('ambiguous', 'No acknowledgement')),
      clearConfirmed: vi.fn(),
      startReplacement,
      persistReplacement: vi.fn(),
    })

    expect(result).toMatchObject({ status: 'closure_unconfirmed', replacement: null })
    expect(startReplacement).not.toHaveBeenCalled()
  })
})
