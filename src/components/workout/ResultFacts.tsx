import type { WorkoutSummary } from '../../lib/workoutService'
import { pluralize } from '../../lib/pluralize'
import { workoutSetCount } from '../../shared/workoutLimits'
import { workoutVolume } from '../../shared/progress'
import { formatCompactVolume, kgToDisplayWeight, type WeightUnits } from '../../shared/weightUnits'

export default function ResultFacts({ workout, units, editing = false, duration }: {
  workout: Pick<WorkoutSummary, 'exercises' | 'sessionSetCount'>
  units: WeightUnits
  editing?: boolean
  duration?: string | null
}) {
  const count = workoutSetCount(workout.exercises)
  const total = editing ? undefined : workout.sessionSetCount
  const reps = workout.exercises.reduce((sum, exercise) =>
    sum + exercise.sets.reduce((value, set) => value + set.reps, 0), 0)
  const volume = workoutVolume(workout.exercises)
  const value = kgToDisplayWeight(volume, units).toLocaleString('en-US')
  return (
    <dl className="workout-summary-panel workout-detail-session-facts" aria-label="Workout summary">
      {editing && duration && <div><dt>Time</dt><dd>{duration}</dd></div>}
      <div>
        <dt>{total ? 'Sets' : pluralize(count, 'Set', 'Sets')}</dt>
        <dd>{count}{total && <span className="session-total"> / {total}</span>}</dd>
      </div>
      <div>
        <dt>{pluralize(reps, 'Rep', 'Reps')}</dt>
        <dd>{reps}</dd>
      </div>
      <div>
        <dt>Volume{!editing && <span aria-hidden="true"> · {units}</span>}</dt>
        <dd>{editing ? formatCompactVolume(volume, units) : (
          <><span className="sr-only">{value} {units}</span><span aria-hidden="true">{value}</span></>
        )}</dd>
      </div>
    </dl>
  )
}
