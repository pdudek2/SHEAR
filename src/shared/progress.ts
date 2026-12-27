import { exercises, type Category } from '../../data/exercises'
import { kgToDisplayWeight, type WeightUnits } from './weightUnits'
import { addLocalDays, startOfWeek } from './week'
import { isAssistedExercise, leastAssistedSet } from './assistance'

export { isAssistedExercise }

export interface ProgressSessionLite {
  id: string
  workoutId: string
  exerciseId: string
  exerciseSource: 'global' | 'user'
  finishedAt: number
  totalVolume: number
  totalSets: number
  bestSetWeight: number
  exerciseName: string
  label?: string
  orderIndex?: number
  equipment?: string
  sets?: { weight: number; reps: number }[]
  muscleGroups: string[]
  // Older documents may lack these: unknown reps stay absent and the category of a global exercise comes from the catalogue.
  bestSetReps?: number
  category?: string | null
  leastAssisted?: { weight: number; reps: number }
}

export function sessionDetails(data: Record<string, unknown>) {
  const sets = Array.isArray(data.sets) ? data.sets.flatMap(raw => {
    const { weight, reps } = raw ?? {}
    return Number.isFinite(weight) && weight >= 0 && Number.isFinite(reps) && reps > 0
      ? [{ weight: Number(weight), reps: Number(reps) }] : []
  }) : []
  return {
    ...(typeof data.label === 'string' && { label: data.label }),
    ...(typeof data.equipment === 'string' && { equipment: data.equipment }),
    ...(typeof data.orderIndex === 'number' && { orderIndex: data.orderIndex }),
    ...(sets.length && { sets }),
  }
}

export interface RecordSummary {
  id: string
  exerciseId: string
  exerciseSource: 'global' | 'user'
  exerciseName: string
  maxWeight: number
  maxReps: number
  bestVolume: number
  totalSessions: number
  lastPerformedAt: number
}

export const PROGRESS_SESSION_LIMIT = 5_000
export const CATALOGUE_SESSION_LIMIT = 300

export interface ProgressSessionsResult {
  sessions: ProgressSessionLite[]
  omittedAt: number | null
}

// The extra row can share the last visible workout, or belong to an entirely different week.
export function progressSessionWindow(rows: ProgressSessionLite[]): ProgressSessionsResult {
  const omittedAt = rows[PROGRESS_SESSION_LIMIT]?.finishedAt ?? null
  return { sessions: omittedAt === null ? rows : rows.slice(0, PROGRESS_SESSION_LIMIT), omittedAt }
}

export interface ProgressRecordsResult {
  records: RecordSummary[]
  truncated: boolean
}

function calcDelta(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0
  return ((current - previous) / previous) * 100
}

// ── All exercises ───────────────────────────────────────────────────────────

const DAY_MS = 86_400_000
const catalogue = new Map(exercises.map((exercise) => [exercise.id, exercise]))

export function progressDay(timestamp = Date.now()) {
  return new Date(timestamp).toDateString()
}

export type ProgressFreshness = 'fresh' | 'uncertain' | 'missing-start'

