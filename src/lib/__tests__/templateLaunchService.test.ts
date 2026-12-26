import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../exerciseDetailService', () => ({ getExerciseSessions: vi.fn() }))
vi.mock('../activeSessionBackup', () => ({ writeActiveSessionBackup: vi.fn() }))
vi.mock('../activeSessionService', () => ({
  loadActiveSessionFromServer: vi.fn(),
  persistTemplateLaunchSession: vi.fn(),
  saveActiveSession: vi.fn(),
}))
vi.mock('../workoutClosureService', () => ({ discardWorkoutSession: vi.fn() }))

import { writeActiveSessionBackup } from '../activeSessionBackup'
import { loadActiveSessionFromServer, persistTemplateLaunchSession, saveActiveSession } from '../activeSessionService'
import { discardWorkoutSession } from '../workoutClosureService'
import { getExerciseSessions } from '../exerciseDetailService'
import { createPersistedTemplateWorkout } from '../templateLaunchService'
import type { WorkoutTemplate } from '../templateService'

function templateWithDuplicateExercise(): WorkoutTemplate {
  const exercise = {
    exerciseId: 'incline-bench-press',
    exerciseSource: 'global' as const,
    name: 'Incline Bench Press',
    sets: 3,
    targetReps: 8,
    targetWeight: 30,
  }
  return {
    id: 'template-1',
    userId: 'user-1',
    name: 'Upper',
    createdAt: 1,
    updatedAt: 2,
    days: [{ name: 'Day 1', exercises: [exercise, { ...exercise }] }],
  }
}

function templateWithTargets(): WorkoutTemplate {
  return {
    id: 'template-2',
    userId: 'user-1',
    name: 'Lower',
    createdAt: 1,
    updatedAt: 2,
    days: [{
      name: 'Day 1',
      exercises: [{
        exerciseId: 'squat',
        exerciseSource: 'global',
        name: 'Squat',
        sets: 3,
        targetReps: 5,
        targetWeight: 100,
      }],
    }],
  }
}

describe('createPersistedTemplateWorkout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(saveActiveSession).mockResolvedValue({ sessionRevision: 'session-revision' })
    vi.mocked(persistTemplateLaunchSession).mockResolvedValue('launch-revision')
    vi.mocked(getExerciseSessions).mockResolvedValue([])
  })

  it('loads each unique exercise once and persists history-backed values', async () => {
    vi.mocked(getExerciseSessions).mockResolvedValue([{
      id: 'session-1',
      workoutId: 'workout-1',
      startedAt: 10,
      label: 'Upper',
      totalSets: 3,
      totalReps: 18,
      totalVolume: 765,
      bestSetWeight: 42.5,
      bestSetReps: 6,
      sets: [{ weight: 42.5, reps: 6 }],
    }])

    const workout = await createPersistedTemplateWorkout(
      'user-1',
      templateWithDuplicateExercise(),
      0,
      false,
    )

    expect(getExerciseSessions).toHaveBeenCalledTimes(1)
    expect(getExerciseSessions).toHaveBeenCalledWith('user-1', 'incline-bench-press', 'global', 1)
    expect(workout.exercises[0].sets[0]).toEqual({ weight: '42.5', reps: '8', done: false })
    expect(persistTemplateLaunchSession).toHaveBeenCalledWith('user-1', workout, false)
    expect(saveActiveSession).not.toHaveBeenCalled()
    expect(writeActiveSessionBackup).toHaveBeenCalledWith('user-1', workout, {
      baseRevision: 'launch-revision',
      unsynced: false,
    })
  })

  it('falls back to template targets and closes the replaced session before writing the new one', async () => {
    vi.mocked(getExerciseSessions).mockRejectedValue(new Error('history unavailable'))
    vi.mocked(loadActiveSessionFromServer).mockResolvedValue({
      session: { sessionId: 'replaced-session', startedAt: 1, exercises: [] },
      sessionRevision: 'revision-1',
    })

    const workout = await createPersistedTemplateWorkout('user-1', templateWithTargets(), 0, true)

    expect(workout.exercises[0].sets[0]).toEqual({ weight: '100', reps: '5', done: false })
    expect(discardWorkoutSession).toHaveBeenCalledWith('replaced-session', 'revision-1')
    expect(vi.mocked(discardWorkoutSession).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(persistTemplateLaunchSession).mock.invocationCallOrder[0])
    expect(persistTemplateLaunchSession).toHaveBeenCalledWith('user-1', workout, true)
  })

  it('does not write the new session when the replaced one cannot be closed', async () => {
    vi.mocked(loadActiveSessionFromServer).mockResolvedValue({
      session: { sessionId: 'finished-elsewhere', startedAt: 1, exercises: [] },
      sessionRevision: 'revision-1',
    })
    vi.mocked(discardWorkoutSession).mockRejectedValueOnce(new Error('closure conflict'))

    await expect(createPersistedTemplateWorkout('user-1', templateWithTargets(), 0, true)).rejects.toThrow('closure conflict')
    expect(persistTemplateLaunchSession).not.toHaveBeenCalled()
  })

  it('preserves a user exercise source through template launch', async () => {
    const template = templateWithTargets()
    template.days[0].exercises[0] = {
      ...template.days[0].exercises[0],
      exerciseId: 'custom-squat',
      exerciseSource: 'user',
    }

    const workout = await createPersistedTemplateWorkout('user-1', template, 0, false)

    expect(getExerciseSessions).toHaveBeenCalledWith('user-1', 'custom-squat', 'user', 1)
    expect(workout.exercises[0].exerciseSource).toBe('user')
    expect(persistTemplateLaunchSession).toHaveBeenCalledWith('user-1', workout, false)
  })

  it('persists the recommended set count and weight', async () => {
    vi.mocked(getExerciseSessions).mockResolvedValue([{
      id: 'session-1',
      workoutId: 'workout-1',
      startedAt: 10,
      label: 'Lower',
      totalSets: 3,
      totalReps: 15,
      totalVolume: 1_500,
      bestSetWeight: 100,
      bestSetReps: 5,
      sets: [{ weight: 100, reps: 5 }],
    }])
    const overrides = { items: [{ dayExerciseIndex: 0, sets: 2, weight: 102.5, reps: 5 }] }

    const workout = await createPersistedTemplateWorkout(
      'user-1',
      templateWithTargets(),
      0,
      false,
      overrides,
    )

    expect(workout.exercises[0].sets).toEqual([
      { weight: '102.5', reps: '5', done: false },
      { weight: '102.5', reps: '5', done: false },
    ])
    expect(persistTemplateLaunchSession).toHaveBeenCalledWith('user-1', workout, false)
  })

  it('rejects without returning a workout when persistence fails', async () => {
    vi.mocked(persistTemplateLaunchSession).mockRejectedValue(new Error('write failed'))

    await expect(
      createPersistedTemplateWorkout('user-1', templateWithTargets(), 0, false),
    ).rejects.toThrow('write failed')
  })
})
