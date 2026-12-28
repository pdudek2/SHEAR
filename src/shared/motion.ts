// One set of motion values for web (framer-motion) and native (RN Animated, Reanimated): springs as stiffness/damping/mass.
export const SPRING = {
  // Press feedback, chips, toggles.
  tap: { stiffness: 600, damping: 42, mass: 0.7 },
  // Sheets and dialogs.
  sheet: { stiffness: 380, damping: 38, mass: 0.9 },
  // Rows moving, gaps closing, progress and cut lines; framer's visualDuration 0.4, bounce 0. Never bounces.
  layout: { stiffness: 171, damping: 26.2, mass: 1 },
  // The tick of a logged set; one element at a time.
  reward: { stiffness: 420, damping: 22, mass: 0.8 },
} as const

// Seconds, for framer; exits are faster than entries.
export const FADE = { in: 0.18, out: 0.12 } as const
export const EASE = { out: [0.2, 0.8, 0.2, 1], in: [0.4, 0, 1, 1] } as const
// Enter offset in px, from where the thing lives.
export const RISE = 8

// Today moves the remaining rows through the gap between fade-out and fade-in, in milliseconds.
// `rows` and `mark` are springs without bounce, as their angular frequency; rows stand still after `settle`.
export const TODAY_MOTION = {
  leave: 126, shift: 105, settle: 420, enter: 312, reveal: 145, line: 245,
  ease: [0.22, 0.74, 0.18, 1],
  rows: 24, mark: 18, catch: 40,
} as const

// Offset from rest and speed (per second) of a critically damped spring, `t` seconds after it had `x0` and `v0`.
// Reanimated's own spring drops speed that points away from a new target, so both platforms use this one.
export function springAt(x0: number, v0: number, omega: number, t: number) {
  'worklet'
  const pull = v0 + omega * x0
  const decay = Math.exp(-omega * t)
  return { x: (x0 + pull * t) * decay, v: (v0 - omega * pull * t) * decay }
}

export const omegaOf = ({ stiffness, mass }: { stiffness: number; mass: number }) => Math.sqrt(stiffness / mass)

// When Today's rows set off. Only rows at rest wait for a name to fade; a change on the way goes on from where they are.
export function rowsStart(now: number, last: number, fading: boolean) {
  'worklet'
  if (now < last) return last
  return now < last + TODAY_MOTION.settle || !fading ? now : now + TODAY_MOTION.shift
}

export const SHEET_DRAG_ELASTIC = 0.6

// Speed (per second) of a finger at its release, given as its last point: since it last stood still or turned back.
export function flingSpeed(track: readonly { t: number; y: number }[]): number {
  const last = track.at(-1)
  if (!last) return 0
  let first = last
  for (const point of track.slice(0, -1).reverse()) {
    if (last.t - point.t > 80 || (first.y - point.y) * (last.y - first.y) < 0) break
    first = point
  }
  return last.t > first.t ? (last.y - first.y) * 1000 / (last.t - first.t) : 0
}

// A sheet let go `at` px below its place: any faster upwards and it would fly past, off the bottom edge.
export function returnSpeed(at: number, speed: number, omega: number): number {
  return Math.max(speed, -omega * at)
}

// A mark let go `at` from its place keeps the speed that brings it there, up to what a spring takes without passing it.
export function settleSpeed(at: number, speed: number, omega: number): number {
  'worklet'
  return at > 0 ? Math.min(0, Math.max(speed, -omega * at)) : Math.max(0, Math.min(speed, -omega * at))
}

export function shouldDismissSheet(offsetY: number, velocityY: number): boolean {
  return velocityY > 500 || (offsetY > 96 && velocityY > -100)
}
