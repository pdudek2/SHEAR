// The viewport starts below the title and ends above the set panel.
export function workoutScrollTarget(offset: number, viewportHeight: number, rowY: number, rowHeight: number, blockY?: number) {
  if (viewportHeight <= 0) return null
  const start = blockY ?? offset
  if (rowY >= start && rowY + rowHeight <= start + viewportHeight) {
    return start === offset ? null : start
  }
  const spaceAbove = Math.max(0, Math.min(96, (viewportHeight - rowHeight) / 2))
  return Math.max(0, rowY - spaceAbove)
}
