import { isAssistedExercise } from './assistance'
import { formatCompactVolume, kgToDisplayWeight, type WeightUnits } from './weightUnits'
import { exerciseKey, type DayExercise, groupRestSec, restSec, type Role } from './compression'

export type DisplaySet = { weight: string; reps: string; done: boolean }
export function parseWeight(value: string): number {
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : 0
}
export function parseReps(value: string): number {
  const n = Number.parseInt(value, 10)
  return Number.isFinite(n) ? n : 0
}
export function calcSetVolume(set: Pick<DisplaySet, 'weight' | 'reps'>): number {
  return parseWeight(set.weight) * parseReps(set.reps)
}
export function exerciseMetrics(sets: DisplaySet[]) {
  return {
    completed: sets.filter((set) => set.done && parseReps(set.reps) > 0).length,
    volumeKg: sets.reduce((sum, set) => sum + (set.done ? calcSetVolume(set) : 0), 0),
    maxKg: sets.reduce((max, set) => set.done ? Math.max(max, parseWeight(set.weight)) : max, 0),
  }
}
export function summarizeExercise(exercise: { sets: DisplaySet[] }, units: WeightUnits) {
  const { completed, volumeKg, maxKg } = exerciseMetrics(exercise.sets)
  return { completed, total: exercise.sets.length, volume: formatCompactVolume(volumeKg, units),
    max: maxKg ? `${kgToDisplayWeight(maxKg, units)} ${units}` : '—' }
}
type FlowExercise = { clientId?: string; group?: string; sets: { clientId?: string; done: boolean; completedAt?: unknown }[] }

// Every open set in the order the session takes them. A pair or circuit goes in rounds (A1 B1 A2 B2):
// the member with the fewest logged sets goes next, so a member without a set in this round is skipped.
function upcomingSets(exercises: FlowExercise[]): number[] {
  const open = exercises.map((exercise) => exercise.sets.filter((set) => !set.done).length)
  const logged = exercises.map((exercise, index) => exercise.sets.length - open[index]!)
  const order: number[] = []
  for (let first = open.findIndex((count) => count > 0); first >= 0; first = open.findIndex((count) => count > 0)) {
    const group = exercises[first]!.group
    let next = first
    if (group) {
      exercises.forEach((exercise, index) => {
        if (exercise.group === group && open[index]! > 0 && logged[index]! < logged[next]!) next = index
      })
    }
    order.push(next)
    open[next]! -= 1
    logged[next]! += 1
  }
  return order
}

