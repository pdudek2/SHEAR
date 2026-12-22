// The sticky header, set panel and current row are measured in window coordinates.
export function workoutScrollTarget(offset: number, headerBottom: number, panelTop: number, y: number, height: number) {
  const available = panelTop - headerBottom
  if (available <= 0 || (y >= headerBottom && y + height <= panelTop)) return null
  const spaceAbove = Math.max(0, Math.min(96, (available - height) / 2))
  return Math.max(0, offset + y - headerBottom - spaceAbove)
}
