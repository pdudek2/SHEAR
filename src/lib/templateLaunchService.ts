import type { ActiveWorkout } from '../store/workoutStore'
import { readActiveSessionBackupRecord, writeActiveSessionBackup } from './activeSessionBackup'
import { ActiveSessionConflictError, claimActiveSession, loadActiveSessionFromServer } from './activeSessionService'
import { discardWorkoutSession } from './workoutClosureService'
import { getExerciseSessions } from './exerciseDetailService'
import {
  buildActiveWorkoutFromTemplate,
  templateExerciseKey,
  type TemplateExerciseHistoryMap,
  type TemplateLaunch,
  type WorkoutTemplate,
} from './templateService'

export interface SessionVersion {
  sessionId: string
  sessionRevision: string | null
}

export interface TemplateWorkoutCandidate {
  workout: ActiveWorkout
  launch?: TemplateLaunch
}

export class TemplateLaunchConflictError extends Error {
  readonly current: SessionVersion

  constructor(current: SessionVersion) {
    super('A workout is already active.')
    this.name = 'TemplateLaunchConflictError'
    this.current = current
  }
}

export async function templateReplacementTarget(uid: string, sessionId: string): Promise<SessionVersion> {
  const backup = readActiveSessionBackupRecord(uid)
  if (backup?.session.sessionId === sessionId) return { sessionId, sessionRevision: backup.baseRevision }

  const current = await loadActiveSessionFromServer(uid)
  if (current.session?.sessionId !== sessionId) throw new ActiveSessionConflictError()
  return { sessionId, sessionRevision: current.sessionRevision }
}

export async function loadTemplateExerciseHistory(
  uid: string,
  template: WorkoutTemplate,
  dayIndex: number,
): Promise<TemplateExerciseHistoryMap> {
  const day = template.days[dayIndex] ?? template.days[0]
  const exercises = day?.exercises ?? []
  const uniqueExercises = Array.from(
    new Map(exercises.map((exercise) => [
      templateExerciseKey(exercise.exerciseId, exercise.exerciseSource),
      exercise,
    ])).values(),
  )

  const entries = await Promise.all(uniqueExercises.map(async (exercise) => {
    try {
      const [last] = await getExerciseSessions(
        uid,
        exercise.exerciseId,
        exercise.exerciseSource,
        1,
      )
      if (!last || last.bestSetWeight <= 0) return null
      return [
        templateExerciseKey(exercise.exerciseId, exercise.exerciseSource),
        { bestSetWeight: last.bestSetWeight, bestSetReps: last.bestSetReps },
      ] as const
    } catch {
      return null
    }
  }))

  return new Map(entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null))
}

export async function prepareTemplateWorkout(
  uid: string,
  template: WorkoutTemplate,
  dayIndex: number,
  launch?: TemplateLaunch,
  previous?: TemplateWorkoutCandidate,
): Promise<TemplateWorkoutCandidate> {
  if (previous && JSON.stringify(previous.launch) === JSON.stringify(launch)) return previous
  const history = await loadTemplateExerciseHistory(uid, template, dayIndex)
  const workout = buildActiveWorkoutFromTemplate(template, dayIndex, history, launch)
  // Today can recalculate the time left, but an unanswered claim may already have started this session.
  if (previous) workout.sessionId = previous.workout.sessionId
  return { workout, launch }
}

export async function createPersistedTemplateWorkout(
  uid: string,
  candidate: ActiveWorkout,
  replaces: SessionVersion | null,
): Promise<ActiveWorkout> {
  if (replaces) await discardWorkoutSession(replaces.sessionId, replaces.sessionRevision)

  const { session, sessionRevision } = await claimActiveSession(uid, candidate)
  if (session.sessionId !== candidate.sessionId) {
    throw new TemplateLaunchConflictError({ sessionId: session.sessionId, sessionRevision })
  }
  // A retry can find the original launch with later edits from another tab or device.
  const backup = readActiveSessionBackupRecord(uid)
  if (backup?.unsynced && backup.session.sessionId === session.sessionId) return backup.session
  writeActiveSessionBackup(uid, session, { baseRevision: sessionRevision, unsynced: false })
  return session
}