export function focusExerciseIndex(exercises: FlowExercise[]): number {
  // A pair or circuit with a logged set keeps the turn until its sets are done, as the session moves on after each set;
  // of two such groups, the one logged last.
  const started = (exercise: FlowExercise | undefined) => !!exercise?.group && exercise.sets.some((set) => set.done)
    && exercises.some((other) => other.group === exercise.group && other.sets.some((set) => !set.done))
  const latest = latestLogged(exercises)?.exerciseIndex ?? -1
  const group = started(exercises[latest]) ? latest : exercises.findIndex(started)
  return (group >= 0 ? nextGroupMember(exercises, group) : null) ?? upcomingSets(exercises)[0] ?? exercises.length - 1
}
export function backTarget(exercises: FlowExercise[], exerciseIndex: number, open?: ReadonlyMap<string, string | undefined>): { exerciseIndex: number; setIndex: number } | null {
  const target = nextGroupMember(exercises, exerciseIndex) ?? exerciseIndex
  const exercise = exercises[target]
  if (!exercise) return null
  const setIndex = panelSetIndex(exercise.sets, null, exercise.clientId ? open?.get(exercise.clientId) : undefined)
  return setIndex >= 0 ? { exerciseIndex: target, setIndex } : null
}
export const backLabel = (setIndex: number, letter: string | null) => letter ? `Back to ${setIndex + 1}${letter}` : `Back to set ${setIndex + 1}`
// The member of this exercise's pair or circuit that takes the next set (fewest logged, then plan order), or null outside a group.
export function nextGroupMember(exercises: FlowExercise[], exerciseIndex: number): number | null {
  const group = exercises[exerciseIndex]?.group
  if (!group) return null
  let next: number | null = null
  let fewest = Infinity
  exercises.forEach((exercise, index) => {
    const open = exercise.sets.filter((set) => !set.done).length
    if (exercise.group !== group || !open || exercise.sets.length - open >= fewest) return
    next = index
    fewest = exercise.sets.length - open
  })
  return next
}
export type SessionBlock = { kind: 'single'; index: number } | { kind: 'group'; group: string; indices: number[] }
// The session list in plan order: a pair or circuit is one block where its first member stands, even when a cut left
// another exercise between its members.
export function sessionBlocks(exercises: readonly { group?: unknown; sets: unknown }[]): SessionBlock[] {
  const blocks: SessionBlock[] = []
  exercises.forEach((exercise, index) => {
    const group = typeof exercise.group === 'string' && exercise.group ? exercise.group : undefined
    const open = group ? blocks.find((block) => block.kind === 'group' && block.group === group) : undefined
    if (open?.kind === 'group') open.indices.push(index)
    else blocks.push(group ? { kind: 'group', group, indices: [index] } : { kind: 'single', index })
  })
  return blocks.map((block) => block.kind === 'group' && block.indices.length === 1 ? { kind: 'single', index: block.indices[0]! } : block)
}
// A group's sets in the order they are done: round by round, each member once per round while it has a set left.
export function roundRows(exercises: { sets: unknown[] }[], indices: number[]): { round: number; member: number; setIndex: number }[] {
  const rounds = Math.max(0, ...indices.map((index) => exercises[index]?.sets.length ?? 0))
  return Array.from({ length: rounds }, (_, round) => indices.flatMap((member) => (exercises[member]?.sets.length ?? 0) > round ? [{ round, member, setIndex: round }] : [])).flat()
}
export function focusSetIndex(sets: Pick<DisplaySet, 'done'>[]): number {
  const next = sets.findIndex((set) => !set.done)
  return next >= 0 ? next : Math.max(sets.length - 1, 0)
}
export function upNextQueue(exercises: FlowExercise[], currentIndex: number): number[] {
  const queue = [...new Set(upcomingSets(exercises))].filter((index) => index !== currentIndex)
  // Outside a group the queue starts after the exercise on screen, as it always has.
  return exercises[currentIndex]?.group ? queue : [...queue.filter((index) => index > currentIndex), ...queue.filter((index) => index < currentIndex)]
}
// Seconds of rest after the set just logged (the state already counts it); 0 while its round is still open.
export function restAfterSet(exercises: FlowExercise[], exerciseIndex: number, roles: readonly Role[], shortRest: boolean): number {
  const exercise = exercises[exerciseIndex]
  // After the last open set of the session nothing is left to rest for: Finish comes next.
  if (!exercise || exercises.every((other) => other.sets.every((set) => set.done))) return 0
  const role = roles[exerciseIndex] ?? 'compound'
  const round = exercise.sets.filter((set) => set.done).length
  const peers = exercise.group
    ? exercises.flatMap((other, index) => (index !== exerciseIndex && other.group === exercise.group && other.sets.length >= round ? [index] : []))
    : []
  if (!peers.length) return restSec(role, shortRest, false)
  if (peers.some((index) => exercises[index]!.sets.filter((set) => set.done).length < round)) return 0
  return groupRestSec([role, ...peers.map((index) => roles[index] ?? 'compound')], shortRest, false)
}
type RestExercise = { group?: string; sets: { done: boolean; completedAt?: unknown }[] }
export type RunningRest = { sessionId: string; startedAt: number; totalSec: number }

