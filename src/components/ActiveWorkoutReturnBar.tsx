import { useEffect, useId, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { useAuthStore } from '../store/authStore'
import { useWorkoutStore, type ActiveWorkout } from '../store/workoutStore'

import { useRestClock } from '../hooks/useRestClock'
import { formatElapsedTime, formatSessionLength, restClock } from '../shared/workoutDisplay'
import RestLine from './workout/RestLine'

export function ElapsedSessionTimer({ startedAt, className = '', minutes = false }: { startedAt: number; className?: string; minutes?: boolean }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [startedAt])

  return <span className={className} data-testid="elapsed-session-timer">{minutes ? formatSessionLength(startedAt, now) : formatElapsedTime(startedAt, now)}</span>
}

export default function ActiveWorkoutReturnBar() {
  const uid = useAuthStore((state) => state.user?.uid)
  const active = useWorkoutStore((state) => state.active)
  const review = useWorkoutStore((state) => !!state.displaced && state.displaced.uid === uid)
  const location = useLocation()
  const navigate = useNavigate()

  if (
    location.pathname.startsWith('/workout/new')
    // Train offers Resume as its main button instead.
    || location.pathname.startsWith('/dashboard')
    || !uid
  ) return null
  if (review) {
    return (
      <div className="active-workout-return-bar">
        <button type="button" onClick={() => navigate('/workout/new')}>Review local changes</button>
      </div>
    )
  }
  return active && <RunningWorkoutRow active={active} />
}

// The running workout as one row: name, time and the rest left; the whole row returns, its top edge is the rest line.
function RunningWorkoutRow({ active }: { active: ActiveWorkout }) {
  const timer = useWorkoutStore((state) => state.restTimer)
  const now = useRestClock(timer)
  const navigate = useNavigate()
  const id = useId()
  const clock = timer && restClock(timer, now)
  const rest = clock?.finished ? null : timer
  return (
    <section className="active-workout-return-bar" role="region" aria-label="Active workout">
      {rest && <RestLine rest={rest} now={now} className="active-workout-return-rest" />}
      {/* Named from its own text when read, so the ticking clock needs no live region. */}
      <button type="button" onClick={() => navigate('/workout/new')} aria-labelledby={`${id}-action ${id}-name ${id}-time`}>
        <span id={`${id}-action`}>Resume</span>
        <span id={`${id}-name`} className="active-workout-return-name" title={active.label ?? undefined}>{active.label?.trim() || 'Workout'}</span>
        <span id={`${id}-time`} className="active-workout-return-time">
          {!rest && <span aria-hidden="true">· </span>}
          <ElapsedSessionTimer className={rest ? 'sr-only' : undefined} startedAt={active.startedAt} />
          {rest && ` · rest ${clock!.text}`}
        </span>
      </button>
    </section>
  )
}
