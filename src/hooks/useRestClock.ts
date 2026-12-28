import { useEffect, useEffectEvent, useState } from 'react'
import { followRest } from '../shared/workoutDisplay'

// The time, read again whenever the rest shows another second, until its end.
export function useRestClock(rest: { startedAt: number; totalSec: number } | null): number {
  const [now, setNow] = useState(() => Date.now())
  const follow = useEffectEvent(() => followRest(rest, now, setNow))

  useEffect(() => {
    if (!rest) return
    const { readNow, stop } = follow()
    const shown = () => { if (!document.hidden) readNow() }
    document.addEventListener('visibilitychange', shown)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', shown)
    }
  }, [rest])

  return now
}
