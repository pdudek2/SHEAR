import { useLayoutEffect, type ReactNode } from 'react'
import { Pressable, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { ReduceMotion, useAnimatedStyle, useEvent, useSharedValue, withTiming } from 'react-native-reanimated'
import { ScaleTouch, type Finger } from './ScaleTouch'
import { useReduceMotion } from './useReduceMotion'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)
const letGo = { duration: 180, reduceMotion: ReduceMotion.Never }

// Answers the finger at once and lets go softly. Whether the workout started, only its label says.
export function StartButton({ disabled, busy, onPress, style, children }: { disabled: boolean; busy: boolean; onPress: (event: GestureResponderEvent) => void; style: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduced = useReduceMotion() !== false
  const pressed = useSharedValue(0)
  // Stands in for `pressed` until Pressable, which has to wait for JS, takes over.
  const touched = useSharedValue(0)
  const down = useSharedValue(false)
  const now = useSharedValue({ disabled, reduced })
  useLayoutEffect(() => { now.value = { disabled, reduced } }, [now, disabled, reduced])
  const onFinger = useEvent<Finger>(({ finger, phase }) => {
    'worklet'
    if (finger !== 0) return
    if (phase !== 'move') touched.value = now.value.reduced ? 0 : withTiming(0, letGo)
    else if (!down.value && !now.value.disabled) touched.value = 1
    down.value = phase === 'move'
  }, ['onFinger'])
  const touch = useAnimatedStyle(() => ({
    opacity: withTiming(disabled ? 0.65 : 1, letGo) as number,
    transform: [{ scale: reduced ? 1 : 1 - 0.02 * Math.max(pressed.value, touched.value) }],
  }), [disabled, reduced])
  const shade = useAnimatedStyle(() => ({ opacity: 0.12 * Math.max(pressed.value, touched.value) }))
  return <ScaleTouch onFinger={onFinger} style={{ flex: 1 }}><AnimatedPressable accessibilityRole="button" accessibilityState={{ disabled, busy }} disabled={disabled} onPress={onPress}
    onPressIn={() => { pressed.value = 1; touched.value = 0 }} onPressOut={() => { pressed.value = reduced ? 0 : withTiming(0, letGo) }} style={[style, { flexGrow: 1 }, touch]}>
    {children}
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 11, backgroundColor: 'black' }, shade]} />
  </AnimatedPressable></ScaleTouch>
}