// A local duration of zero means Skip. Older web clients stored only { sessionId, at }.
export function parseRestChange(raw: string | null): RunningRest | null {
  if (!raw) return null
  try {
    const change = JSON.parse(raw)
    if (typeof change?.sessionId !== 'string') return null
    const { sessionId, startedAt, totalSec, at } = change
    if (Number.isSafeInteger(at) && at > 0) return { sessionId, startedAt: at, totalSec: 0 }
    return Number.isSafeInteger(startedAt) && startedAt > 0 && Number.isSafeInteger(totalSec) && totalSec >= 0
      ? { sessionId, startedAt, totalSec } : null
  } catch {
    return null
  }
}
function latestLogged(exercises: RestExercise[]): { exerciseIndex: number; at: number } | null {
  let latest: { exerciseIndex: number; at: number } | null = null
  exercises.forEach((exercise, exerciseIndex) => exercise.sets.forEach((set) => {
    if (set.done && typeof set.completedAt === 'number' && (!latest || set.completedAt > latest.at)) latest = { exerciseIndex, at: set.completedAt }
  }))
  return latest
}
// The rest still running after the latest logged set, for a process that started after the set was logged.
export function restoredRest(exercises: RestExercise[], roles: readonly Role[], shortRest: boolean, now: number, adjustedSec?: number): { startedAt: number; totalSec: number } | null {
  const latest = latestLogged(exercises)
  if (!latest) return null
  const planned = restAfterSet(exercises, latest.exerciseIndex, roles, shortRest)
  const totalSec = planned > 0 ? adjustedSec ?? planned : 0
  return totalSec > 0 && latest.at + totalSec * 1000 > now && latest.at <= now ? { startedAt: latest.at, totalSec } : null
}
export const latestLoggedAt = (exercises: RestExercise[]): number => latestLogged(exercises)?.at ?? 0
// Adding a set or an exercise after the session's last open set was logged: that set had nothing left to rest for,
// and now the rest after it is due, from the time it was logged.
export function resumedRest(exercises: RestExercise[], roles: readonly Role[], shortRest: boolean, now: number): { startedAt: number; totalSec: number } | null {
  if (!exercises.some((exercise) => exercise.sets.length) || exercises.some((exercise) => exercise.sets.some((set) => !set.done))) return null
  return restoredRest([...exercises, { sets: [{ done: false }] }], roles, shortRest, now)
}
// Checks the session when its newest logged set moves forward: a cached snapshot followed by a newer one from the server,
// or a set logged on another device, brings its rest back. Undoing a set moves it back and changes nothing, and a rest
// this device started for that set (+30 s, Skip) stays as it is.
export type RestCheck = { sessionId: string; at: number }
export function reconcileRest(
  current: RunningRest | null, checked: RestCheck | null, session: { sessionId: string; exercises: RestExercise[] },
  roles: readonly Role[], shortRest: boolean, now: number, change?: RunningRest | null,
): { checked: RestCheck; rest: RunningRest | null; handled?: RestCheck } {
  const latest = latestLogged(session.exercises)
  const at = latest?.at ?? 0
  if (checked?.sessionId === session.sessionId && at <= checked.at) return { checked: { sessionId: session.sessionId, at: Math.min(at, checked.at) }, rest: current }
  const next = { sessionId: session.sessionId, at }
  // completedAt is stamped a few milliseconds after the rest this device starts for the same set.
  const own = current?.sessionId === session.sessionId && latest !== null && current.startedAt >= latest.at - 2_000
  if (own) return { checked: next, rest: current }
  const adjusted = change?.sessionId === session.sessionId && change.startedAt === at
  const restored = restoredRest(session.exercises, roles, shortRest, now, adjusted ? change.totalSec : undefined)
  return { checked: next, rest: restored && { sessionId: session.sessionId, ...restored }, handled: adjusted ? next : undefined }
}
export function panelSetIndex(sets: { clientId?: string; done: boolean }[], editingId: string | null, openId?: string): number {
  if (editingId !== null) {
    const editing = sets.findIndex((set, index) => (set.clientId ?? String(index)) === editingId)
    if (editing >= 0) return editing
  }
  if (openId !== undefined) {
    const remembered = sets.findIndex((set, index) => !set.done && (set.clientId ?? String(index)) === openId)
    if (remembered >= 0) return remembered
  }
  return sets.findIndex(set => !set.done)
}
export function setPairLabel(set: Pick<DisplaySet, 'weight' | 'reps'>, units: WeightUnits): string {
  if (!set.weight.trim() && !set.reps.trim()) return '—'
  const weight = set.weight.trim() ? kgToDisplayWeight(parseWeight(set.weight), units) : '—'
  return `${weight} × ${parseReps(set.reps)}`
}
// A screen reader skips the dash, so spoken labels say it.
export function setPairSpokenLabel(set: Pick<DisplaySet, 'weight' | 'reps'>, units: WeightUnits): string {
  const label = setPairLabel(set, units)
  return label.startsWith('— ×') ? `no weight${label.slice(1)}` : label
}
export function exerciseTargetLabel(sets: DisplaySet[], units: WeightUnits): string {
  const next = sets.find((set) => !set.done) ?? sets[0]
  const reps = parseReps(next?.reps ?? '')
  const weight = parseWeight(next?.weight ?? '')
  const volume = reps > 0 ? `${sets.length} × ${reps}` : `${sets.length} ${sets.length === 1 ? 'set' : 'sets'}`
  return weight > 0 ? `${volume} · ${kgToDisplayWeight(weight, units)} ${units}` : volume
}
export function bestSet<T extends { weight: number; reps: number }>(sets: T[], exerciseId?: string, source?: 'global' | 'user'): T | null {
  const assisted = isAssistedExercise(exerciseId, source)
  return sets.reduce<T | null>((top, set) => {
    if (!top || top.weight === set.weight) return !top || set.reps > top.reps ? set : top
    return (assisted ? set.weight < top.weight : set.weight > top.weight) ? set : top
  }, null)
}
export function exerciseSummaryLabel(sets: { weight: number; reps: number }[], units: WeightUnits): string {
  const count = `${sets.length} ${sets.length === 1 ? 'set' : 'sets'}`
  const best = bestSet(sets)
  if (!best) return count
  return `${count} · ${best.weight > 0 ? `${kgToDisplayWeight(best.weight, units)} ${units} × ${best.reps}` : `${best.reps} reps`}`
}
export function estimatedOneRepMax(weight: number, reps: number): number {
  return Math.round(weight * (1 + reps / 30))
}
export function trainingSinceLabel(createdAt: number, firstWorkoutAt: number | null, compact = false): string {
  const date = new Date(Math.min(createdAt, firstWorkoutAt ?? createdAt))
  const month = date.toLocaleDateString('en-US', { month: compact ? 'short' : 'long', year: 'numeric' })
  return compact ? `Since ${month}` : `Training since ${month}`
}
export function formatPreviousSet(set: { weight: number; reps: number } | undefined, units: WeightUnits): string {
  return set ? `${kgToDisplayWeight(set.weight, units)} × ${set.reps}` : '—'
}

