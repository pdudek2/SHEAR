import type { ExerciseSource } from './session'
import { readGeneration, recallRead, rememberRead } from './scopedRead'
import type { BestSet, LaunchResult, WorkoutTemplate } from './workoutLaunch'
import type { LaunchState } from './workoutLaunchController'

type ReadBest = (uid: string, id: string, source: ExerciseSource, onUnlogged: () => void) => Promise<BestSet | null>

const planKey = (uid: string) => `start-plan:${uid}`
const unloggedKey = (uid: string, id: string, source: ExerciseSource) => `unlogged:${uid}:${source}:${id}`

// Keeps what a plan start confirmed with the server for the first look at the session it starts: the plan, and which
// exercises were never logged. It keeps no last session: the start orders them by startedAt, the session by finishedAt.
export function createStartFacts(uid: string, readTemplate: (uid: string, id: string) => Promise<WorkoutTemplate | null>, readBest: ReadBest) {
  let starting = false
  let since = 0
  let plan: WorkoutTemplate | null = null
  let unlogged = new Set<string>()
  return {
    // The launch reports 'starting' again once its attempt is saved; only the first one begins a new start.
    follow(status: LaunchState['status']) {
      if (status === 'starting' && !starting) { since = readGeneration(); plan = null; unlogged = new Set() }
      starting = status === 'starting'
    },
    readTemplate: async (owner: string, id: string) => (plan = await readTemplate(owner, id)),
    readBest: (owner: string, id: string, source: ExerciseSource) => readBest(owner, id, source, () => { unlogged.add(unloggedKey(owner, id, source)) }),
    keep({ kind, session: { sessionId } }: LaunchResult) {
      if (kind !== 'started') return
      if (plan) rememberRead(planKey(uid), { data: { sessionId, plan }, fromCache: false }, since)
      for (const key of unlogged) rememberRead(key, { data: sessionId, fromCache: false }, since)
    },
  }
}

export function markLogged(uid: string, id: string, source: ExerciseSource) {
  const key = unloggedKey(uid, id, source)
  if (recallRead(key)) rememberRead(key, { data: null, fromCache: false }, readGeneration())
}

export function startPlan(uid: string, sessionId: string): WorkoutTemplate | null {
  const kept = recallRead<{ sessionId: string; plan: WorkoutTemplate }>(planKey(uid))?.data
  return kept?.sessionId === sessionId ? kept.plan : null
}

export const unloggedAtStart = (uid: string, sessionId: string, { exerciseId, exerciseSource }: { exerciseId: string; exerciseSource: ExerciseSource }) => (
  recallRead<string | null>(unloggedKey(uid, exerciseId, exerciseSource))?.data === sessionId
)
