import type { Ref } from 'react'
import { AnimatePresence, motion, useIsPresent } from 'framer-motion'
import { SPRING } from '../shared/motion'

// A changed number rolls up into place; with reduced motion it only crossfades.
export default function RollingNumber({ value }: { value: number | string }) {
  return (
    <span className="rolling-number">
      <AnimatePresence initial={false} mode="popLayout">
        <Value key={value} value={value} />
      </AnimatePresence>
    </span>
  )
}

// The leaving number is hidden from screen readers, so only the current one is read. popLayout measures it through the ref.
function Value({ value, ref }: { value: number | string; ref?: Ref<HTMLSpanElement> }) {
  const present = useIsPresent()
  return (
    <motion.span
      ref={ref}
      aria-hidden={!present || undefined}
      initial={{ y: '100%', opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: '-100%', opacity: 0 }}
      transition={{ type: 'spring', ...SPRING.tap }}
    >
      {value}
    </motion.span>
  )
}