export function progressView(input: {
  sessions: ProgressSessionLite[] | null
  records: RecordSummary[] | null
  recent: { workouts: { finishedAt: number }[]; firstWorkoutAt: number | null } | null
  rangeDays: number
  fetchedAt: number
  sessionsError: boolean
  freshness: ProgressFreshness
}): { content: 'results' | 'unknown' | 'earlier' | 'empty'; retryableIssues: string[] } {
  const { sessions, records, recent } = input
  const start = input.fetchedAt - input.rangeDays * DAY_MS
  const workoutReadFailed = input.sessionsError || (!records && sessions?.length === 0)
  const retryableIssues: string[] = []
  if (input.freshness === 'missing-start') retryableIssues.push('Could not load the first workout. Some comparisons are unavailable.')
  if (input.freshness === 'uncertain') retryableIssues.push('Could not confirm data freshness. Recent workouts may not be visible yet.')
  if (workoutReadFailed) retryableIssues.push('Could not refresh workout data.')

  if (sessions?.some(s => s.finishedAt >= start)) return { content: 'results', retryableIssues }
  if (!sessions || !recent || workoutReadFailed || input.freshness === 'uncertain') return { content: 'unknown', retryableIssues }

  // A workout can be saved before its exercise sessions are available.
  if (recent.workouts.some(w => w.finishedAt >= start) || (recent.firstWorkoutAt !== null && recent.firstWorkoutAt >= start)
    || records?.some(r => r.lastPerformedAt >= start)) {
    return { content: 'unknown', retryableIssues: ['Workout results are not available yet.'] }
  }
  const earlier = sessions.length || records?.length || recent.workouts.length || recent.firstWorkoutAt !== null
  if (earlier) return { content: 'earlier', retryableIssues }
  return { content: input.freshness === 'fresh' ? 'empty' : 'unknown', retryableIssues }
}

// The weight of an assisted exercise is help, not load, so it never counts as volume.
export function countsTowardVolume(exerciseId: string | undefined, exerciseSource: 'global' | 'user' | undefined): boolean {
  return !isAssistedExercise(exerciseId, exerciseSource)
}

export function workoutVolume(exercises: readonly { exerciseId?: string; exerciseSource?: 'global' | 'user'; sets: readonly { weight: number; reps: number }[] }[]): number {
  return exercises.reduce((total, { exerciseId, exerciseSource, sets }) => countsTowardVolume(exerciseId, exerciseSource)
    ? total + sets.reduce((sum, { weight, reps }) => sum + weight * reps, 0)
    : total, 0)
}

// Reads the optional fields of an `exerciseSessions` document; old or odd values fall back instead of failing the load.
export function progressExtras(data: Record<string, unknown>, exerciseId: string, exerciseSource: 'global' | 'user'): Pick<ProgressSessionLite, 'bestSetReps' | 'category' | 'leastAssisted'> {
  const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
  const leastAssisted = isAssistedExercise(exerciseId, exerciseSource) ? leastAssistedSet(data.sets) : undefined
  // Documents written before `bestSetReps` existed: take the reps of the heaviest stored set, or leave them unknown.
  let bestSetReps = finite(data.bestSetReps)
  if (bestSetReps === null && Array.isArray(data.sets)) {
    const heaviest = finite(data.bestSetWeight)
    for (const raw of data.sets as unknown[]) {
      const set = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
      const reps = finite(set.reps)
      if (reps !== null && finite(set.weight) === heaviest && reps > (bestSetReps ?? -1)) bestSetReps = reps
    }
  }
  return {
    ...(bestSetReps !== null ? { bestSetReps } : {}),
    category: typeof data.category === 'string' ? data.category : (exerciseSource === 'global' ? catalogue.get(exerciseId)?.category : undefined) ?? null,
    ...(leastAssisted ? { leastAssisted } : {}),
  }
}

export function sessionBestSet(data: Record<string, unknown>, exerciseId: string, source: 'global' | 'user', weight: number) {
  const { bestSetReps, leastAssisted } = progressExtras(data, exerciseId, source)
  return { bestSetWeight: leastAssisted?.weight ?? weight, bestSetReps: leastAssisted?.reps ?? bestSetReps ?? 0 }
}

export interface SummaryWeek {
  weekStart: number
  weekLabel: string
  volume: number
  current: boolean
}

export interface BestSet {
  weight: number
  // Null when an old document did not record it.
  reps: number | null
}

export interface ExerciseSummaryRow {
  key: string
  exerciseId: string
  exerciseSource: 'global' | 'user'
  exerciseName: string
  sessions: number
  best: BestSet
  assisted: boolean
  history: LiftSession[]
  historyLimited?: boolean
  change: { unit: 'kg' | 'reps'; value: number; reps?: number } | null
}

export type LiftSession = ProgressSessionLite & { best: BestSet }

