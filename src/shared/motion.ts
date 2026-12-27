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
export const TODAY_MOTION = {
  leave: 126, shift: 105, travel: 353, enter: 312, reveal: 145, line: 245,
  ease: [0.22, 0.74, 0.18, 1],
} as const

export const SHEET_SPRING = SPRING.sheet
export const SHEET_DRAG_ELASTIC = 0.6

export function shouldDismissSheet(offsetY: number, velocityY: number): boolean {
  return offsetY > 96 || velocityY > 500
}
