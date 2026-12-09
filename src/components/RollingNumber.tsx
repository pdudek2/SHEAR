import { AnimatePresence, motion } from 'framer-motion'
import { SPRING } from '../shared/motion'

// A changed number rolls up into place; with reduced motion it only crossfades.
export default function RollingNumber({ value }: { value: number | string }) {
  return (
    <span className="rolling-number">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={value}
          initial={{ y: '100%', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '-100%', opacity: 0 }}
          transition={{ type: 'spring', ...SPRING.tap }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}
