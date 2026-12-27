import { pluralize } from '../lib/pluralize'
import { isAssistedExercise, leastAssistedSet } from './assistance'
import { estimatedOneRepMax } from './workoutDisplay'
import { exercises } from '../../data/exercises'
import { getEquipmentLabel, getMuscleLabel } from '../lib/exerciseLabels'
import { CATALOGUE_SESSION_LIMIT, progressExtras, summarizeLifts, formatSetChange, setChange, strengthChartScale, type BestSet, type ExerciseSummaryRow, type LiftSession } from './progress'
import { kgToDisplayWeight, type WeightUnits } from './weightUnits'
import { createLiftMatcher } from './workoutHistory'

export const sections = ['Overview', 'Exercises', 'Muscles'] as const
export const changes = ['Improved', 'Unchanged', 'Declined'] as const
export type Change = typeof changes[number]
export type Section = typeof sections[number]
export type Sort = 'Recent' | 'A–Z' | 'Biggest gain'
export const sortOptions = (comparable: boolean) => [
  { key: 'Recent', label: 'Recent' }, { key: 'A–Z', label: 'A–Z' },
  { key: 'Biggest gain', label: 'Biggest gain', disabled: !comparable },
] as const

export interface ResultsView {
  section: Section
  search: string
  sort: Sort
  filter: Change | null
  exercise: string | null
  metric: 'load' | 'volume'
  open: string[] | null
  muscle: string | null
  week: number | null
}

export const initialView: ResultsView = {
  section: 'Overview', sort: 'Recent', search: '', filter: null, exercise: null, metric: 'load', open: null,
  muscle: null, week: null,
}

const monthDay = { month: 'short', day: 'numeric' } as const
export const shortDate = (ms: number) => new Date(ms).toLocaleDateString('en-US', monthDay)
const volumeFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
export const volumeNumber = (kg: number, units: WeightUnits) => volumeFormat.format(kgToDisplayWeight(kg, units))

export function measureSet(best: BestSet, units: WeightUnits, assisted: boolean) {
  if (!best.weight && !assisted) return best.reps === null ? '—' : `${best.reps} ${best.reps === 1 ? 'rep' : 'reps'}`
  return `${kgToDisplayWeight(best.weight, units)} ${units}${assisted ? ' assist' : ''}${best.reps === null ? '' : ' × ' + best.reps}`
}

function gain(row: ExerciseSummaryRow) {
  return row.change ? row.change.value * (row.assisted && row.change.unit === 'kg' ? -1 : 1) : null
}

export function classify(row: ExerciseSummaryRow): Change | null {
  const delta = gain(row)
  return delta === null ? null : delta > 0 ? 'Improved' : delta < 0 ? 'Declined' : 'Unchanged'
}

export function changeCounts(rows: ExerciseSummaryRow[]) {
  return changes.map(label => ({ label, count: rows.filter(row => classify(row) === label).length }))
}

export function changeSegments(groups: ReturnType<typeof changeCounts>) {
  // Beyond 30 exercises the gaps would crowd out the segments on narrow phones.
  const individual = groups.reduce((sum, group) => sum + group.count, 0) <= 30
  return groups.flatMap(({ label, count }) => Array.from({ length: individual ? count : Number(count > 0) },
    (_, index) => ({ label, key: label + index, size: individual ? 1 : count })))
}

export function visibleLifts(rows: ExerciseSummaryRow[], view: ResultsView) {
  const match = view.search.trim() ? createLiftMatcher(view.search) : null
  const filtered = rows.filter(row => (!view.filter || classify(row) === view.filter) && (!match
    || match({ ...row, name: row.exerciseName })))
  if (view.sort === 'A–Z') filtered.sort((a, b) => a.exerciseName.localeCompare(b.exerciseName, 'en-US'))
  if (view.sort === 'Biggest gain') filtered.sort((a, b) => {
    if (!a.change || !b.change) return Number(!!b.change) - Number(!!a.change)
    if (a.change.unit !== b.change.unit) return a.change.unit === 'kg' ? -1 : 1
    return gain(b)! - gain(a)!
  })
  return filtered
}

export function describeChange(change: ExerciseSummaryRow['change'], units: WeightUnits) {
  return change?.value === 0 ? 'No change' : formatSetChange(change, units)
}

export function liftChart(row: ExerciseSummaryRow, metric: ResultsView['metric'], units: WeightUnits) {
  const reps = !row.assisted && row.history.every(s => !s.best.weight)
  const volume = metric === 'volume' && !row.assisted && !reps
  const name = reps ? 'Reps' : row.assisted ? 'Assistance' : 'Weight'
  const trend = row.history.map(s => volume ? kgToDisplayWeight(s.totalVolume, units) : reps ? s.best.reps : kgToDisplayWeight(s.best.weight, units))
  return {
    name, volume, hasVolume: !row.assisted && !reps,
    trend: trend.length > 1 && trend.every(v => v !== null) ? trend as number[] : [],
  }
}