export const WORKOUT_LABELS = ['Push', 'Pull', 'Legs', 'Upper Body', 'Lower Body', 'Full Body', 'Back & Biceps', 'Chest & Triceps', 'Cardio', 'Crossfit', 'Mobility'] as const
export const EQUIPMENT_LABELS: Record<string, string> = {
  barbell: 'Barbell',
  dumbbell: 'Dumbbells',
  cable: 'Cable',
  machine: 'Machine',
  bodyweight: 'BW',
  kettlebell: 'KB',
}

export function restLeftMs(rest: { startedAt: number; totalSec: number } | null, now: number): number {
  return rest ? Math.min(rest.totalSec * 1000, Math.max(0, rest.startedAt + rest.totalSec * 1000 - now)) : 0
}
// The countdown in whole seconds, rounded up, and how long until it shows the next one.
export function restClock(rest: { startedAt: number; totalSec: number }, now: number) {
  const leftMs = restLeftMs(rest, now)
  const seconds = Math.ceil(leftMs / 1000)
  return { finished: leftMs === 0, text: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, nextMs: leftMs % 1000 || 1000 }
}
// Reads the clock whenever the countdown shows another second, until a reading shows the end; without a rest, or after it,
// every `otherwiseMs`. `shownAt` is the reading on screen, which may be behind already: the rest can end before this runs.
export function followRest(rest: { startedAt: number; totalSec: number } | null, shownAt: number, onRead: (now: number) => void, otherwiseMs: number | null = null) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const plan = (shownAt: number, now: number) => {
    const shown = rest && restClock(rest, shownAt)
    const real = rest && restClock(rest, now)
    const waitMs = !real || shown?.finished ? otherwiseMs : real.text === shown?.text ? real.nextMs : 0
    if (waitMs !== null) timer = setTimeout(readNow, waitMs)
  }
  // One reading for what is shown and for what comes next: between two, the rest could end unseen.
  const readNow = () => {
    clearTimeout(timer)
    const now = Date.now()
    onRead(now)
    plan(now, now)
  }
  plan(shownAt, Date.now())
  return { readNow, stop: () => clearTimeout(timer) }
}
// Only a rest that ends now buzzes, not one that ran out while the app was away or the panel was closed.
export function restJustEnded(rest: { startedAt: number; totalSec: number }, now: number): boolean {
  const lateMs = now - rest.startedAt - rest.totalSec * 1000
  return lateMs >= 0 && lateMs < 1_500
}