export function setChange(first: BestSet, last: BestSet): ExerciseSummaryRow['change'] {
  const reps = first.reps === null || last.reps === null ? null : last.reps - first.reps
  const weight = Math.round((last.weight - first.weight) * 10000) / 10000
  if (weight) return { unit: 'kg', value: weight, ...(reps ? { reps } : {}) }
  return reps === null ? null : { unit: 'reps', value: reps }
}

export interface AllExercisesSummary {
  weeks: SummaryWeek[]
  // Full weeks with training other than cardio; the averages cover only these.
  trainingWeeks: number
  averageVolume: number | null
  // The average, else this week when it has training, else nothing to show.
  headlineVolume: number | null
  // At least 2 calendar weeks on each side, trained or not, and a period before that is covered and read in full: enough to compare workout counts.
  comparable: boolean
  // Percent against the same mean in the period before; null under 2 training weeks on either side, over a mean of 0 or when the weeks before were not read in full. Shown on its own.
  averageDelta: number | null
  exercisesCompared: boolean
  workouts: number
  limited: 'current' | 'previous' | null
  previousWorkouts: number
  trainingStarts: number[]
  exercises: ExerciseSummaryRow[]
}

function bestOf(session: ProgressSessionLite, assisted: boolean): BestSet {
  if (assisted && session.leastAssisted) return session.leastAssisted
  return { weight: session.bestSetWeight, reps: session.bestSetReps ?? null }
}

// Server rule: heavier wins, then more reps. With assistance, less help wins.
function better(a: BestSet, b: BestSet, assisted: boolean): boolean {
  if (a.weight !== b.weight) return assisted ? a.weight < b.weight : a.weight > b.weight
  return (a.reps ?? -1) > (b.reps ?? -1)
}

function mondayOf(ms: number): number {
  return startOfWeek(new Date(ms)).getTime()
}

