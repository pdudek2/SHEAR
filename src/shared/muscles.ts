import { exercises } from '../../data/exercises'
import { getMuscleLabel } from '../lib/exerciseLabels'
import type { AllExercisesSummary, ExerciseSummaryRow } from './progress'
import type { ResultsView } from './results'
import { formatWeekRange, getWeekDates, startOfWeek } from './week'

const catalogue = new Map(exercises.map(item => [item.id, item]))
export const counted = (n: number) => n > 0 && n < 0.05 ? '<0.1' : String(Math.round(n * 10) / 10)
const empty = () => ({ primary: 0, assisting: 0, sets: 0 })
type Count = ReturnType<typeof empty>
type Source = Count & { row: ExerciseSummaryRow; ids: string[] }
type Workout = { id: string; label: string; date: number; sets: number }

export function muscleReport(summary: AllExercisesSummary, muscle: string | null, week: number | null) {
  const { weeks, trainingStarts } = summary
  const current = weeks.at(-1)?.weekStart
  const selected = week !== null && weeks.some(w => w.weekStart === week) ? week : trainingStarts.length ? null : current ?? null
  const average = selected === null
  const divisor = average ? trainingStarts.length : 1
  const included = new Set(average ? trainingStarts : [selected])
  const totals = new Map<string, Count>()
  const timeline = new Map<number, Count>()
  const sources = new Map<string, Source>()
  const workouts = new Map<string, Workout>()
  let example: { name: string; sets: number; groups: string[] } | null = null

  function add<K>(map: Map<K, Count>, key: K, primary: boolean, value: number) {
    const count = map.get(key) ?? empty()
    count[primary ? 'primary' : 'assisting'] += value
    count.sets += value
    map.set(key, count)
  }

  for (const row of summary.exercises) {
    const global = row.exerciseSource === 'global' ? catalogue.get(row.exerciseId) : undefined
    for (const session of row.history) {
      if ((global?.category ?? session.category) === 'cardio' || !session.totalSets) continue
      const groups = [...new Set((global?.muscles ?? session.muscleGroups).filter(Boolean))]
      if (!groups.length) continue
      const monday = startOfWeek(new Date(session.finishedAt)).getTime()
      const index = muscle ? groups.indexOf(muscle) : -1
      if (index >= 0) add(timeline, monday, index === 0, session.totalSets * (index ? 0.5 : 1))
      if (!included.has(monday)) continue
      const id = session.workoutId
      const workout = workouts.get(id) ?? { id, label: session.label || 'Workout', date: session.finishedAt, sets: 0 }
      workout.sets += session.totalSets
      workouts.set(id, workout)
      groups.forEach((name, i) => add(totals, name, !i, session.totalSets * (i ? 0.5 : 1)))
      if (muscle && index < 0) continue
      if (!example || session.totalSets > example.sets) example = { name: row.exerciseName, sets: session.totalSets, groups }
      if (!muscle) continue
      const source = sources.get(row.key) ?? { ...empty(), row, ids: [] }
      source.ids.push(id)
      sources.set(row.key, source)
      add(sources, row.key, !index, session.totalSets * (index ? 0.5 : 1))
    }
  }
  const mean = (count: Count) => ({ sets: count.sets / divisor, primary: count.primary / divisor, assisting: count.assisting / divisor })
  const rows = Array.from(totals, ([muscle, count]) => ({ muscle, label: getMuscleLabel(muscle), ...mean(count) }))
    .sort((a, b) => b.sets - a.sets || a.label.localeCompare(b.label))
  const bars = weeks.map(w => ({ ...w, ...(timeline.get(w.weekStart) ?? empty()), selected: w.weekStart === selected }))
  const lifts = Array.from(sources.values(), source => {
    const role = source.primary && source.assisting ? 'Primary + assisting' : source.primary ? 'Primary' : 'Assisting'
    const sets = source.primary + source.assisting * 2
    const detail = average ? role : role + ' · ' + sets + (sets === 1 ? ' set' : ' sets') + (!source.primary ? ' × ½' : '')
    return { ...source, detail, sets: source.sets / divisor }
  }).sort((a, b) => b.sets - a.sets || a.row.exerciseName.localeCompare(b.row.exerciseName))
  const label = average ? 'Weekly average' : selected === current ? 'This week' : formatWeekRange(getWeekDates(new Date(selected ?? 0)))
  return {
    average, selected, current, label, rows, bars, lifts, example, count: mean(totals.get(muscle ?? '') ?? empty()),
    peak: Math.max(2, Math.ceil(Math.max(...bars.map(b => b.sets)) / 2) * 2),
    basis: trainingStarts.length + ' full training ' + (trainingStarts.length === 1 ? 'week' : 'weeks'),
    unit: average ? 'Sets / week' : 'Sets',
    workouts: [...workouts.values()].sort((a, b) => b.date - a.date),
  }
}

export interface MuscleProps {
  summary: AllExercisesSummary
  view: ResultsView
  update: (patch: Partial<ResultsView>) => void
  open: (row: ExerciseSummaryRow, ids?: string[]) => void
  select: (muscle: string) => void
  workout: (id: string) => void
}
