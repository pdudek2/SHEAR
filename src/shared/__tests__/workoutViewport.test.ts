import { expect, it } from 'vitest'
import { revealScroll } from '../workoutViewport'

// A viewport of 400: the row before the exercise at 48, its name at 96, the labels over its current set at 200.
it.each([
  ['stays where everything already shows', 40, 400, 260, 40],
  ['brings back the row before the exercise', 96, 400, 260, 48],
  ['goes no further than the set needs', 0, 400, 430, 30],
  ['gives up the row before it for the name', 200, 340, 430, 96],
  ['gives up the name for the set', 0, 120, 260, 140],
  ['starts at the set when even that does not fit', 0, 40, 260, 200],
  ['never scrolls past the top', 0, 900, 260, 0],
])('%s', (_name, scroll, viewport, end, target) => {
  expect(revealScroll(scroll, viewport, end, [48, 96, 200])).toBe(target)
})
