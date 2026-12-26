import type { ProgressionSession } from '../../src/shared/progression'
import { setReference } from '../../src/shared/workoutDisplay'
import type { Units } from './session'
import type { TemplateExercise } from './workoutLaunch'

export type ReadResult<T> = { data: T; fromCache: boolean }
export type ReadState<T> = { status: 'loading' } | { status: 'error' } | ({ status: 'ready' } & ReadResult<T>)

// The last result of each read that opts in, by a key that holds the uid, so a screen opened again shows it at once
// and refreshes behind it. A write that changes what these reads show forgets them all.
const memory = new Map<string, ReadResult<unknown>>()
let generation = 0
export function forgetReads() {
  memory.clear()
  generation += 1
}
export function recallRead<T>(remember: string | undefined): ReadResult<T> | undefined {
  return remember === undefined ? undefined : memory.get(remember) as ReadResult<T> | undefined
}
export function rememberRead(remember: string, result: ReadResult<unknown>, since: number) {
  if (since === generation) memory.set(remember, result)
}
export const readGeneration = () => generation

// A disposed request cannot publish data to a different account or exercise.
export function startRead<T>(load: () => Promise<ReadResult<T>>, publish: (state: ReadState<T>) => void, remember?: string) {
  let active = true
  const last = recallRead<T>(remember)
  const since = generation
  publish(last ? { status: 'ready', ...last } : { status: 'loading' })
  void Promise.resolve().then(load).then(
    (result) => {
      if (!active) return
      // A read that was running when the memory was forgotten may hold data from before the write.
      if (remember !== undefined) rememberRead(remember, result, since)
      publish({ status: 'ready', ...result })
    },
    // A failed refresh keeps the remembered data, marked as not confirmed by the server.
    () => { if (active) publish(last ? { status: 'ready', ...last, fromCache: true } : { status: 'error' }) },
  )
  return () => { active = false }
}

export function readStateForKey<T>(key: string, stored: { key: string; state: ReadState<T> } | null, remember?: string): ReadState<T> {
  if (stored?.key === key) return stored.state
  const last = recallRead<T>(remember)
  return last ? { status: 'ready', ...last } : { status: 'loading' }
}

export type PreviousSet = { weight: number; reps: number }
// startedAt names the day in Last, as History and web do; finishedAt orders progression.
export type ExerciseHistory = { sets: PreviousSet[]; sessions: (ProgressionSession & { startedAt: number })[] }

export function historyAction(reads: ReadState<ExerciseHistory>[]) {
  let cached = false
  for (const read of reads) {
    if (read.status === 'error') return 'retry'
    if (read.status !== 'ready' || !read.fromCache) continue
    if (!read.data.sessions.length) return 'retry'
    cached = true
  }
  return cached ? 'refresh' : null
}

export async function groupHistory(reads: Promise<ReadResult<ExerciseHistory>>[]) {
  const data: ReadState<ExerciseHistory>[] = (await Promise.allSettled(reads)).map(result =>
    result.status === 'fulfilled' ? { status: 'ready', ...result.value } : { status: 'error' })
  return { data, fromCache: data.some(read => read.status === 'ready' && read.fromCache) }
}

export function historyReference(state: ReadState<ExerciseHistory>, target: TemplateExercise | undefined, units: Units) {
  if (state.status === 'loading') return { label: 'Last', value: () => '…' }
  const history = state.status === 'ready' ? state.data : undefined
  const confirmed = state.status === 'ready' && !state.fromCache
  const reference = setReference(history?.sessions[0] ?? (confirmed ? null : undefined), target, units)
  if (confirmed || reference.label === 'Target') return reference
  return { label: reference.label, value: (index: number) => history?.sets[index] ? reference.value(index) : '?' }
}

export type ExerciseMetadata = { id: string; name: string; category: string; equipment: string; muscles: string[] }
export function parsePreviousSets(data: Record<string, unknown>, uid: string, id: string, source: string): PreviousSet[] {
  if (data.userId !== uid || data.exerciseId !== id || data.exerciseSource !== source || !Array.isArray(data.sets)) {
    throw new Error('Invalid exercise history')
  }
  return data.sets.map((set: unknown) => {
    if (!set || typeof set !== 'object' || !('weight' in set) || !('reps' in set)
      || typeof set.weight !== 'number' || !Number.isFinite(set.weight) || set.weight < 0
      || typeof set.reps !== 'number' || !Number.isInteger(set.reps) || set.reps < 0) throw new Error('Invalid previous set')
    return { weight: set.weight, reps: set.reps }
  })
}

export function parseExerciseHistory(sessions: Record<string, unknown>[], uid: string, id: string, source: string): ExerciseHistory {
  const parsed = sessions.map((session) => ({
    finishedAt: typeof session.finishedAt === 'number' ? session.finishedAt : 0,
    startedAt: typeof session.startedAt === 'number' ? session.startedAt : 0,
    shortened: session.shortened === true,
    sets: parsePreviousSets(session, uid, id, source),
  }))
  return { sets: parsed[0]?.sets ?? [], sessions: parsed }
}
