import { useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Check } from 'lucide-react'
import { SPRING } from '../../shared/motion'

export default function SetTick({ draw, size = 16 }: { draw: boolean; size?: number }) {
  const reduced = useReducedMotion()
  // Decided once: choosing another set while the tick is being drawn does not cut it short.
  const [drawing] = useState(draw && !reduced)
  if (!drawing) return <Check size={size} aria-hidden="true" />
  return (
    <motion.svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-drawn
      initial={{ scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ scale: { type: 'spring', ...SPRING.reward }, opacity: { duration: 0.12 } }}
    >
      <motion.path
        d="M20 6 9 17l-5-5"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.28, ease: [0.65, 0, 0.35, 1] }}
      />
    </motion.svg>
  )
}
