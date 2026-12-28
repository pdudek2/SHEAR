import { useEffect, useEffectEvent, useState } from 'react'
import { AppState } from 'react-native'
import { followRest } from '../../src/shared/workoutDisplay'
import type { Rest } from './restClock'

// The time while `runs`, read again whenever the rest shows another second, until its end; without a rest, or after it,
// every `otherwiseMs`.
export function useRestClock(rest: Rest | null, runs = true, otherwiseMs: number | null = null): number {
  const [read, setRead] = useState(() => ({ rest, runs, now: Date.now() }))
  if (read.rest !== rest || read.runs !== runs) setRead({ rest, runs, now: Date.now() })
  const follow = useEffectEvent(() => followRest(rest, read.now, (now) => setRead({ rest, runs, now }), otherwiseMs))
  useEffect(() => {
    if (!runs) return
    const { readNow, stop } = follow()
    // Timers do not count the time the phone sleeps.
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') readNow() })
    return () => { stop(); subscription.remove() }
  }, [rest, runs])
  return read.now
}
