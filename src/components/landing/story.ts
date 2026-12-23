import { EXAMPLE_DAY, landingToday } from '../../shared/landingDay'
import { COLD_FACTOR } from '../../shared/compression'
import { planCut } from '../../shared/sessionCut'

// The landing is one workout: the plan day is cut to 30 minutes on the first screen and logged on the third.
export const STORY_MIN = 30

// The door's opening for a time, the same everywhere on the page: 70 minutes stands open, none left is the red edge alone.
export const doorAt = (min: number) => Math.max(-0.27, Math.min(1.15, (min - 15) / 55))

// Everything the scroll moves follows it softly, so a wheel that jumps still gives one unbroken movement.
export const FOLLOW = { visualDuration: 0.4, bounce: 0 }

export const ramp = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

const HOLD = 0.8
// Holds on every time and moves between them, so a scroll stops at each version long enough to read it.
export function timeAt(progress: number, times: readonly number[]): number {
  const step = Math.min(1, Math.max(0, progress)) * (2 * times.length - 2 + HOLD)
  const at = Math.min(times.length - 1, Math.floor(step / 2))
  const next = times[at + 1]
  return next === undefined ? times[at]! : times[at]! + (next - times[at]!) * ramp(HOLD, 2, step % 2)
}

const today = landingToday(EXAMPLE_DAY, STORY_MIN)

// Last time's sets, one rep or a plate below today.
const LAST: Record<string, [number, number]> = {
  'bench-press': [77.5, 6], 'lat-pulldown': [60, 9], ohp: [40, 7], 'db-lateral-raise': [10, 14], 'tricep-pushdown': [25, 11], 'db-curl': [12, 11],
}

export const WORKOUT = today.blocks.flatMap((block) => block.items).filter((item) => item.sets > 0).map((item) => {
  const { exerciseId, name, reps, weight } = EXAMPLE_DAY.exercises[item.index]!
  const [lastWeight, lastReps] = LAST[exerciseId]!
  return { exerciseId, name, reps, weight, sets: item.sets, last: { weight: lastWeight, reps: lastReps } }
})
export const WORKOUT_SETS = WORKOUT.reduce((sum, exercise) => sum + exercise.sets, 0)

// Minutes left after each logged set, from the session engine of the app.
export const MINUTES_LEFT = Array.from({ length: WORKOUT_SETS + 1 }, (_, logged) => {
  let done = logged
  const exercises = WORKOUT.map(({ exerciseId, sets }) => ({ exerciseId, exerciseSource: 'global' as const, sets: Array.from({ length: sets }, () => ({ done: done-- > 0 })) }))
  const compression = {
    v: 1 as const, budgetMin: STORY_MIN, mode: 'straight' as const, shortRest: today.shortRest, estimateMin: today.estimateSec / 60, fullEstimateMin: today.fullEstimateSec / 60,
    factor: COLD_FACTOR, samples: 0, calibration: 'none' as const, readiness: null, exercises: [],
  }
  return Math.round(planCut({ startedAt: 0, exercises, compression }, { leftMin: null, clock: false, straight: true }, 0).result.fullEstimateSec / 60)
})