export function summarizeAllExercises(loaded: ProgressSessionLite[], rangeDays: number, anchorMs = Date.now(), firstWorkoutAt: number | null = null, omittedAt: number | null = null): AllExercisesSummary {
  const rangeStart = anchorMs - rangeDays * DAY_MS
  const previousStart = rangeStart - rangeDays * DAY_MS
  // A longer load, left from a wider range, must read the same as twice this range.
  const sessions = loaded.filter(({ finishedAt }) => finishedAt >= previousStart)
  const cutAt = omittedAt ?? -Infinity
  const currentMonday = mondayOf(anchorMs)
  const firstMonday = sessions.length ? mondayOf(Math.min(...sessions.map(({ finishedAt }) => finishedAt))) : currentMonday
  const rangeMonday = mondayOf(rangeStart)
  // Weeks that start inside the range, and none before the first workout.
  const firstFullWeek = Math.max(firstMonday, rangeMonday >= rangeStart ? rangeMonday : addLocalDays(new Date(rangeMonday), 7).getTime())

  const weekVolume = new Map<number, number>()
  for (const session of sessions) {
    if (!countsTowardVolume(session.exerciseId, session.exerciseSource)) continue
    const monday = mondayOf(session.finishedAt)
    weekVolume.set(monday, (weekVolume.get(monday) ?? 0) + session.totalVolume)
  }
  const mondays: number[] = []
  for (let monday = firstFullWeek; monday <= currentMonday; monday = addLocalDays(new Date(monday), 7).getTime()) {
    if (monday > cutAt || monday === currentMonday) mondays.push(monday)
  }
  const weeks = mondays.map((monday) => ({
    weekStart: monday,
    weekLabel: new Date(monday).toLocaleDateString('en-US', { day: 'numeric', month: 'short' }),
    volume: weekVolume.get(monday) ?? 0,
    current: monday === currentMonday,
  }))
  const full = weeks.filter(({ current }) => !current)
  const trained = new Set(sessions.filter(({ category }) => category !== 'cardio').map(({ finishedAt }) => mondayOf(finishedAt)))
  const trainedFull = full.filter(({ weekStart }) => trained.has(weekStart))
  // When the account start is unknown, the earliest week we can see might be partial.
  const partialWeek = firstWorkoutAt === null ? firstMonday : mondayOf(firstWorkoutAt)
  const training = trainedFull.filter(({ weekStart }) => weekStart !== partialWeek)
  // Workout counts are sums, so they compare only once the history covers the whole period before.
  const covered = cutAt < previousStart && firstWorkoutAt !== null && firstWorkoutAt <= previousStart
  // The period before has its own full weeks: they start inside it and end by the range start.
  const previousMonday = mondayOf(previousStart)
  const previousFullWeek = previousMonday >= previousStart ? previousMonday : addLocalDays(new Date(previousMonday), 7).getTime()
  const previousMondays: number[] = []
  for (let monday = Math.max(firstMonday, previousFullWeek); addLocalDays(new Date(monday), 7).getTime() <= rangeStart; monday = addLocalDays(new Date(monday), 7).getTime()) previousMondays.push(monday)
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const averageVolume = training.length ? mean(training.map(({ volume }) => volume)) : null
  const headlineVolume = averageVolume ?? (trained.has(currentMonday) ? weekVolume.get(currentMonday) ?? 0 : null)
  const comparable = covered && full.length >= 2 && previousMondays.length >= 2
  const previousTraining = previousMondays.filter((monday) => trained.has(monday) && monday !== partialWeek)
  const previousAverage = previousTraining.length >= 2 ? mean(previousTraining.map((monday) => weekVolume.get(monday) ?? 0)) : 0
  const averageDelta = cutAt < previousFullWeek && training.length >= 2 && averageVolume !== null && previousAverage > 0 ? calcDelta(averageVolume, previousAverage) : null

  const workoutsIn = (from: number, to: number) => new Set(sessions.filter(({ finishedAt }) => finishedAt >= from && finishedAt < to).map(({ workoutId }) => workoutId)).size

  const exercisesInRange = summarizeLifts(sessions, rangeStart)
  const exercisesCompared = exercisesInRange.some(row => row.change !== null)
  return {
    weeks, trainingWeeks: training.length, averageVolume, headlineVolume, comparable, averageDelta,
    workouts: workoutsIn(rangeStart, Infinity), previousWorkouts: workoutsIn(previousStart, rangeStart),
    limited: cutAt >= rangeStart ? 'current' : cutAt >= previousStart ? 'previous' : null,
    trainingStarts: training.map(w => w.weekStart), exercises: exercisesInRange, exercisesCompared,
  }
}

function byLiftDate(a: ProgressSessionLite, b: ProgressSessionLite) {
  return a.finishedAt - b.finishedAt || a.workoutId.localeCompare(b.workoutId)
}

export function summarizeLifts(sessions: ProgressSessionLite[], rangeStart = -Infinity): ExerciseSummaryRow[] {
  const names = new Map<string, ProgressSessionLite>()
  const lifts = new Map<string, Map<string, LiftSession>>()
  for (const session of sessions.sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0))) {
    const key = `${session.exerciseSource}:${session.exerciseId}`
    const named = names.get(key)
    if ((!named || byLiftDate(session, named) > 0) && session.exerciseName?.trim()) names.set(key, session)
    if (session.finishedAt < rangeStart) continue
    const workouts = lifts.get(key) ?? new Map<string, LiftSession>()
    const assisted = isAssistedExercise(session.exerciseId, session.exerciseSource)
    const best = bestOf(session, assisted)
    const existing = workouts.get(session.workoutId)
    if (existing) {
      if (better(best, existing.best, assisted)) existing.best = best
      existing.totalSets += session.totalSets
      if (!assisted) existing.totalVolume += session.totalVolume
      existing.sets = [...existing.sets ?? [], ...session.sets ?? []]
    } else {
      workouts.set(session.workoutId, { ...session, best, totalVolume: assisted ? 0 : session.totalVolume })
    }
    lifts.set(key, workouts)
  }
  return Array.from(lifts, ([key, workouts]) => {
    const history = [...workouts.values()].sort(byLiftDate)
    const { exerciseId, exerciseSource, best } = history.at(-1)!
    const exerciseName = names.get(key)?.exerciseName.trim()
      || (exerciseSource === 'global' && catalogue.get(exerciseId)?.name) || 'Unnamed exercise'
    return {
      key, exerciseId, exerciseSource, exerciseName, best, history, sessions: history.length,
      assisted: isAssistedExercise(exerciseId, exerciseSource),
      change: history.length > 1 ? setChange(history[0]!.best, best) : null,
    }
  }).sort((a, b) => b.history.at(-1)!.finishedAt - a.history.at(-1)!.finishedAt
    || (a.history.at(-1)!.orderIndex ?? 0) - (b.history.at(-1)!.orderIndex ?? 0) || a.key.localeCompare(b.key))
}

