import { useEffect, useId, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { useAuthStore } from '../store/authStore'
import { useWorkoutStore } from '../store/workoutStore'

import { formatElapsedTime, formatSessionLength, restLeftMs } from '../shared/workoutDisplay'

export function ElapsedSessionTimer({ startedAt, className = '', minutes = false }: { startedAt: number; className?: string; minutes?: boolean }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(interval)
  }, [startedAt])

  return <span className={className} data-testid="elapsed-session-timer">{minutes ? formatSessionLength(startedAt, now) : formatElapsedTime(startedAt, now)}</span>
}

// The running workout as one row: name, time and the rest left; the whole row returns, its top edge is the rest line.
export default function ActiveWorkoutReturnBar() {
  const uid = useAuthStore((state) => state.user?.uid)
  const active = useWorkoutStore((state) => state.active)
  const review = useWorkoutStore((state) => !!state.displaced && state.displaced.uid === uid)
  const rest = useWorkoutStore((state) => state.restTimer)
  const location = useLocation()
  const navigate = useNavigate()
  const [now, setNow] = useState(() => Date.now())
  const id = useId()

  useEffect(() => {
    if (!rest) return
    const interval = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(interval)
  }, [rest])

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
  if (!active) return null

  const currentNow = rest ? Math.max(now, rest.startedAt) : now
  const leftMs = restLeftMs(rest, currentNow)
  const left = Math.ceil(leftMs / 1000)
  return (
    <section className="active-workout-return-bar" role="region" aria-label="Active workout">
      {rest && leftMs > 0 && <i className="active-workout-return-rest" aria-hidden="true" style={{ transform: `scaleX(${leftMs / (rest.totalSec * 1000)})` }} />}
      {/* Named from its own text when read, so the ticking clock needs no live region. */}
      <button type="button" onClick={() => navigate('/workout/new')} aria-labelledby={`${id}-action ${id}-name ${id}-time`}>
        <span id={`${id}-action`}>Resume</span>
        <span id={`${id}-name`} className="active-workout-return-name" title={active.label ?? undefined}>{active.label?.trim() || 'Workout'}</span>
        <span id={`${id}-time`} className="active-workout-return-time">
          {leftMs === 0 && <span aria-hidden="true">· </span>}
          <ElapsedSessionTimer className={leftMs > 0 ? 'sr-only' : undefined} startedAt={active.startedAt} />
          {leftMs > 0 && ` · rest ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}
        </span>
      </button>
    </section>
  )
}
