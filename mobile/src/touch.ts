import type { GestureResponderEvent } from 'react-native'

let down = false
const waiting = new Set<() => void>()
const track = ({ nativeEvent }: Pick<GestureResponderEvent, 'nativeEvent'>) => {
  down = nativeEvent.touches.length > 0
  if (down) return
  const runs = [...waiting]
  waiting.clear()
  for (const run of runs) run()
}

export const touchHandlers = { onTouchStart: track, onTouchEnd: track, onTouchCancel: track }
// A screen removed under a finger never gets its release, so the tap would be lost.
export function whenLifted(run: () => void) {
  if (down) waiting.add(run)
  else run()
}
