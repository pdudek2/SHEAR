import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native'
import Animated, { Easing, Extrapolation, FadeIn, FadeOut, interpolate, ReduceMotion, useAnimatedProps, useAnimatedStyle, useSharedValue, withSequence, withTiming, type LayoutAnimationsValues } from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { TODAY_MOTION } from '../../src/shared/motion'
import { layoutGlide } from './layoutGlide'
import { colors } from './theme'
import { getReduceMotion } from './useReduceMotion'

// How the open exercise's rows take a new or removed set: `slide` moves what stands below, `still` leaves that to the list,
// which scrolls by the same distance in that frame, and `off` is for reduced motion.
export type SetMotion = 'slide' | 'still' | 'off'
export const SetMotionContext = createContext<SetMotion>('off')

const appear = FadeIn.delay(60).duration(140).reduceMotion(ReduceMotion.Never)
const leave = FadeOut.duration(90).reduceMotion(ReduceMotion.Never)
export const statusIn = FadeIn.duration(140).reduceMotion(ReduceMotion.Never)

function place(values: LayoutAnimationsValues, fromHeight: number) {
  'worklet'
  const { targetOriginX: originX, targetOriginY, targetWidth: width, targetHeight } = values
  return {
    initialValues: { originX, originY: values.currentOriginY, width, height: fromHeight },
    animations: {
      originX: layoutGlide(originX, TODAY_MOTION.rows),
      originY: layoutGlide(targetOriginY, TODAY_MOTION.rows),
      width: layoutGlide(width, TODAY_MOTION.rows),
      height: layoutGlide(targetHeight, TODAY_MOTION.rows),
    },
  }
}
const move = (values: LayoutAnimationsValues) => {
  'worklet'
  return place(values, values.targetHeight)
}
const stretch = (values: LayoutAnimationsValues) => {
  'worklet'
  return place(values, values.currentHeight)
}

// Something below the rows, which moves with them, or with `row` a row itself, which also comes and goes. `grows` is
// their container, whose bottom edge follows them.
export function Moving({ row = false, grows = false, ...props }: ViewProps & { row?: boolean; grows?: boolean }) {
  const motion = useContext(SetMotionContext)
  const fades = row && motion !== 'off'
  return <Animated.View {...props} layout={motion === 'slide' ? grows ? stretch : move : undefined}
    entering={fades ? appear : undefined} exiting={fades ? leave : undefined} />
}

// Fabric measures synchronously, also in a layout effect, where it already sees the commit in progress.
export function boxIn(view: View, content: View): { y: number; height: number } | null {
  const boxes: { y: number; height: number }[] = []
  view.measureLayout(content, (_x, y, _w, height) => boxes.push({ y, height }))
  return boxes[0] ?? null
}

// The rows, with one highlight behind them that travels to the current set.
export function SetRows({ rowRef, style, children }: { rowRef: RefObject<View | null>; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const motion = useContext(SetMotionContext)
  const rows = useRef<View>(null)
  const [box, setBox] = useState<{ y: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const next = rowRef.current && rows.current ? boxIn(rowRef.current, rows.current) : null
    if (next?.y !== box?.y || next?.height !== box?.height) setBox(next)
  }, [rowRef, children, box])
  return <View ref={rows} collapsable={false} style={style}>
    {box && <Animated.View pointerEvents="none" layout={motion === 'off' ? undefined : stretch} exiting={motion === 'off' ? undefined : leave}
      style={[styles.current, { top: box.y, height: box.height }]} />}
    {children}
  </View>
}

const AnimatedPath = Animated.createAnimatedComponent(Path)
const TICK = { d: 'M20 6 9 17l-5-5', fill: 'none', stroke: colors.recovery, strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export function SetTick({ draw }: { draw: boolean }) {
  // Decided once: choosing another set while the tick is being drawn does not cut it short.
  const [drawing] = useState(() => draw && getReduceMotion() === false)
  return drawing ? <DrawnTick /> : <View style={styles.tick}><Svg width={16} height={16} viewBox="0 0 24 24"><Path {...TICK} /></Svg></View>
}

function DrawnTick() {
  const drawn = useSharedValue(0)
  useEffect(() => { drawn.value = withTiming(1, { duration: 360, easing: Easing.bezier(0.33, 1, 0.68, 1), reduceMotion: ReduceMotion.Never }) }, [drawn])
  const stroke = useAnimatedProps(() => ({ strokeDashoffset: interpolate(drawn.value, [0, 0.78], [23, 0], Extrapolation.CLAMP) }))
  const pop = useAnimatedStyle(() => ({ transform: [{ scale: interpolate(drawn.value, [0, 0.55, 1], [0.6, 1.18, 1]) }] }))
  return <Animated.View style={[styles.tick, pop]}>
    <Svg width={16} height={16} viewBox="0 0 24 24"><AnimatedPath {...TICK} strokeDasharray={23} animatedProps={stroke} /></Svg>
  </Animated.View>
}

// Which way − or + last moved a field, until its value answers.
export type Stepped = RefObject<number>
const nudge = { duration: 45, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never }
const settle = { duration: 130, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never }

// The number gives a little in the direction of the step, from wherever the previous tap left it.
export function useStepNudge(value: string, stepped: Stepped) {
  const y = useSharedValue(0)
  useLayoutEffect(() => {
    const direction = stepped.current
    stepped.current = 0
    if (direction && getReduceMotion() === false) y.value = withSequence(ReduceMotion.Never, withTiming(-3 * direction, nudge), withTiming(0, settle))
  }, [value, stepped, y])
  return useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }))
}

const styles = StyleSheet.create({
  current: { backgroundColor: colors.surfaceRaised, borderRadius: 10, left: -10, position: 'absolute', right: -10 },
  tick: { alignSelf: 'center' },
})
