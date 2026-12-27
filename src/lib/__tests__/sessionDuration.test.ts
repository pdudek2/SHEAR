import { describe, expect, it } from 'vitest'
import {
  MAX_ACTIVE_SESSION_AGE_MS,
  formatWorkoutDuration,
  getCappedWorkoutFinishedAt,
  getStaleSessionAgeLabel,
  isActiveSessionStale,
  refreshStaleActiveSession,
  sessionVisit,
} from '../sessionDuration'
import type { ActiveWorkout } from '../../store/workoutStore'

function session(startedAt: number): ActiveWorkout {
  return {
    sessionId: 'session-1',
    startedAt,
    templateId: null,
    label: 'Push',
    exercises: [{
      exerciseId: 'bench-press',
      exerciseSource: 'global',
      name: 'Bench Press',
      sets: [{ weight: '80', reps: '5', done: false }],
    }],
  }
}

describe('sessionDuration', () => {
  it('writes durations as minutes, then hours and minutes', () => {
    expect(formatWorkoutDuration(0, 52 * 60_000)).toBe('52 min')
    expect(formatWorkoutDuration(0, 70 * 60_000)).toBe('1 h 10 min')
    expect(formatWorkoutDuration(0, 120 * 60_000)).toBe('2 h')
  })

  it('marks active sessions older than the max age as stale', () => {
    const now = 1_000_000
    const staleStartedAt = now - MAX_ACTIVE_SESSION_AGE_MS - 1
    const freshStartedAt = now - MAX_ACTIVE_SESSION_AGE_MS + 1

    expect(isActiveSessionStale(session(staleStartedAt), now)).toBe(true)
    expect(isActiveSessionStale(session(freshStartedAt), now)).toBe(false)
  })

  it('only rechecks the age of an open workout on return or a change of start', () => {
    const first = session(1_000)
    const boundary = first.startedAt + MAX_ACTIVE_SESSION_AGE_MS
    const visit = sessionVisit(null, first, boundary)
    expect(visit?.stale).toBe(false)
    expect(sessionVisit(visit, { ...first }, boundary + 1)?.stale).toBe(false)
    const returned = sessionVisit(null, first, boundary + 1)
    expect(returned?.stale).toBe(true)
    expect(sessionVisit(returned, { ...first, startedAt: boundary }, boundary + 1)?.stale).toBe(false)
    expect(sessionVisit(visit, { ...first, sessionId: 'other' }, boundary + 1)?.stale).toBe(true)
    expect(sessionVisit(visit, null, boundary + 1)).toBeNull()
  })

  it('refreshes stale sessions without losing entered exercises', () => {
    const original = session(100)
    const refreshed = refreshStaleActiveSession(original, 500)

    expect(refreshed.startedAt).toBe(500)
    expect(refreshed.sessionId).toBe('session-1')
    expect(refreshed.exercises).toEqual(original.exercises)
    expect(refreshed.label).toBe('Push')
  })

  it('caps saved workout duration to the max active session age', () => {
    const startedAt = 100
    const now = startedAt + MAX_ACTIVE_SESSION_AGE_MS + 60_000

    expect(getCappedWorkoutFinishedAt(startedAt, now)).toBe(startedAt + MAX_ACTIVE_SESSION_AGE_MS)
  })

  it('keeps normal workout finish time unchanged', () => {
    const startedAt = 100
    const now = startedAt + 45 * 60_000

    expect(getCappedWorkoutFinishedAt(startedAt, now)).toBe(now)
  })

  it('never finishes before a start recorded by a device clock that runs ahead', () => {
    expect(getCappedWorkoutFinishedAt(500_000, 380_000)).toBe(500_000)
  })

  it('formats stale session age for the confirm dialog', () => {
    const now = 3 * 86_400_000 + 2 * 60 * 60_000

    expect(getStaleSessionAgeLabel(0, now)).toBe('3 days')
  })
})
