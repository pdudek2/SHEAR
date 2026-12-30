import { ChevronDown, LoaderCircle } from 'lucide-react'
import { workoutTitle } from '../../lib/workoutCopy'
import { type FinishSnapshot, setCount } from '../../shared/finishReview'
import { formatWorkoutDuration } from '../../shared/sessionDuration'
import { formatSavedWorkoutDate, savedBest } from '../../shared/workoutHistory'
import { useProfileStore } from '../../store/profileStore'
import BrandMark from '../BrandMark'
import ResultFacts from './ResultFacts'
import SetProgress from './SetProgress'

const focusWarning = (title: HTMLHeadingElement | null) => title?.focus({ preventScroll: true })

export default function WorkoutSaving({ workout, checking, onCheck }: {
  workout: FinishSnapshot
  checking?: boolean
  onCheck?: () => void
}) {
  const { profile } = useProfileStore()
  const units = profile?.units ?? 'kg'
  const { startedAt, finishedAt } = workout
  return (
    <div className="workout-detail-page workout-detail-content" data-recap="complete" data-saving>
      <div className="recap-bar">
        <span className="workout-detail-back"><BrandMark /></span>
        <time>{formatSavedWorkoutDate(startedAt)}</time>
      </div>
      <header className="recap-hero">
        {onCheck ? <h2 role="alert" tabIndex={-1} ref={focusWarning}>Save not confirmed</h2> : <h2>Workout</h2>}
        <div className="min-w-0">
          <h1>{workoutTitle(workout)}</h1>
          <strong>{formatWorkoutDuration(startedAt, finishedAt)}</strong>
        </div>
      </header>
      <ResultFacts workout={workout} units={units} />
      <SetProgress segments={workout.exercises.map(({ sets }) => ({ total: sets.length, done: sets.length }))} />
      <div className="workout-exercise-list">
        {workout.exercises.map((row, i) => <section key={i} className="workout-exercise-panel">
          <div className="workout-exercise-row">
            <span><strong>{row.name}</strong><small>{setCount(row.sets.length)}</small></span>
            <span className="workout-exercise-row-value tabular-nums">{savedBest(row, units)}</span>
            <ChevronDown size={16} aria-hidden="true" visibility="hidden" />
          </div>
        </section>)}
      </div>
      <button type="button" className="planner-primary-action workout-result-done" disabled={!onCheck} onClick={onCheck}>
        {onCheck ? 'Check save' : <><LoaderCircle size={18} aria-hidden="true" /><span role="status">{checking ? 'Checking save…' : 'Saving workout…'}</span></>}
      </button>
    </div>
  )
}
