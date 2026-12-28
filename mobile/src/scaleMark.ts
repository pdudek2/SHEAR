export const MARK = 47

// The mark is at `hand + gap`. Where `gap` starts when the finger moves the hand to `at`, or null when the mark goes along.
// It goes along with a move shorter than itself. A longer one it catches up with, as a grab: Android predicts the last
// move of a flick up to half a step ahead, so the finger may never have been there.
// A finger coming back to a mark still on its way shortens that way; only past the mark does it take it along.
export function catchUp(hand: number, gap: number, at: number, grabbed: boolean): number | null {
  'worklet'
  const step = at - hand
  if (grabbed || Math.abs(step) > MARK) return gap - step
  if (step * gap <= 0) return null
  return Math.abs(step) < Math.abs(gap) ? gap - step : 0
}
