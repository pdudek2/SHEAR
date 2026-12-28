import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'
import { useWorkoutStore, type ActiveWorkout } from '../store/workoutStore'
import { clearActiveSessionBackup, readActiveSessionBackupRecord, writeActiveSessionBackup } from './activeSessionBackup'
import { confirmedSessionRevision, sameBackup } from './activeSessionSaveQueue'
import { ActiveSessionConflictError, claimActiveSession, loadActiveSessionFromServer, type ClaimedActiveSession } from './activeSessionService'
import { discardWorkoutSession, WorkoutClosureError } from './workoutClosureService'
import { clearWorkoutClosureIntent, readWorkoutClosureIntent, writeWorkoutClosureIntent } from './workoutClosureIntent'
import { getExerciseSessions, type ExerciseSession } from './exerciseDetailService'
import { auth } from './firebase'
import {
  buildActiveWorkoutFromTemplate,
  templateExerciseKey,
  type TemplateExerciseHistoryMap,
  type TemplateLaunch,
  type WorkoutTemplate,
} from './templateService'

export class TemplateRecoveryError extends Error {
  constructor(message = 'Open your workout and resolve the previous request first.') {
    super(message)
    this.name = 'TemplateRecoveryError'
  }
}

// Null means the exercise was never logged; one that could not be read is missing.
type LastSessions = Map<string, ExerciseSession | null>

export interface TemplateWorkoutCandidate {
  workout: ActiveWorkout
  launch?: TemplateLaunch
  lastSessions: { epoch: number; entries: LastSessions }
}

export class TemplateLaunchConflictError extends Error {
  readonly current: ClaimedActiveSession

  constructor(current: ClaimedActiveSession) {
    super('A workout is already active.')
    this.name = 'TemplateLaunchConflictError'
    this.current = current
  }
}

export async function templateReplacementTarget(uid: string, sessionId: string): Promise<ClaimedActiveSession> {
  const backup = readActiveSessionBackupRecord(uid)
  const local = backup?.session.sessionId === sessionId ? backup : null
  if (local && (!local.unsynced || !local.unanswered?.length)) {
    return { session: local.session, sessionRevision: local.baseRevision }
  }

  const { session, sessionRevision } = await loadActiveSessionFromServer(uid)
  if (session?.sessionId !== sessionId) throw new ActiveSessionConflictError()
  // Only a save attempted by this draft can advance its revision before the user confirms.
  if (local && sessionRevision !== local.baseRevision && !(sessionRevision && local.unanswered?.includes(sessionRevision))) {
    throw new ActiveSessionConflictError()
  }
  return { session: local?.session ?? session, sessionRevision }
}

async function readLastSessions(uid: string, template: WorkoutTemplate, dayIndex: number): Promise<LastSessions> {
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
      return [templateExerciseKey(exercise.exerciseId, exercise.exerciseSource), last ?? null] as const
    } catch {
      return null
    }
  }))

  return new Map(entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null))
}

function startHistory(sessions: LastSessions): TemplateExerciseHistoryMap {
  return new Map([...sessions].flatMap(([key, last]) => (
    last && last.bestSetWeight > 0 ? [[key, { bestSetWeight: last.bestSetWeight, bestSetReps: last.bestSetReps }] as const] : []
  )))
}

export async function loadTemplateExerciseHistory(
  uid: string,
  template: WorkoutTemplate,
  dayIndex: number,
): Promise<TemplateExerciseHistoryMap> {
  return startHistory(await readLastSessions(uid, template, dayIndex))
}

export async function prepareTemplateWorkout(
  uid: string,
  template: WorkoutTemplate,
  dayIndex: number,
  launch?: TemplateLaunch,
  previous?: TemplateWorkoutCandidate,
): Promise<TemplateWorkoutCandidate> {
  if (previous && JSON.stringify(previous.launch) === JSON.stringify(launch)) return previous
  const epoch = useDashboardStore.getState().resultsEpoch
  const entries = await readLastSessions(uid, template, dayIndex)
  const workout = buildActiveWorkoutFromTemplate(template, dayIndex, startHistory(entries), launch)
  // Today can recalculate the time left, but an unanswered claim may already have started this session.
  if (previous) workout.sessionId = previous.workout.sessionId
  return { workout, launch, lastSessions: { epoch, entries } }
}

function pendingClosure(uid: string) {
  try {
    return readWorkoutClosureIntent(uid)
  } catch {
    throw new TemplateRecoveryError('Could not read the previous workout request. Check site storage and try again.')
  }
}