export function formatAverageBasis({ trainingWeeks, headlineVolume }: Pick<AllExercisesSummary, 'trainingWeeks' | 'headlineVolume'>): string {
  // The no-break space keeps "weeks" from wrapping alone on narrow phones.
  if (trainingWeeks) return `avg of ${trainingWeeks} training\u00a0${trainingWeeks === 1 ? 'week' : 'weeks'}`
  return headlineVolume === null ? 'no full training week' : 'this week so far'
}

// ── Strength Progression ────────────────────────────────────────────────────

// Lifts move a few percent at a time, so the axis follows the data instead of starting at 0.
export function strengthChartScale(values: number[], tickCount = 3, whole = false): { ticks: number[]; lo: number; hi: number } {
  if (!values.length) return { ticks: [0, 1], lo: 0, hi: 1 }
  const least = Math.min(...values)
  const most = Math.max(...values)
  const pad = whole ? 2 : 2.5
  const [min, max] = least === most ? [Math.max(0, least - pad), most + pad] : [least, most]
  const rough = whole ? Math.max(1, (max - min) / (tickCount - 1)) : (max - min) / (tickCount - 1)
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * magnitude >= rough && (!whole || Number.isInteger(candidate * magnitude)))! * magnitude
  const lo = Math.floor(min / step) * step
  const hi = Math.ceil(max / step) * step
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, index) => Math.round((lo + index * step) * 10_000) / 10_000)
  return { ticks, lo: ticks[0]!, hi: ticks.at(-1)! }
}

export function strengthDeltaLabel(firstKg: number, latestKg: number, firstDate: string, units: WeightUnits): string {
  const delta = Math.round((latestKg - firstKg) * 10_000) / 10_000
  if (!delta) return `No change since ${firstDate}`
  return `${delta > 0 ? '+' : '−'}${kgToDisplayWeight(Math.abs(delta), units)} ${units} since ${firstDate}`
}

export function formatBestSet(best: BestSet, units: WeightUnits): string {
  if (best.reps === null) return best.weight > 0 ? `${kgToDisplayWeight(best.weight, units)} ${units}` : '—'
  return best.weight > 0 ? `${kgToDisplayWeight(best.weight, units)} × ${best.reps}` : `${best.reps} ${best.reps === 1 ? 'rep' : 'reps'}`
}

const signed = (value: number, text: string) => `${value > 0 ? '+' : '−'}${text}`

// Null shows nothing; for assisted rows a minus means less help, so the sign is never coloured.
export function formatSetChange(change: ExerciseSummaryRow['change'], units: WeightUnits): string {
  if (!change) return ''
  if (!change.value) return 'same'
  const size = Math.abs(change.value)
  if (change.reps) return `${signed(change.value, `${kgToDisplayWeight(size, units)} ${units}`)} · ${formatSetChange({ unit: 'reps', value: change.reps }, units)}`
  return change.unit === 'kg'
    ? signed(change.value, `${kgToDisplayWeight(size, units)} ${units}`)
    : signed(change.value, `${size} ${size === 1 ? 'rep' : 'reps'}`)
}

