import { workoutTitle } from '../lib/workoutCopy'
import { bestSet } from './workoutDisplay'
import { isAssistedExercise, workoutVolume } from './progress'
import { formatCompactVolume, kgToDisplayWeight, type WeightUnits } from './weightUnits'

interface ReadWorkout {
  label?: string | null
  startedAt: number
  exercises: { exerciseId?: string; exerciseSource?: 'global' | 'user'; name: string; sets: { weight: number; reps: number }[] }[]
}

export function lastWorkoutRead(workout: ReadWorkout, units: WeightUnits) {
  const started = new Date(workout.startedAt)
  const day = `${started.toLocaleDateString('en-US', { weekday: 'short' })} ${started.getDate()}`
  const sets = workout.exercises.flatMap(({ name, exerciseId, exerciseSource, sets }) =>
    sets.map(set => ({ ...set, name, exerciseId, exerciseSource, assisted: isAssistedExercise(exerciseId, exerciseSource) })))
  const top = bestSet(sets.filter(set => !set.assisted)) ?? bestSet(sets, sets[0]?.exerciseId, sets[0]?.exerciseSource)
  const volume = workoutVolume(workout.exercises)
  return {
    eyebrow: `Last workout · ${workoutTitle(workout)}, ${day}`,
    title: top ? `${top.name}: ${kgToDisplayWeight(top.weight, units)} ${units}${top.assisted ? ' assist' : ''} × ${top.reps}` : workoutTitle(workout),
    body: `${sets.length} ${sets.length === 1 ? 'set' : 'sets'} across ${workout.exercises.length} ${workout.exercises.length === 1 ? 'exercise' : 'exercises'}, ${formatCompactVolume(volume, units)} in total.`,
  }
}

export function coachRead(workouts: ReadWorkout[], index: number, units: WeightUnits) {
  const current = workouts[index]
  if (!current) return null
  const changes = current.exercises.flatMap(lift => {
    if (!lift.exerciseId || isAssistedExercise(lift.exerciseId, lift.exerciseSource ?? 'global')) return []
    const before = workouts.slice(index + 1).flatMap(w => w.exercises).find(other =>
      other.exerciseId === lift.exerciseId && (other.exerciseSource ?? 'global') === (lift.exerciseSource ?? 'global') && other.sets.length)
    const previous = before && bestSet(before.sets)?.weight
    const latest = bestSet(lift.sets)?.weight
    if (!previous || !latest) return []
    const difference = Number((kgToDisplayWeight(latest, units) - kgToDisplayWeight(previous, units)).toFixed(4))
    if (!difference) return []
    return [{ name: lift.name, change: Math.abs(difference) + ' ' + units + (difference > 0 ? ' more' : ' less') }]
  }).slice(0, 2)
  const title = workoutTitle(current)
  const date = new Date(current.startedAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const summary = lastWorkoutRead(current, units)
  const message = changes.length ? 'You lifted ' + changes.map(c => c.change + ' on ' + c.name).join(' and ') + '.' : summary.body
  return { title, date, changes, summary, question: 'Review ' + title + ' (' + date + '). ' + message.replace(/^You lifted/, 'I lifted') + ' What should I do next?' }
}
