import { motion } from 'framer-motion'
import { SPRING } from '../shared/motion'
import { useNavigate } from 'react-router-dom'
import { preloadRouteByPath } from '../router/pageLoaders'
import { selectNavRoute, usePendingNavigation } from '../router/pendingNavigation'

const ITEMS = [['Today', '/dashboard'], ['Plans', '/templates'], ['Exercises', '/exercises']] as const

export function TrainSubNav({ current }: { current: (typeof ITEMS)[number][1] }) {
  const navigate = useNavigate()
  const { current: currentLocation, pending } = usePendingNavigation()
  return (
    <nav className="flat-tabs train-subnav" aria-label="Train sections">
      {ITEMS.map(([label, to]) => (
        <button
          key={to}
          type="button"
          aria-current={current === to ? 'page' : undefined}
          onPointerDown={() => { void preloadRouteByPath(to).catch(() => undefined) }}
          onPointerEnter={() => { void preloadRouteByPath(to).catch(() => undefined) }}
          onClick={() => selectNavRoute(navigate, to, currentLocation, pending, undefined, current === to)}
        >
          {label}
          {current === to && <motion.i className="section-line" layoutId="train-section" transition={{ type: 'spring', ...SPRING.layout }} />}
        </button>
      ))}
    </nav>
  )
}
