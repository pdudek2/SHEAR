import type { ActiveSessionState } from './activeSessionController'
import type { ClosureState } from './workoutClosure'
import { sessionBlocks } from '../../src/shared/compression'
import { sessionVisit, type SessionVisit } from '../../src/shared/sessionDuration'

export type WorkoutPicker = { sessionId: string; replaceId?: string }

export function workoutVisit(
  previous: SessionVisit | null,
  state: Pick<ActiveSessionState, 'status' | 'session'>,
  loggingAll: string | null,
  picker: WorkoutPicker | null,
  now = Date.now(),
) {
  const { session } = state
  const visit = session || state.status === 'empty' ? sessionVisit(previous, session, now) : previous
  const loggingAllNow = loggingAll === session?.sessionId
  const target = picker?.sessionId === session?.sessionId ? picker : null
  const picking = !!target && !target.replaceId
  const replacing = target?.replaceId ? session?.exercises.find(row => row.clientId === target.replaceId) ?? null : null
  const resume = !!session && !!visit?.stale && !loggingAllNow && !picking && !replacing
  return { visit, loggingAllNow, picking, replacing, resume }
}

export function entryDestination(active: ActiveSessionState['status'], closure: ClosureState['status'], completed: boolean) {
  if (active === 'loading' || active === 'cache-miss' || active === 'error' || closure === 'loading') return null
  return active === 'empty' && closure === 'ready' && !completed ? 'train' : 'session'
}

export function trainRowHeight(rows: number, kept: number, space: number | null): number {
  const byCount = Math.min(76, Math.max(48, 70 - (rows - 5) * 7))
  if (space === null || kept < 1) return byCount
  return Math.max(48, Math.min(byCount, Math.floor(space / kept)))
}

// With the kept rows at 48 px the struck ones, which are not tapped, give up to 6 px each before the list scrolls.
export function trainCutRowHeight(kept: number, cut: number, space: number | null): number {
  return space === null ? 44 : Math.min(44, Math.max(38, Math.floor((space - 10 - kept * 48) / Math.max(1, cut))))
}

export const trainNameSize = (rows: number) => Math.min(19, Math.max(16, 19 - (rows - 5)))

// What Train's weights depend on: the same plan day read again keeps them; another day, other exercises or a saved
// workout (a write moves the read generation) reads them again.
export const weightsKey = (uid: string, templateId: string, dayIndex: number, exercises: readonly { exerciseSource: string; exerciseId: string }[], generation: number) => (
  JSON.stringify([uid, templateId, dayIndex, exercises.map((exercise) => `${exercise.exerciseSource}:${exercise.exerciseId}`), generation])
)

// A started workout spends the time chosen for today. Train drops it once it shows again, not under the hand-over
// hold or behind the session, where the list built from it is still on screen.
export function spendChoice<C extends { spent?: boolean }>(choice: C | null, running: boolean, showing: boolean): C | null {
  if (!choice) return null
  const spent = choice.spent === true || running
  if (spent && showing) return null
  return spent === (choice.spent === true) ? choice : { ...choice, spent }
}

// Start needs a session the server confirmed absent; a failed start keeps its notice while the device is offline.
export function trainDock(active: string, closure: string | undefined, launch: string): 'start' | 'failed-start' | null {
  if (closure !== 'ready') return null
  if (active === 'empty') return 'start'
  return active === 'cache-miss' && (launch === 'retry' || launch === 'corrupt' || launch === 'starting') ? 'failed-start' : null
}

// A saved start is the day Try again starts: Train shows it, or no day when its plan is not in the list or it is an
// empty workout; never another one. An empty start in flight keeps the day on screen through the hand-over.
export function trainTarget<S>(launch: { saved?: boolean; status?: string; selection?: S } | undefined, listed: (selection: S) => boolean, planned: () => S | null): S | null {
  if (!launch?.saved) return planned()
  if (!launch.selection) return launch.status === 'starting' ? planned() : null
  return listed(launch.selection) ? launch.selection : null
}

// Try again starts a saved attempt as it was saved, so Train's day and time stay as chosen; an unsaved failure is
// rebuilt from the time picked at the retry.
export const trainChoiceLocked = (launch: { saved?: boolean } | undefined, starting: boolean) => starting || launch?.saved === true

// A saved start as Try again launches it, whatever time Train shows: each day exercise with its saved sets, group and
// first weight (kg), 0 sets and no weight when the save cut it. A repeated exercise matches its saved copies in order.
export function savedStart(day: { exerciseId: string; exerciseSource: string }[], saved: { exerciseId: string; exerciseSource: string; group?: string; sets: { weight: string }[] }[]) {
  const counts = day.map(() => 0)
  const weights: (number | undefined)[] = day.map(() => undefined)
  const groups: (string | undefined)[] = day.map(() => undefined)
  const taken = new Set<number>()
  for (const exercise of saved) {
    const index = day.findIndex((row, at) => !taken.has(at) && row.exerciseId === exercise.exerciseId && row.exerciseSource === exercise.exerciseSource)
    if (index < 0) continue
    taken.add(index)
    counts[index] = exercise.sets.length
    if (exercise.sets[0]) weights[index] = Number(exercise.sets[0].weight) || 0
    groups[index] = exercise.group
  }
  return { blocks: sessionBlocks(counts, groups), weights }
}

// After a restart Train no longer knows the time a saved start was cut to: its time control shows no other version.
export const savedCutShown = (launch: { saved?: boolean; budgetMin?: number | null } | undefined, budgetMin: number | null) => (
  !launch?.saved || launch.budgetMin === undefined || launch.budgetMin === budgetMin
)
