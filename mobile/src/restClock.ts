import { useSyncExternalStore } from 'react'
import { springAt } from '../../src/shared/motion'
import type { RunningRest } from '../../src/shared/workoutDisplay'

export type Rest = RunningRest

// One rest per process, shared by the session screen and the running-workout row on other tabs.
let current: Rest | null = null
const listeners = new Set<() => void>()

export function getRest() { return current }
export function setRest(next: Rest | null) {
  if (next === current) return
  current = next
  listeners.forEach((listener) => listener())
}
export function extendRest(seconds: number) {
  if (current) setRest({ ...current, totalSec: current.totalSec + seconds })
  return current
}
export function useRest() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, getRest)
}

// The rest line from the moment `at`: `line` of it is left and empties up to the end of the rest, and `lag` is how far
// below that it still shows, closing at `speed` a second.
export type RestRun = { startedAt: number; totalSec: number; at: number; line: number; lag: number; speed: number }
export const REST_OMEGA = 24

// Added time and a new rest go on from what `last` shows. Without it the line starts from the time left.
export function restRun(rest: Pick<Rest, 'startedAt' | 'totalSec'>, now: number, last: RestRun | null): RestRun {
  const left = ({ startedAt, totalSec }: Pick<Rest, 'startedAt' | 'totalSec'>) => Math.min(1, Math.max(0, (startedAt + totalSec * 1000 - now) / (totalSec * 1000)))
  const line = left(rest)
  const from = last && springAt(last.lag, last.speed, REST_OMEGA, (now - last.at) / 1000)
  const lag = from ? left(last) + from.x - line : 0
  const fills = line > 0 && lag < 0
  return { startedAt: rest.startedAt, totalSec: rest.totalSec, at: now, line, lag: fills ? lag : 0, speed: fills ? from!.v : 0 }
}
