import { useEffect, useId, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { useAuthStore } from '../store/authStore'
import { useWorkoutStore, type ActiveWorkout } from '../store/workoutStore'

import { useRestClock } from '../hooks/useRestClock'
import { usePendingFinish } from '../hooks/usePendingFinish'
import { formatElapsedTime, restClock } from '../shared/workoutDisplay'
import RestLine from './workout/RestLine'

export function ElapsedSessionTimer({ startedAt, className = '', format = formatElapsedTime }: {
  startedAt: number
  className?: string
  format?: (start: number, now: number) => string
}) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [startedAt])

  return <span className={className} data-testid="elapsed-session-timer">{format(startedAt, now)}</span>
}

export default function ActiveWorkoutReturnBar() {
  const uid = useAuthStore((state) => state.user?.uid)
  const active = useWorkoutStore((state) => state.active)
  const review = useWorkoutStore((state) => !!state.displaced && state.displaced.uid === uid)
  const location = useLocation()
  const navigate = useNavigate()
  const hidden = location.pathname.startsWith('/workout/new') || location.pathname.startsWith('/dashboard')
  const closing = usePendingFinish(hidden ? undefined : uid)

  if (hidden || !uid) return null
  if (review) {
    return (
      <div className="active-workout-return-bar">
        <button type="button" onClick={() => navigate('/workout/new')}>Review local changes</button>
      </div>
    )
  }
  if (closing) {
    const busy = closing === 'unreadable' ? null : closing.busy
    return <div className="active-workout-return-bar">
      <button type="button" className="active-workout-pending" disabled={!!busy} onClick={() => navigate('/workout/new')}>
        {closing !== 'unreadable' && <span className="active-workout-return-name">{closing.session.label?.trim() || 'Workout'}</span>}
        <span role={busy ? 'status' : undefined}>{busy || (closing === 'unreadable' ? 'Check workout' : 'Check save')}</span>
      </button>
    </div>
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