export function formatElapsedTime(startedAt: number, now = Date.now()): string {
  const total = Math.max(0, Math.floor((now - startedAt) / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return hours > 0
    ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

// The Last column names the day of the session it shows, as the app writes short dates; without one, or with
// members of a pair last done on different days, it stays "Last".
export function lastColumnLabel(times: readonly (number | null | undefined)[]): string {
  const days = new Set(times.map((time) => (time ? new Date(time).toLocaleDateString('en-US', { day: 'numeric', month: 'short' }) : null)))
  const [day] = days
  return days.size === 1 && day ? day : 'Last'
}

// The running workout's length in its header: "10m", "1h 5m", "1h".
export function formatSessionLength(startedAt: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - startedAt) / 60_000))
  if (minutes < 60) return `${minutes}m`
  const rest = minutes % 60
  return rest ? `${Math.floor(minutes / 60)}h ${rest}m` : `${minutes / 60}h`
}

export function templateStartWeight(exercise: { targetWeight: number }, best?: { bestSetWeight: number } | null): number {
  return best && best.bestSetWeight > 0 ? best.bestSetWeight : exercise.targetWeight
}

export function setPanelStatus(set: { done: boolean } | null | undefined, setIndex: number, setCount: number): string {
  if (!set) return 'All sets done'
  return set.done ? `Editing set ${setIndex + 1}` : `Set ${setIndex + 1} of ${setCount}`
}

// Above the set panel: the member in a pair or circuit, which set only while its row is scrolled away, and a logged set being edited.
export function setPanelLine(set: { done: boolean } | null | undefined, setIndex: number, name: string, letter: string | null, rowHidden: boolean, hasNextExercise = false): string | null {
  if (!set) return hasNextExercise ? 'Exercise complete' : 'All sets done'
  const who = letter ? `${letter} · ${name}` : name
  if (rowHidden) return `${who} · ${set.done ? 'editing ' : ''}${letter ? 'round' : 'set'} ${setIndex + 1}`
  if (letter) return set.done ? `${who} · editing` : who
  return set.done ? `Editing set ${setIndex + 1}` : null
}

// The rest bar names only the rest; while a logged set is open for editing it says so instead.
export function setPanelRestLabel(set: { done: boolean } | null | undefined, setIndex: number): string {
  return set?.done ? `Editing set ${setIndex + 1}` : 'Rest'
}

export function exerciseSummary(names: string[]): string {
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ')
}

// Only a logged set is worth a warning; an open one just carries its planned or typed numbers.
export const removeSetMessage = (done: boolean): string => (done ? 'This set is marked complete.' : 'Its weight and reps go with it.')

type ExerciseRef = Pick<DayExercise, 'exerciseId' | 'exerciseSource'>

// There is no per-slot ID after launch. A cut can leave two prescriptions for one remaining movement.
export function planPositions(day: ExerciseRef[], session: ExerciseRef[]): number[] {
  return session.map((entry, index) => {
    const matches = (item: ExerciseRef) => exerciseKey(item) === exerciseKey(entry)
    const slots = day.flatMap((item, at) => matches(item) ? [at] : [])
    if (slots.length !== session.filter(matches).length) return -1
    return slots[session.slice(0, index).filter(matches).length] ?? -1
  })
}

// A plan can supply the display even when history is unknown. Only null confirms there was no previous session.
export function setReference(
  previous: { startedAt: number; sets: { weight: number; reps: number }[] } | null | undefined,
  target: { targetWeight: number; targetReps: number; sets: number } | undefined,
  units: WeightUnits,
) {
  if (!previous && target && (previous === null || target.targetReps > 0 || target.targetWeight > 0)) {
    const weight = target.targetWeight ? kgToDisplayWeight(target.targetWeight, units) : null
    const reps = target.targetReps || '—'
    const text = weight ? `${weight} × ${reps}` : target.targetReps ? `${reps} ${reps === 1 ? 'rep' : 'reps'}` : '—'
    return { label: 'Target', value: (index: number) => index < target.sets ? text : '—' }
  }
  return { label: lastColumnLabel([previous?.startedAt]), value: (index: number) => formatPreviousSet(previous?.sets[index], units) }
}
