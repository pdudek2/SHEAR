import { useEffect } from 'react'
import { StyleSheet, type ImageSourcePropType, type ImageStyle } from 'react-native'
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { FADE } from '../../src/shared/motion'
import { useReduceMotion } from './useReduceMotion'

// One of the lights of Today or of a workout. The next one is nearly there before the last one goes, so the room never dips to dark between them.
export function TodayLight({ source, opacity, seconds = FADE.in, style }: { source: ImageSourcePropType; opacity: number; seconds?: number; style?: ImageStyle }) {
  const reduced = useReduceMotion() !== false
  const shown = useSharedValue(opacity)
  useEffect(() => {
    shown.value = reduced ? opacity : withTiming(opacity, {
      duration: seconds * 1000, easing: opacity > 0 ? Easing.out(Easing.quad) : Easing.in(Easing.quad), reduceMotion: ReduceMotion.Never,
    })
  }, [shown, opacity, seconds, reduced])
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }))
  return <Animated.Image accessible={false} fadeDuration={0} source={source} resizeMode="stretch" style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }, style, fade]} />
}
