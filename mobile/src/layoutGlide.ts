import type { AnimationObject } from 'react-native-reanimated'
import { glide } from './glide'

// `glide` for a layout animation. Reanimated 4.5.1 never mounts the frame in which one ends, so after a slow frame the
// view would stay where it last was. Here the target is shown for a frame of its own before the end.
export function layoutGlide(toValue: number, omega: number, options?: Parameters<typeof glide>[2]): number {
  'worklet'
  const animation = glide(toValue, omega, options) as unknown as AnimationObject<number>
  const travel = animation.onFrame
  let there = false
  animation.onFrame = (current: AnimationObject<number>, now: number) => {
    if (there) return true
    there = travel(current, now)
    return false
  }
  return animation as unknown as number
}
