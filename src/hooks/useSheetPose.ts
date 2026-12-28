import { useReducedMotion } from 'framer-motion'
import { EASE, FADE, RISE, SPRING } from '../shared/motion'
import { useMediaQuery } from './useMediaQuery'

// Where a panel comes from and goes back to: the bottom edge on a phone, a short rise once it stands in the middle.
export function useSheetPose(centredFrom: number) {
  const centred = useMediaQuery(`(min-width: ${centredFrom}px)`)
  const reduced = useReducedMotion()
  return {
    centred,
    reduced,
    hidden: centred ? { opacity: 0, y: RISE } : { y: '100%' },
    transition: reduced
      ? { duration: 0 }
      : centred ? { duration: FADE.in, ease: EASE.out } : { type: 'spring' as const, ...SPRING.sheet },
  }
}
