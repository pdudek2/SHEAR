import { motion } from 'framer-motion'
import { SPRING } from '../shared/motion'
import { useNavigate } from 'react-router-dom'
import { navigateWithAppTransition } from '../lib/viewTransitions'
import { preloadRouteByPath } from '../router/pageLoaders'

const ITEMS = [['Today', '/dashboard'], ['Plans', '/templates'], ['Exercises', '/exercises']] as const

export function TrainSubNav({ current }: { current: (typeof ITEMS)[number][1] }) {
  const navigate = useNavigate()
  return (
    <nav className="flat-tabs train-subnav" aria-label="Train sections">
      {ITEMS.map(([label, to]) => (
        <button
          key={to}
          type="button"
          aria-current={current === to ? 'page' : undefined}
          onPointerEnter={() => { void preloadRouteByPath(to) }}
          onClick={() => { if (current !== to) navigateWithAppTransition(navigate, to) }}
        >
          {label}
          {current === to && <motion.i className="section-line" layoutId="train-section" transition={{ type: 'spring', ...SPRING.layout }} />}
        </button>
      ))}
    </nav>
  )
}
