import { exercises, createExerciseMatcher } from '../../data/exercises'
import { isAssistedExercise, workoutVolume } from './progress'
import { kgToDisplayWeight, type WeightUnits } from './weightUnits'

// History list formatting shared by web and native, so both show the same dates and month groups.
export interface WorkoutMonthGroup<T> {
  key: string
  label: string
  workouts: T[]
}

export function groupWorkoutsByMonth<T extends { workout: { startedAt: number } }>(workouts: T[]): WorkoutMonthGroup<T>[] {
  const groups: WorkoutMonthGroup<T>[] = []
  for (const item of workouts) {
    const date = new Date(item.workout.startedAt)
    const key = `${date.getFullYear()}-${date.getMonth()}`
    const current = groups.at(-1)
    if (current?.key === key) current.workouts.push(item)
    else {
      const label = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(item.workout.startedAt)
      groups.push({ key, label: label.charAt(0).toLocaleUpperCase('en-US') + label.slice(1), workouts: [item] })
    }
  }
  return groups
}

export function formatSavedWorkoutDate(startedAt: number): string {
  return new Date(startedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatHistoryDate(timestamp: number): string {
  const date = new Date(timestamp)
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return `${weekdays[date.getDay()]}, ${date.getDate()}`
}

type Lift = { name: string; exerciseId?: string; exerciseSource?: 'global' | 'user' }
type LoggedLift = Lift & { sets: { weight: number; reps: number }[] }
type HistoryWorkout = { startedAt: number; label?: string | null; exercises: LoggedLift[] }

const catalogue = new Map(exercises.map(exercise => [exercise.id, exercise]))

export function createLiftMatcher(search: string) {
  const matches = createExerciseMatcher(search)
  return (exercise: Lift) => {
    if (matches(exercise)) return true
    if (exercise.exerciseSource === 'user' || !exercise.exerciseId) return false
    const current = catalogue.get(exercise.exerciseId)
    return !!current && matches(current)
  }
}

export function savedBest(exercise: LoggedLift, units: WeightUnits, showUnits = true) {
  const assisted = isAssistedExercise(exercise.exerciseId, exercise.exerciseSource ?? 'global')
  const best = exercise.sets.reduce<LoggedLift['sets'][number] | null>((top, set) => {
    if (!top || top.weight === set.weight) return !top || top.reps < set.reps ? set : top
    return (assisted ? set.weight < top.weight : set.weight > top.weight) ? set : top
  }, null)
  if (!best) return '—'
  if (best.weight === 0 && !assisted) return best.reps === 1 ? '1 rep' : `${best.reps} reps`
  return `${kgToDisplayWeight(best.weight, units)}${showUnits ? ' ' + units : ''}${assisted ? ' assist' : ''} × ${best.reps}`
}

export const periods = [
  { key: '30', label: '30 days' },
  { key: '90', label: '90 days' },
  { key: '365', label: 'Year' },
] as const
export const historyPeriods = [...periods, { key: 'all', label: 'All' }] as const

export interface DerivedWorkout<T extends HistoryWorkout> {
  workout: T
  totalSets: number
  totalReps: number
  totalVolume: number
  categories: Set<string>
}

export type HistoryRange = '30' | '90' | '365' | 'all'

export function deriveWorkout<T extends HistoryWorkout>(workout: T, exerciseMap: ReadonlyMap<string, { category?: string }>): DerivedWorkout<T> {
  const categories = new Set<string>()
  let totalSets = 0
  let totalReps = 0
  const totalVolume = workoutVolume(workout.exercises)
  for (const exercise of workout.exercises) {
    totalSets += exercise.sets.length
    for (const set of exercise.sets) {
      totalReps += set.reps
    }
    if (exercise.exerciseId) {
      const category = exerciseMap.get(`${exercise.exerciseSource ?? 'global'}:${exercise.exerciseId}`)?.category
      if (category) categories.add(category)
    }
  }
  return { workout, totalSets, totalReps, totalVolume, categories }
}

export function filterWorkouts<T extends HistoryWorkout>(
  workouts: DerivedWorkout<T>[],
  filters: { range: HistoryRange; rangeAnchorMs: number; search: string; category: string | null },
) {
  const days = filters.range === 'all' ? null : Number(filters.range)
  const cutoff = days === null ? 0 : filters.rangeAnchorMs - days * 86_400_000
  const search = filters.search.trim().toLocaleLowerCase('en-US')
  const match = search ? createLiftMatcher(search) : null
  return workouts.flatMap((row) => {
    const { workout, categories } = row
    if (workout.startedAt < cutoff || (filters.category && !categories.has(filters.category))) return []
    const matches = match ? workout.exercises.filter(match) : []
    if (search && !matches.length && !workout.label?.toLowerCase().includes(search)) return []
    return [{ ...row, matches }]
  })
}