export function formatCountChange(value: number): string {
  return value ? signed(value, String(Math.abs(value))) : 'same'
}

export function formatPercentChange(percent: number): string {
  const rounded = Math.round(percent)
  return rounded ? signed(rounded, `${Math.abs(rounded)}%`) : '0%'
}

export const previousPeriodLabel = (rangeDays: number) => rangeDays === 365 ? 'previous year' : `previous ${rangeDays} days`

export interface StrengthPoint {
  date: string
  timestamp: number
  [key: string]: number | string
}

export interface StrengthSeries {
  key: string
  exerciseName: string
  color: string
}

const SERIES_COLORS = ['#efe7dc', '#a89f98', '#c9bdb0', '#7f766f', '#5f5751']

const MAIN_LIFT_CATEGORIES: Category[] = ['chest', 'back', 'legs', 'shoulders']
const MAIN_LIFT_KEYS = new Set(exercises
  .filter(({ category, equipment }) => equipment === 'barbell' && MAIN_LIFT_CATEGORIES.includes(category))
  .map(({ id }) => `global:${id}`))

export function defaultStrengthKey(series: { key: string }[]): string | null {
  return (series.find(({ key }) => MAIN_LIFT_KEYS.has(key)) ?? series[0])?.key ?? null
}

export function aggregateStrengthProgression(
  sessions: ProgressSessionLite[],
  limit?: number,
): { data: StrengthPoint[]; series: StrengthSeries[] } {
  // Znajdź najczęściej trenowane ćwiczenia
  const exerciseCounts = new Map<string, { count: number; name: string }>()
  for (const s of sessions) {
    if (s.bestSetWeight <= 0) continue
    const key = `${s.exerciseSource}:${s.exerciseId}`
    const existing = exerciseCounts.get(key)
    if (existing) {
      existing.count++
    } else {
      exerciseCounts.set(key, { count: 1, name: s.exerciseName })
    }
  }

  const rankedExercises = [...exerciseCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count
      || a[1].name.localeCompare(b[1].name, 'en-US')
      || a[0].localeCompare(b[0]))

  const selectedExercises = limit === undefined
    ? rankedExercises
    : rankedExercises.slice(0, limit)

  if (selectedExercises.length === 0) return { data: [], series: [] }

  const topKeys = new Set(selectedExercises.map(([key]) => key))

  // Zgrupuj bestSetWeight per dzień per ćwiczenie
  const dayMap = new Map<string, { timestamp: number; weights: Map<string, number> }>()

  for (const s of sessions) {
    const key = `${s.exerciseSource}:${s.exerciseId}`
    if (!topKeys.has(key) || s.bestSetWeight <= 0) continue

    const d = new Date(s.finishedAt)
    const dayKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

    let day = dayMap.get(dayKey)
    if (!day) {
      day = { timestamp: s.finishedAt, weights: new Map() }
      dayMap.set(dayKey, day)
    }

    const current = day.weights.get(key) ?? 0
    if (s.bestSetWeight > current) {
      day.weights.set(key, s.bestSetWeight)
    }
  }

  // Zbuduj punkty danych posortowane chronologicznie
  const data: StrengthPoint[] = [...dayMap.entries()]
    .sort((a, b) => a[1].timestamp - b[1].timestamp)
    .map(([, day]) => {
      const point: StrengthPoint = {
        date: new Date(day.timestamp).toLocaleDateString('en-US', { day: 'numeric', month: 'short' }),
        timestamp: day.timestamp,
      }
      for (const [key, weight] of day.weights) {
        point[key] = weight
      }
      return point
    })

  const series: StrengthSeries[] = selectedExercises.map(([key, meta], i) => ({
    key,
    exerciseName: meta.name,
    color: SERIES_COLORS[i % SERIES_COLORS.length],
  }))

  return { data, series }
}

// ── Activity Heatmap ────────────────────────────────────────────────────────
