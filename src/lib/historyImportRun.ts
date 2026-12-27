import type { ImportRequestWorkout } from '../shared/historyCsv'
import { ApiRejectedError, callAuthedApi } from './authedApi'
import { materializeWorkout } from './workoutService'

const BATCH = 10
type Receipt = { key: string; workoutId: string; status: 'created' | 'exists' | 'projection_pending' }
// A null receipt means the request went out and Undo must also cover a late or partial write.
export type ImportRun = Map<string, Receipt | null>
type Progress = (done: number, total: number) => void

async function saveBatch(uid: string, importId: string, workouts: ImportRequestWorkout[]) {
  const { results } = await callAuthedApi<{ results: Receipt[] }>('/api/import-workouts', { importId, workouts }, uid)
  if (!Array.isArray(results) || results.length !== workouts.length || results.some((row, index) =>
    row?.key !== workouts[index]?.key || !row.workoutId || typeof row.workoutId !== 'string'
    || !['created', 'exists', 'projection_pending'].includes(row.status))) {
    throw new Error('Invalid import response.')
  }
  return results
}

async function processPending<T>(items: Iterable<T>, process: (item: T) => Promise<void>) {
  let failures = 0
  for (const item of items) {
    try {
      await process(item)
      failures = 0
    } catch (error) {
      if (error instanceof ApiRejectedError) {
        if (!error.status || [401, 403, 429].includes(error.status)) break
        failures = 0
      } else if (++failures === 2) {
        break
      }
    }
  }
}

export async function importHistory(uid: string, importId: string, workouts: ImportRequestWorkout[], previous: ImportRun, progress: Progress) {
  const run = new Map(previous)
  const remaining = workouts.filter(workout => !run.get(workout.key))
  let done = workouts.length - remaining.length
  progress(done, workouts.length)
  for (let start = 0; start < remaining.length; start += BATCH) {
    const batch = remaining.slice(start, start + BATCH)
    try {
      const results = await saveBatch(uid, importId, batch)
      for (const result of results) run.set(result.key, result)
    } catch (error) {
      const refused = error instanceof ApiRejectedError && (!error.status || [400, 401, 403, 413].includes(error.status))
      if (!refused) for (const workout of batch) run.set(workout.key, null)
      const message = refused ? error.message : 'Some workouts may have been saved. Retry or undo the import.'
      return { run, phase: { kind: 'failed' as const, message } }
    }
    done += batch.length
    progress(done, workouts.length)
  }

  const delayed = [...run.values()].flatMap(receipt => receipt?.status === 'projection_pending' ? [receipt.workoutId] : [])
  let pending = delayed.length
  await processPending(delayed, async workoutId => {
    await materializeWorkout(workoutId, uid)
    pending--
  })
  return { run, phase: { kind: 'done' as const, pending } }
}

export async function undoHistoryImport(uid: string, importId: string, run: ImportRun, progress: Progress) {
  const left = new Map(run)
  let keptEdited = 0
  let done = 0
  await processPending(run.keys(), async key => {
    progress(done++, run.size)
    const body = { undoImport: { importId, key } }
    const result = await callAuthedApi<{ status: string }>('/api/delete-workout', body, uid)
    if (result.status === 'kept_edited') keptEdited++
    if (result.status === 'deleted' || result.status === 'kept_edited') left.delete(key)
  })
  return { left, keptEdited }
}
