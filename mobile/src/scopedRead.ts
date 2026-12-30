import type { ProgressionSession } from '../../src/shared/progression'
import { setReference } from '../../src/shared/workoutDisplay'
import { lastSessionBest } from '../../src/shared/setInput'
import type { Units } from './session'
import type { TemplateExercise } from './workoutLaunch'

export type ReadResult<T> = { data: T; fromCache: boolean }
export type ReadState<T> = { status: 'loading' } | { status: 'error' } | ({ status: 'ready' } & ReadResult<T>)
export type ScopedReadEntry<T> = { key: string; state: ReadState<T>; scope: string; refreshing?: boolean }

export function retainMountedRead<T>(
  held: ScopedReadEntry<T> | null,
  key: string,
  next: ReadState<T>,
  scope: string,
): ScopedReadEntry<T> {
  if (next.status === 'loading' && held && held.key === key && held.state.status === 'ready' && held.scope === scope) {
    return held.refreshing ? held : { ...held, refreshing: true }
  }
  return { key, state: next, scope, refreshing: next.status === 'loading' }
}

export function confirmedEntryData<T>(entry: ScopedReadEntry<T> | null, key: string, scope: string): T | null {
  if (!entry || entry.key !== key || entry.scope !== scope || entry.refreshing || entry.state.status !== 'ready' || entry.state.fromCache) return null
  return entry.state.data
}

export function entryRefreshing<T>(entry: ScopedReadEntry<T> | null, key: string, scope: string): boolean {
  return !entry || entry.key !== key || entry.scope !== scope || entry.refreshing === true
}

// The last result of each read that opts in, by a key that holds the uid, so a screen opened again shows it at once
// and refreshes behind it. A write that changes what these reads show forgets them all.
const memory = new Map<string, ReadResult<unknown>>()
const generationListeners = new Set<() => void>()
let generation = 0
export function forgetReads() {
  memory.clear()
  generation += 1
  generationListeners.forEach((listener) => listener())
}
export function subscribeReadGeneration(listener: () => void) {
  generationListeners.add(listener)
  return () => { generationListeners.delete(listener) }
}
export function recallRead<T>(remember: string | undefined): ReadResult<T> | undefined {
  return remember === undefined ? undefined : memory.get(remember) as ReadResult<T> | undefined
}
export function rememberRead(remember: string, result: ReadResult<unknown>, since: number) {
  if (since === generation) memory.set(remember, result)
}
export const readGeneration = () => generation

// A disposed request cannot publish data to a different account or exercise.
export function startRead<T>(
  load: () => Promise<ReadResult<T>>, publish: (state: ReadState<T>) => void, remember?: string,
  { refreshOnWrite = false }: { refreshOnWrite?: boolean } = {},
) {
  let active = true
  let last = recallRead<T>(remember)
  publish(last ? { status: 'ready', ...last } : { status: 'loading' })
  function refresh() {
    const since = generation
    const current = () => active && (!refreshOnWrite || since === generation)
    void Promise.resolve().then(load).then(
      (result) => {
        if (!current()) return
        if (remember !== undefined) rememberRead(remember, result, since)
        last = result
        publish({ status: 'ready', ...result })
      },
      () => { if (current()) publish(last ? { status: 'ready', ...last, fromCache: true } : { status: 'error' }) },
    )
  }
  const unsubscribe = refreshOnWrite ? subscribeReadGeneration(refresh) : null
  refresh()
  return () => { active = false; unsubscribe?.() }
}

export function readStateForKey<T>(key: string, stored: { key: string; state: ReadState<T>; scope?: string } | null, remember?: string, scope?: string): ReadState<T> {
  if (stored?.key === key && (scope === undefined || stored.scope === scope)) return stored.state
  const last = recallRead<T>(remember)
  return last ? { status: 'ready', ...last } : { status: 'loading' }
}

export type PreviousSet = { weight: number; reps: number }
// startedAt names the day in Last, as History and web do; finishedAt orders progression.
export type ExerciseHistory = { sets: PreviousSet[]; sessions: (ProgressionSession & { startedAt: number })[] }

export function logWeightReference(members: { clientId: string }[], reads: ReadState<ExerciseHistory>[], loggedId: string) {
  const history = reads[members.findIndex(exercise => exercise.clientId === loggedId)]
  return history?.status === 'ready' ? lastSessionBest(history.data.sessions) : undefined
}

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

// Not known yet whether the column is Last or Target, so it claims neither.
const WAITING: ReturnType<typeof setReference> = { label: '', value: () => '…' }

// `unlogged`: the start of this session confirmed the exercise was never logged. It only stands in for a read still on its way.
export function historyReference(
  state: ReadState<ExerciseHistory>, target: TemplateExercise | undefined, units: Units,
  { unlogged = false, planPending = false }: { unlogged?: boolean; planPending?: boolean } = {},
) {
  const history = state.status === 'ready' ? state.data : undefined
  if ((state.status === 'loading' && !unlogged) || (planPending && !history?.sessions.length)) return WAITING
  const confirmed = state.status === 'loading' || (state.status === 'ready' && !state.fromCache)
  const reference = setReference(history?.sessions[0] ?? (confirmed ? null : undefined), target, units)
  if (confirmed || reference.label === 'Target') return reference
  return { label: reference.label, value: (index: number) => history?.sets[index] ? reference.value(index) : '?' }
}

// A superset shares one header: Target waits until every column is settled, while a last session already read stays on screen.
export function groupReference(all: ReturnType<typeof historyReference>[]) {
  const references = all.includes(WAITING) ? all.map((reference) => reference.label === 'Target' ? WAITING : reference) : all
  const labels = new Set(references.filter((reference) => reference !== WAITING).map((reference) => reference.label))
  return { references, column: labels.size > 1 ? (labels.has('Target') ? 'Last / Target' : 'Last') : [...labels][0] ?? '' }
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
