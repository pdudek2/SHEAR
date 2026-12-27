import { Link, useLocation, useParams } from 'react-router-dom'
import { readWorkoutResult } from '../../lib/savedWorkoutView'
import BrandMark from '../BrandMark'
import { Bone } from '../ui/PageSkeleton'

export default function WorkoutDetailSkeleton({ afterFinish = false }: { afterFinish?: boolean }) {
  const { id } = useParams()
  const { state } = useLocation()
  const saved = afterFinish || readWorkoutResult(state, id)
  return (
    <div className="workout-detail-page workout-detail-content" data-recap={saved ? 'loading' : 'archive-loading'}>
      <div className="recap-bar">
        {saved
          ? <Link to="/dashboard" replace aria-label="Back to Train" className="workout-detail-back"><BrandMark /></Link>
          : <Bone width="4rem" height="1rem" />}
        <Bone width="5.5rem" height="1rem" />
      </div>
      <div className="recap-hero">
        <span role="status">{saved ? 'Loading summary…' : 'Loading workout...'}</span>
        <div aria-hidden="true">
          <Bone width="45%" height="2.5rem" />
          <Bone width="20%" height="1.25rem" />
        </div>
      </div>
      <dl className="workout-summary-panel workout-detail-session-facts" aria-hidden="true">
        {['Sets', 'Reps', 'Volume'].map(label => (
          <div key={label}>
            <dt>{label}</dt>
            <dd><Bone height="1em" /></dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
