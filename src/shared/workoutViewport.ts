// How far to scroll so that `end` is on screen, moving the page as little as possible. `starts` name what to show above it,
// the fullest first; the first one that fits wins, and the last one is shown even when nothing fits.
export function revealScroll(scroll: number, viewport: number, end: number, starts: number[]): number {
  const start = starts.find((from) => end - from <= viewport) ?? starts.at(-1) ?? end
  return Math.max(0, Math.min(start, Math.max(scroll, end - viewport)))
}
