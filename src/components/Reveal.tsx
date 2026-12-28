import type { ReactNode } from 'react'
import { AnimatePresence, motion, useIsPresent } from 'framer-motion'
import { EASE, FADE, SPRING } from '../shared/motion'

const folded = { height: 0, opacity: 0, overflow: 'hidden' }

function Fold({ children }: { children: ReactNode }) {
  const present = useIsPresent()
  return (
    <motion.div className="reveal" inert={!present || undefined} aria-hidden={!present || undefined}
      initial={folded} animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }} exit={folded}
      transition={{ type: 'spring', ...SPRING.layout, opacity: { duration: FADE.in, ease: EASE.out } }}>
      {children}
    </motion.div>
  )
}

// A section that unfolds in place and pushes what is under it; turned back halfway it goes on from there.
export default function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  return <AnimatePresence initial={false}>{open && <Fold>{children}</Fold>}</AnimatePresence>
}
