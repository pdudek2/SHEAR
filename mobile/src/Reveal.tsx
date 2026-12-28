import { useEffect, useRef, useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { omegaOf, SPRING } from '../../src/shared/motion'
import { glide } from './glide'
import { useReduceMotion } from './useReduceMotion'

const omega = omegaOf(SPRING.layout)

// A section that unfolds in place and pushes what is under it; turned back halfway it goes on from there.
export function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReduceMotion() !== false
  // The content stays until it has folded away.
  const [kept, setKept] = useState(open)
  if (open ? !kept : kept && reduced) setKept(open)
  // At rest the section is as tall as its content, whatever `height` says.
  const height = useSharedValue(0)
  const natural = useSharedValue(open)
  const full = useRef(0)
  const shown = useRef(open)
  const moving = useRef(false)

  const settled = (folded: boolean) => {
    if (folded === shown.current) return
    moving.current = false
    if (folded) setKept(false)
  }
  const move = (to: number) => {
    moving.current = true
    const folded = !shown.current
    natural.value = false
    height.value = glide(to, omega, { near: 0.5 }, (finished) => {
      'worklet'
      if (!finished) return
      natural.value = !folded
      scheduleOnRN(settled, folded)
    })
  }
  useEffect(() => {
    if (shown.current === open) return
    shown.current = open
    if (reduced) natural.value = open
    else if (!open) move(0)
    else if (full.current) move(full.current)
  })
  const frame = useAnimatedStyle(() => ({ height: natural.value ? 'auto' : height.value }))
  if (!kept) return null
  return <Animated.View pointerEvents={open ? 'auto' : 'none'} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} style={[styles.frame, frame]}>
    <View onLayout={(event) => {
      const first = !full.current
      full.current = event.nativeEvent.layout.height
      if (open && !reduced && (moving.current || (first && !natural.value))) move(full.current)
      else if (!moving.current) height.value = full.current
    }}>{children}</View>
  </Animated.View>
}

const styles = StyleSheet.create({ frame: { overflow: 'hidden' } })
