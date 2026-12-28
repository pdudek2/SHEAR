import { usePendingNavigation, useTabNavigation } from '../router/pendingNavigation'
import { preloadRouteByPath } from '../router/pageLoaders'
import SectionLine from './SectionLine'

const ITEMS = [['Today', '/dashboard'], ['Plans', '/templates'], ['Exercises', '/exercises']] as const

export function TrainSubNav({ current }: { current: (typeof ITEMS)[number][1] }) {
  const { aim, go } = useTabNavigation(usePendingNavigation().current)
  const shown = ITEMS.find(([, to]) => to === aim)?.[1] ?? current
  return (
    <nav className="flat-tabs train-subnav" aria-label="Train sections">
      {ITEMS.map(([label, to]) => (
        <button
          key={to}
          type="button"
          aria-current={current === to ? 'page' : undefined}
          data-active={shown === to}
          onPointerDown={() => { void preloadRouteByPath(to).catch(() => undefined) }}
          onPointerEnter={() => { void preloadRouteByPath(to).catch(() => undefined) }}
          onClick={() => go(to, undefined, current === to)}
        >
          {label}
          {shown === to && <SectionLine id="train" />}
        </button>
      ))}
    </nav>
  )
}
