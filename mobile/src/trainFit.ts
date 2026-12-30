import type { ActiveSessionState } from './activeSessionController'
import type { ClosureResult, ClosureState, FinishPreview } from './workoutClosure'
import { shouldOpenLaunchResult } from './workoutLaunch'
import { sessionBlocks } from '../../src/shared/compression'
import { revealScroll } from '../../src/shared/workoutViewport'
import { sessionVisit, type SessionVisit } from '../../src/shared/sessionDuration'

export type WorkoutPicker = { sessionId: string; replaceId?: string }

export function workoutVisit(
  previous: SessionVisit | null,
  state: Pick<ActiveSessionState, 'status' | 'session'>,
  picker: WorkoutPicker | null,
  now = Date.now(),
) {
  const { session } = state
  const visit = session || state.status === 'empty' ? sessionVisit(previous, session, now) : previous
  const target = picker?.sessionId === session?.sessionId ? picker : null
  const picking = !!target && !target.replaceId
  const replacing = target?.replaceId ? session?.exercises.find(row => row.clientId === target.replaceId) ?? null : null
  const resume = !!session && !!visit?.stale && !picking && !replacing
  return { visit, picking, replacing, resume }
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

// The fewest Today rows to take out of sight so that no two names in sight pass each other, in their new order: all but the
// longest run that keeps its old order, with as few rows that change sides as it can. An unseen row stays unseen.
export function rowsToHide(rows: readonly { from: number; turned: boolean }[], unseen: readonly boolean[]): boolean[] {
  'worklet'
  const hidden = rows.map(() => true)
  const best = rows.map(() => 0)
  const before = rows.map(() => -1)
  let last = -1
  rows.forEach((row, to) => {
    if (unseen[to]) return
    for (let at = 0; at < to; at += 1) {
      if (!unseen[at] && rows[at]!.from < row.from && best[at]! >= best[to]!) { best[to] = best[at]!; before[to] = at }
    }
    best[to] = best[to]! + rows.length + (row.turned ? 1 : 2)
    if (last < 0 || best[to]! >= best[last]!) last = to
  })
  for (; last >= 0; last = before[last]!) hidden[last] = false
  return hidden
}

// A row's button always says its label in full: React Native on Android keeps the old description once a label is dropped.
export function trainRowLabel(row: { name: string; note?: string; strong?: string; sets: string; countLabel?: string; kg: string | null; state?: 'done' | 'cut' }, letter?: string): string {
  return [letter, row.name, row.note, row.countLabel ?? `${row.strong ?? ''}${row.sets}`, row.kg, row.state === 'done' && 'Done'].filter(Boolean).join(', ')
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
export function trainDock(active: string, closure: string | undefined, launch: string): 'start' | 'failed-start' | 'retry-session' | null {
  if (closure !== 'ready') return null
  if (active === 'empty') return 'start'
  if (active === 'cache-miss' && (launch === 'retry' || launch === 'corrupt' || launch === 'starting')) return 'failed-start'
  return active === 'cache-miss' || active === 'error' ? 'retry-session' : null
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

export type TrainHandoverView<A, L extends string = string> = { active: A; launch: L; saved: boolean; blurred: boolean }

// Keeps the pre-Start layout steady across journal save and claim until Train blurs or launch fails.
export function trainHandoverView<A extends { status: string }, L extends string>(
  shown: TrainHandoverView<A, L>,
  live: TrainHandoverView<A, L>,
  isFocused: boolean,
): { shown: TrainHandoverView<A, L>; view: TrainHandoverView<A, L>; handingOver: boolean } {
  const launchFailed = live.launch === 'retry' || live.launch === 'unavailable' || live.launch === 'corrupt'
  const handingOver = shown.launch === 'starting' && !launchFailed && (live.launch === 'starting' || live.active.status !== 'empty')
  const nextShown = !isFocused
    ? (shown.blurred ? shown : { ...shown, blurred: true })
    : (shown.blurred || (!handingOver && (shown.active !== live.active || shown.launch !== live.launch || shown.saved !== live.saved)) ? live : shown)
  return { shown: nextShown, view: !isFocused || handingOver ? shown : live, handingOver }
}

// Skip restarting the activeSessions listener only when it already holds the server-confirmed launched session and revision.
export function shouldRetryActiveOnLaunch(
  activeState: Pick<ActiveSessionState, 'status' | 'session'> & { stale?: boolean; syncStatus?: string; rejectedEdits?: readonly unknown[] },
  launched: { sessionId: string; sessionRevision: string | null },
): boolean {
  return !(
    activeState.status === 'ready'
    && !activeState.stale
    && activeState.syncStatus === 'saved'
    && !activeState.rejectedEdits
    && activeState.session?.sessionId === launched.sessionId
    && activeState.session?.sessionRevision === launched.sessionRevision
  )
}

// Chrome outside Today's ScrollView: header (64) + dock (74) + tab bar (60) = 198.
const TODAY_CHROME_HEIGHT = 198
export function isCompactTodayViewport(
  measuredViewport: number | null,
  windowHeight: number,
  topInset: number,
  bottomInset: number,
): boolean {
  const viewport = measuredViewport ?? Math.max(0, windowHeight - topInset - bottomInset - TODAY_CHROME_HEIGHT)
  return viewport < 680
}

// A closed exercise in the list; a head is as tall when its name wraps no further.
export const EXERCISE_ROW = 48

// Where the list rests once an exercise opens: as near to where it was as shows the name and, to `end`, its current set, with
// the row before them when that fits too. When the name and the set cannot both be seen the set wins; the header names it then.
export function openedExerciseScroll(offset: number, viewportHeight: number, contentHeight: number, name: { y: number }, end: number): number {
  const bottom = end + 5
  const before = Math.max(0, name.y - EXERCISE_ROW)
  let to = revealScroll(offset, viewportHeight, bottom, [before, name.y, bottom - viewportHeight])
  // Less than half of the row before is only a cut line of text.
  if (to > 0 && to < name.y && name.y - to < EXERCISE_ROW / 2) to = name.y
  return Math.max(0, Math.min(to, contentHeight - viewportHeight))
}

export function outOfSight(offset: number, viewportHeight: number, box: { y: number; height: number }, share = 1): boolean {
  return box.y + box.height * share <= offset || box.y + box.height * (1 - share) >= offset + viewportHeight
}

// Android sizes the list before its content, and each of the two pulls it back to the end of the content of that moment;
// only then does the anchor move it.
export function offsetAfterLayout(offset: number, viewportHeight: number, previousContentHeight: number, contentHeight: number): number {
  return Math.max(0, Math.min(offset, previousContentHeight - viewportHeight, contentHeight - viewportHeight))
}

// Where the list moves after Add set or Add round: only until the button clears the set panel, null when it already does.
export function addedSetScroll(offset: number, viewportHeight: number, button: { y: number; height: number }): number | null {
  const target = Math.ceil(button.y + button.height - viewportHeight)
  return target > offset ? target : null
}

export type PendingLaunchOpen = { uid: string; path: string; beforeState: object }

// Defers dismissTo('/') while active.retry() reloads the launched session so Today stays on Starting instead of flashing an empty screen.
export function launchOpenDecision(
  pending: PendingLaunchOpen | null,
  uid: string,
  pathname: string,
  activeState: { status: ActiveSessionState['status']; session: { sessionId: string } | null },
): 'idle' | 'cancel' | 'wait' | 'open' {
  if (!pending) return 'idle'
  if (pending.uid !== uid || !shouldOpenLaunchResult(pending.path, pathname)) return 'cancel'
  if (activeState.status === 'loading' || activeState === pending.beforeState) return 'wait'
  return 'open'
}

export function plansViewPending(plansStatus: 'loading' | 'ready' | 'error', planCount: number, targetLoading: boolean): boolean {
  return plansStatus === 'loading' || (plansStatus === 'ready' && planCount > 0 && targetLoading)
}

export function dashboardLiveView(
  homeStatus: 'loading' | 'ready' | 'error',
  hasSession: boolean,
  plansPending: boolean,
  sessionTemplateId: string | null,
  templatesStatus: 'loading' | 'ready' | 'error',
): { showSkeleton: boolean; showContent: boolean; holdPlanLine: boolean } {
  const showSkeleton = !hasSession && (homeStatus === 'loading' || (homeStatus === 'ready' && plansPending))
  return {
    showSkeleton,
    showContent: hasSession || (homeStatus === 'ready' && !plansPending),
    holdPlanLine: hasSession && sessionTemplateId !== null && templatesStatus === 'loading',
  }
}

export function pendingFinish(closure: ClosureState | undefined) {
  if (!closure || !('intent' in closure) || !closure.locked || closure.intent.action !== 'finish') return null
  const { sessionId } = closure.intent
  switch (closure.status) {
    case 'submitting':
      return { sessionId, message: 'Saving workout…', action: 'View workout', retry: false }
    case 'closure_unconfirmed':
      return { sessionId, message: 'Save not confirmed', action: 'Check save', retry: true }
    case 'auth_required':
      return { sessionId, message: 'Sign-in required', action: 'Review workout', retry: false }
    case 'closure_failed':
      return { sessionId, message: 'Could not save workout', action: 'Review workout', retry: false }
    case 'retry_storage_failed':
    case 'resolution_storage_failed':
      return { sessionId, message: 'Local recovery needed', action: 'Review workout', retry: false }
    default:
      return null
  }
}

export function resultDuringFinish({ sessionId, preparing, preview, closure, handingOff }: {
  sessionId?: string
  preparing: FinishPreview | null
  preview: FinishPreview | null
  closure: ClosureState
  handingOff: ClosureResult | null
}): FinishPreview | null {
  if (preparing && preparing.id === sessionId) return preparing
  if (!preview) return null
  const pending = pendingFinish(closure)
  if (pending) return pending.sessionId === preview.id ? preview : null
  if (sessionId && sessionId !== preview.id) return null
  return handingOff?.action === 'finish' && handingOff.workoutId === preview.id ? preview : null
}

export function finishTransitionView(params: {
  hasLiveSession: boolean
  closureStatus: ClosureState['status']
  closureIntentAction: 'finish' | 'discard' | null
  completedAction: 'finish' | 'discard' | null
  hideSaved: boolean
  activeStatus: ActiveSessionState['status']
}): 'none' | 'saving' | 'handoff' {
  if (params.hasLiveSession) return 'none'
  if (params.closureStatus === 'submitting' && params.closureIntentAction === 'finish' && params.activeStatus === 'empty') {
    return 'saving'
  }
  if (
    params.closureStatus === 'ready'
    && params.completedAction === 'finish'
    && params.hideSaved
    && (params.activeStatus === 'ready' || params.activeStatus === 'empty')
  ) {
    return 'handoff'
  }
  return 'none'
}
