import { useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { useRestClock } from '../../hooks/useRestClock'
import { restClock, restJustEnded } from '../../shared/workoutDisplay'
import { workoutMove } from '../../shared/workoutPress'
import RestLine from './RestLine'

interface RestTimerBarProps {
  rest: { startedAt: number; totalSec: number }
  onAddTime: (deltaSec: number) => void
  onSkip: () => void
  variant?: 'full' | 'compact'
  label: string
}

export default function RestTimerBar({ rest, onAddTime, onSkip, variant = 'full', label }: RestTimerBarProps) {
  const now = useRestClock(rest)
  const onSkipRef = useRef(onSkip)
  const { finished, text } = restClock(rest, now)

  useEffect(() => {
    onSkipRef.current = onSkip
  }, [onSkip])

  useEffect(() => {
    if (!finished) return
    if (restJustEnded(rest, Date.now()) && 'vibrate' in navigator) navigator.vibrate([120, 60, 120])
    const timeout = window.setTimeout(() => onSkipRef.current(), 3500)
    return () => window.clearTimeout(timeout)
  }, [finished, rest])

  return (
    <motion.div
      key="rest-timer-bar"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.14, ease: 'easeOut' }}
      className="rest-timer-bar"
      data-finished={finished}
      data-variant={variant}
      role="status"
      aria-live={finished ? 'polite' : 'off'}
    >
      <div className="rest-timer-progress" aria-hidden="true">
        <RestLine rest={rest} now={now} className="rest-timer-progress-fill" />
      </div>
      <div className="rest-timer-content">
        <div className="rest-timer-label">
          {finished ? (
            <span>Ready — time for the next set</span>
          ) : (
            <>
              <span style={{ color: 'var(--muted)' }}>{label}</span>
              <span className="rest-timer-value tabular-nums">{text}</span>
            </>
          )}
        </div>
        {!finished ? (
          <>
            {variant === 'full' && (
              <button
                type="button"
                onClick={() => onAddTime(30)}
                className="rest-timer-action"
                aria-label="Add 30 seconds"
              >
                +30 s
              </button>
            )}
            <button
              type="button"
              onClick={workoutMove(onSkip)}
              className="rest-timer-action rest-timer-skip"
              aria-label="Skip rest"
            >
              Skip
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={workoutMove(onSkip)}
            className="rest-timer-action rest-timer-skip"
            aria-label="Close"
          >
            OK
          </button>
        )}
      </div>
    </motion.div>
  )
}