const byId = new Map(exercises.map(exercise => [exercise.id, exercise]))
export function liftDetail(row: ExerciseSummaryRow, metric: ResultsView['metric'], units: WeightUnits) {
  const last = row.history.at(-1)!
  const meta = row.exerciseSource === 'global' ? byId.get(row.exerciseId) : undefined
  const muscles = (meta?.muscles ?? last.muscleGroups).map((muscle, index) => index ? getMuscleLabel(muscle).toLowerCase() : getMuscleLabel(muscle))
  const subtitle = [getEquipmentLabel(meta?.equipment ?? last.equipment ?? ''), muscles.join(', ')].filter(Boolean).join(' · ')
  const chart = liftChart(row, metric, units)
  const first = row.history[0]!
  const spansYears = new Date(first.finishedAt).getFullYear() !== new Date(last.finishedAt).getFullYear()
  const dates = new Intl.DateTimeFormat('en-US', spansYears ? { ...monthDay, year: 'numeric' } : monthDay)
  const date = (ms: number) => Number.isFinite(new Date(ms).getTime()) ? dates.format(ms) : '—'
  const value = (s: LiftSession) => chart.volume ? `${volumeNumber(s.totalVolume, units)} ${units}` : measureSet(s.best, units, row.assisted)
  const delta = (first: LiftSession, latest: LiftSession) => describeChange(chart.volume
    ? { unit: 'kg', value: Math.round((latest.totalVolume - first.totalVolume) * 10000) / 10000 }
    : setChange(first.best, latest.best), units)
  const change = row.sessions > 1 && !row.historyLimited ? delta(first, last) : ''
  const difference = row.historyLimited
    ? `Latest ${row.sessions} ${pluralize(row.sessions, 'session', 'sessions')}`
    : change && `${change} since ${date(first.finishedAt)}`
  return {
    subtitle, ...chart, value: value(last), difference,
    start: date(first.finishedAt), end: date(last.finishedAt),
    sessions: row.history.map((session, index) => ({
      ...session, date: date(session.finishedAt), value: value(session),
      difference: index ? delta(row.history[index - 1]!, session) : '',
    })).reverse(),
  }
}

export function chartPoints(values: number[], large = false, whole = false) {
  const width = 280
  const height = 106
  const { lo, hi, ticks } = strengthChartScale(values, 3, whole)
  const y = (value: number) => height - (value - lo) / (hi - lo || 1) * height
  const points = values.map((value, i) => ({ x: i * width / (values.length - 1 || 1), y: y(value) }))
  const markers = !large ? points.slice(-1) : (points.length - 1) * 10 > width ? [points[0]!, points.at(-1)!] : points
  const frame = large ? [-60, -15, 360, 136] as const : [-12, -14, 305, 134] as const

  function select(x: number, y: number, boxWidth: number, boxHeight: number) {
    const [left, top, w, h] = frame
    const scale = Math.min(boxWidth / w, boxHeight / h)
    if (scale <= 0) return null
    const px = (x - boxWidth / 2) / scale + left + w / 2
    const py = (y - boxHeight / 2) / scale + top + h / 2
    let best = 16 ** 2
    let index: number | null = null
    for (const [i, point] of points.entries()) {
      const distance = (point.x - px) ** 2 + (point.y - py) ** 2
      if (distance <= best) {
        best = distance
        index = i
      }
    }
    return index
  }

  return {
    markers, viewBox: frame.join(' '), select,
    line: points.map(p => `${p.x},${p.y}`).join(' '), ticks: ticks.map(value => ({ value, y: y(value) })),
  }
}

export function barCeiling(values: number[]) {
  const max = Math.max(1, ...values)
  const step = 10 ** Math.floor(Math.log10(max))
  return Math.ceil(max / step) * step
}

type CatalogueSession = {
  id: string; workoutId: string; startedAt: number; finishedAt?: number; label: string | null
  bestSetWeight: number; bestSetReps: number; totalSets: number; totalVolume: number; sets: { weight: number; reps: number }[]
}

export function catalogueHistory(exerciseId: string, source: string, sessions: CatalogueSession[],
  record: { totalSessions: number; maxWeight: number; maxReps: number } | null | undefined, units: WeightUnits) {
  if (sessions.length >= CATALOGUE_SESSION_LIMIT && (!record || record.totalSessions < sessions.length)) {
    return `${sessions.length}+ sessions overall`
  }
  const count = Math.max(record?.totalSessions ?? 0, sessions.length)
  const total = `${count} ${pluralize(count, 'session', 'sessions')} total`
  if (!record) return total
  if (isAssistedExercise(exerciseId, source)) {
    // Older records contain the most help. A partial history cannot establish an all-time best.
    if (sessions.length !== record.totalSessions || sessions.some(session => !session.sets.length)) return total
    const best = leastAssistedSet(sessions.flatMap(session => session.sets))
    return best ? `${total} · best ${measureSet(best, units, true)}` : total
  }
  const { maxWeight: weight, maxReps: reps } = record
  const best = `${total} · best ${measureSet({ weight, reps }, units, false)}`
  return weight > 0 ? `${best} · est. max ${kgToDisplayWeight(estimatedOneRepMax(weight, reps), units)} ${units}` : best
}

export function catalogueLift(exerciseId: string, exerciseSource: 'global' | 'user', exerciseName: string,
  meta: { equipment?: string; muscles?: readonly string[] } | null | undefined, sessions: CatalogueSession[], days: number,
  record?: { totalSessions: number } | null, now = Date.now()) {
  const cutoff = now - days * 86_400_000
  const visible = sessions.filter(s => (s.finishedAt ?? s.startedAt) >= cutoff)
  const row = summarizeLifts(visible.map(s => ({
    ...s, ...progressExtras({ ...s, bestSetReps: s.bestSetReps || undefined },exerciseId,exerciseSource),
    exerciseId, exerciseSource, exerciseName, finishedAt: s.finishedAt ?? s.startedAt, label: s.label ?? undefined,
    muscleGroups: [...meta?.muscles ?? []], equipment: meta?.equipment,
  })))[0]
  if (row && visible.length >= CATALOGUE_SESSION_LIMIT && sessions.length !== record?.totalSessions) {
    return { ...row, historyLimited: true, change: null }
  }
  return row
}
