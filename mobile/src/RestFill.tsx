import { useIsFocused } from 'expo-router'
import { memo, useCallback, useEffect, useState } from 'react'
import { Animated, AppState, Easing, type StyleProp, type ViewStyle } from 'react-native'
import { REST_OMEGA, restRun, type RestRun } from './restClock'
import { getReduceMotion } from './useReduceMotion'

// The line that empties as the rest runs. React Native's own driver moves the view on the UI thread; Reanimated would
// commit the whole screen's tree for every frame.
export const RestFill = memo(function RestFill({ startedAt, totalSec, style }: { startedAt: number; totalSec: number; style: StyleProp<ViewStyle> }) {
  const isFocused = useIsFocused()
  const [shown, setShown] = useState(() => ({ isFocused, run: restRun({ startedAt, totalSec }, Date.now(), null) }))
  const { run } = shown
  if (run.startedAt !== startedAt || run.totalSec !== totalSec || shown.isFocused !== isFocused) {
    const goesOn = isFocused && shown.isFocused && getReduceMotion() === false
    setShown({ isFocused, run: restRun({ startedAt, totalSec }, Date.now(), goesOn ? run : null) })
  }
  const readClock = useCallback(() => setShown((last) => ({ ...last, run: restRun(last.run, Date.now(), null) })), [])
  // The frame clock stops while the phone sleeps.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') readClock() })
    return () => subscription.remove()
  }, [readClock])
  // A new view for each run: it mounts where the line is, so a frame between two native calls cannot show it elsewhere.
  return <Line key={`${run.at}:${run.totalSec}`} run={run} runs={isFocused} onFilled={readClock} style={style} />
})

function Line({ run, runs, onFilled, style }: { run: RestRun; runs: boolean; onFilled: () => void; style: StyleProp<ViewStyle> }) {
  const [{ line, lag, scaleX }] = useState(() => {
    const line = new Animated.Value(run.line)
    const lag = new Animated.Value(run.lag)
    return { line, lag, scaleX: Animated.add(line, lag) }
  })
  useEffect(() => {
    if (!runs) return
    const duration = Math.max(0, run.startedAt + run.totalSec * 1000 - Date.now())
    const empties = Animated.timing(line, { toValue: 0, duration, easing: Easing.linear, useNativeDriver: true })
    const fills = run.lag ? Animated.spring(lag, {
      toValue: 0, velocity: run.speed, stiffness: REST_OMEGA ** 2, damping: 2 * REST_OMEGA, mass: 1,
      overshootClamping: true, restDisplacementThreshold: 0.0002, restSpeedThreshold: 0.005, useNativeDriver: true,
    }) : null
    empties.start()
    // A native animation that ends renders the values React knows, and `line` is still the one this run began with.
    fills?.start(({ finished }) => { if (finished) onFilled() })
    return () => { empties.stop(); fills?.stop() }
  }, [run, runs, onFilled, line, lag])
  return <Animated.View style={[style, { transformOrigin: 'left center', transform: [{ scaleX }] }]} />
}
