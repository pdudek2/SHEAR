import { defineAnimation, type AnimationObject } from 'react-native-reanimated'
import { settleSpeed, springAt } from '../../src/shared/motion'

// A spring without bounce that takes over the place and speed of the animation it interrupts, whichever way it goes.
// `near` is how close counts as there. `past` aims further on and ends when passing `toValue`, for a thing on its way out.
// `stall` is the longest gap between frames that counts, so a thing shown by a slow first frame still travels its whole way.
// `from` starts it elsewhere than the value is. `settle` lets no speed carry it past `toValue`.
// It is only for a motion the live accessibility setting permits: Reanimated caches the value from startup.
export function glide(
  toValue: number,
  omega: number,
  { wait = 0, speed, near = 0.1, past = 0, stall = Infinity, from, settle = false }: { wait?: number; speed?: number; near?: number; past?: number; stall?: number; from?: number; settle?: boolean } = {},
  callback?: (finished?: boolean) => void,
): number {
  'worklet'
  return defineAnimation<AnimationObject<number>>(toValue, () => {
    'worklet'
    const aim = toValue + past
    let x0 = 0
    let v0 = 0
    let start = 0
    let last = 0
    return {
      current: toValue,
      toValue,
      velocity: 0,
      reduceMotion: false,
      callback,
      onStart: (animation: AnimationObject<number>, value: number, now: number, interrupted?: AnimationObject<number>) => {
        const at = from ?? value
        x0 = at - aim
        v0 = speed ?? (Number(interrupted?.velocity) || 0)
        if (settle) v0 = settleSpeed(x0, v0, omega)
        start = now + wait
        last = now
        animation.current = at
        animation.velocity = v0
      },
      onFrame: (animation: AnimationObject<number>, now: number) => {
        start += Math.max(0, now - last - stall)
        last = now
        if (now < start) return false
        const { x, v } = springAt(x0, v0, omega, (now - start) / 1000)
        const rested = past ? x + past >= 0 : Math.abs(x) < near && Math.abs(v) < near * 50
        animation.current = rested ? toValue : aim + x
        animation.velocity = rested ? 0 : v
        return rested
      },
    }
  }) as unknown as number
}