async function discardForReplacement(uid: string, replaces: ClaimedActiveSession) {
  const { session, sessionRevision } = replaces
  const backup = readActiveSessionBackupRecord(uid)
  // Another tab can log a set during the dialog before the server revision changes.
  if (backup?.displaced || (backup?.unsynced && JSON.stringify(backup.session) !== JSON.stringify(session))) {
    throw new ActiveSessionConflictError()
  }
  const previous = pendingClosure(uid)
  const intent = previous ?? {
    action: 'discard' as const, session, discardRevision: sessionRevision, createdAt: Date.now(), afterDiscard: 'train' as const,
  }
  if (intent.action !== 'discard' || intent.session.sessionId !== session.sessionId
    || (intent.discardRevision ?? null) !== sessionRevision) {
    throw new TemplateRecoveryError()
  }
  if (!previous) {
    try {
      writeWorkoutClosureIntent(uid, intent)
    } catch {
      throw new TemplateRecoveryError('Could not save the workout request. Check site storage and try again.')
    }
  }
  try {
    await discardWorkoutSession(session.sessionId, sessionRevision)
  } catch (error) {
    if (error instanceof WorkoutClosureError && error.kind === 'definitive') {
      clearWorkoutClosureIntent(uid, intent)
    }
    throw error
  }
  const latest = readActiveSessionBackupRecord(uid)
  if (latest?.session.sessionId === session.sessionId && sameBackup(backup, latest)) clearActiveSessionBackup(uid, session.sessionId)
  clearWorkoutClosureIntent(uid, intent)
}

function launchBackup(uid: string, sessionId: string) {
  const backup = readActiveSessionBackupRecord(uid)
  if (backup?.displaced || (backup?.unsynced && backup.session.sessionId !== sessionId)) throw new ActiveSessionConflictError()
  return backup
}

const pendingPlans = new Map<string, () => void>()

export function beginTemplateLaunch(uid: string, replaces: ClaimedActiveSession | null) {
  pendingPlans.get(uid)?.()
  const release = () => {
    if (pendingPlans.get(uid) !== release) return
    pendingPlans.delete(uid)
    stopWatchingSession()
    stopWatchingAccount()
  }
  pendingPlans.set(uid, release)
  const stopWatchingAccount = useAuthStore.subscribe(({ user }) => {
    if (user?.uid !== uid) release()
  })
  // Another workout can come and go during preparation or between transaction attempts.
  const stopWatchingSession = useWorkoutStore.subscribe(({ active, displaced }, previous) => {
    const prior = previous.active?.sessionId
    if (displaced || (prior && prior !== active?.sessionId && prior !== replaces?.session.sessionId)) release()
  })

  function isCurrent(observedSessionId?: string | null) {
    if (pendingPlans.get(uid) !== release || auth.currentUser?.uid !== uid) return false
    const { active, displaced } = useWorkoutStore.getState()
    return !displaced && (observedSessionId === undefined || !active
      || active.sessionId === replaces?.session.sessionId || active.sessionId === observedSessionId)
  }

  function assertCurrent(observedSessionId?: string | null) {
    if (!isCurrent(observedSessionId)) throw new ActiveSessionConflictError()
  }

  async function persist(candidate: ActiveWorkout): Promise<ActiveWorkout> {
    assertCurrent(replaces ? candidate.sessionId : undefined)
    if (replaces && useWorkoutStore.getState().active?.sessionId !== candidate.sessionId) {
      await discardForReplacement(uid, replaces)
    }
    if (pendingClosure(uid)) throw new TemplateRecoveryError()
    const before = launchBackup(uid, candidate.sessionId)
    const activeBefore = useWorkoutStore.getState().active

    const { session, sessionRevision } = await claimActiveSession(uid, candidate, isCurrent)
    assertCurrent(session.sessionId)
    if (session.sessionId !== candidate.sessionId) {
      throw new TemplateLaunchConflictError({ session, sessionRevision })
    }
    // The listener can confirm a later edit before the original transaction answers.
    const backup = launchBackup(uid, session.sessionId)
    if (backup && (backup.unsynced || !sameBackup(before, backup))) {
      if (backup.session.sessionId !== session.sessionId) throw new ActiveSessionConflictError()
      return backup.session
    }
    const active = useWorkoutStore.getState().active
    const newer = active && active !== activeBefore && active.sessionId === session.sessionId
      && confirmedSessionRevision(uid, active, backup)
    if (newer) {
      writeActiveSessionBackup(uid, active, { baseRevision: newer, unsynced: false })
      return active
    }
    writeActiveSessionBackup(uid, session, { baseRevision: sessionRevision, unsynced: false })
    return session
  }

  return { persist, release, assertCurrent }
}
