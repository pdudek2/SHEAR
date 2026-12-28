import { useLocation, useNavigate, type NavigateOptions } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowLeft, Dumbbell, Flame, History, MessageSquare, TrendingUp, User } from 'lucide-react'
import BrandMark from './BrandMark'
import { preloadRouteByPath } from '../router/pageLoaders'
import { selectNavRoute, usePendingNavigation } from '../router/pendingNavigation'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'
import { useWorkoutStore } from '../store/workoutStore'

type AppSection = 'dashboard' | 'history' | 'templates' | 'exercises' | 'profile' | 'progress' | 'chat'

interface TopNavProps {
  current?: AppSection
  streak?: number
}

const NAV_ITEMS: Array<{
  key: AppSection
  label: string
  icon: typeof Dumbbell
  to: string
  match?: (path: string) => boolean
}> = [
  { key: 'dashboard', label: 'Train', icon: Dumbbell, to: '/dashboard', match: (p) => p === '/dashboard' || p.startsWith('/templates') || p.startsWith('/exercises') },
  { key: 'history', label: 'History', icon: History, to: '/history', match: (p) => p.startsWith('/history') },
  { key: 'progress', label: 'Progress', icon: TrendingUp, to: '/progress', match: (p) => p.startsWith('/progress') },
  { key: 'chat', label: 'Coach', icon: MessageSquare, to: '/chat', match: (p) => p.startsWith('/chat') },
]

export default function TopNav({ current, streak: streakProp }: TopNavProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { pending } = usePendingNavigation()
  const path = location.pathname
  const { user } = useAuthStore()
  const storeStreak = useDashboardStore((s) => s.uid === user?.uid ? s.streak : 0)
  const hasActiveSession = useWorkoutStore((state) => state.active !== null)
  const review = useWorkoutStore((state) => !!state.displaced && state.displaced.uid === user?.uid)
  const streak = typeof streakProp === 'number' ? streakProp : storeStreak

  const fromProgress = path.startsWith('/exercises/') && (location.state as { from?: unknown } | null)?.from === 'progress'
  const isActive = (item: (typeof NAV_ITEMS)[number]) =>
    fromProgress ? item.key === 'progress' : item.match ? item.match(path) : path === item.to

  const go = (to: string, options?: NavigateOptions) => selectNavRoute(navigate, to, location, pending, options)

  return (
    <header className="top-nav">
      <div className="top-nav-inner">
        {current === 'profile' ? (
          <button type="button" className="top-nav-brand" aria-label="Back"
            onClick={() => location.state?.returnTo ? navigate(-1) : go('/dashboard')}>
            <ArrowLeft size={21} />
          </button>
        ) : <button
          type="button"
          className="top-nav-brand"
          onClick={() => go('/dashboard')}
          aria-label="SHEAR — home"
        >
          <span className="top-nav-brand-mark" aria-hidden="true">
            <BrandMark />
          </span>
        </button>}

        <nav className="top-nav-links" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const active = isActive(item)
            return (
              <button
                key={item.key}
                type="button"
                className="top-nav-link"
                data-active={active}
                onClick={() => go(item.to)}
                onPointerDown={() => { void preloadRouteByPath(item.to).catch(() => undefined) }}
                onPointerEnter={() => { void preloadRouteByPath(item.to).catch(() => undefined) }}
                onFocus={() => { void preloadRouteByPath(item.to).catch(() => undefined) }}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={15} strokeWidth={2} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="top-nav-actions">
          {typeof streak === 'number' && streak > 0 && (
            <motion.button
              type="button"
              className="streak-pill mobile-touch-target"
              onClick={() => go('/progress')}
              onPointerEnter={() => { void preloadRouteByPath('/progress').catch(() => undefined) }}
              onFocus={() => { void preloadRouteByPath('/progress').catch(() => undefined) }}
              whileTap={{ scale: 0.96 }}
              title={`Streak ${streak} ${streak === 1 ? 'day' : 'days'} — view progress`}
              aria-label={`Workout streak ${streak} ${streak === 1 ? 'day' : 'days'}`}
            >
              <Flame size={13} strokeWidth={2.4} />
              <span>{streak}</span>
            </motion.button>
          )}

          {(hasActiveSession || review) && path !== '/workout/new' && path !== '/dashboard' && <motion.button
            type="button"
            className="top-nav-cta"
            onClick={() => go('/workout/new')}
            onPointerEnter={() => { void preloadRouteByPath('/workout/new').catch(() => undefined) }}
            onFocus={() => { void preloadRouteByPath('/workout/new').catch(() => undefined) }}
            whileTap={{ scale: 0.97 }}
          >
            <span>{review ? 'Review local changes' : 'Resume workout'}</span>
          </motion.button>}

          <button
            type="button"
            className="top-nav-icon-btn inline-flex"
            onClick={() => go('/profile', { state: { returnTo: path, fromKey: location.key, scrollY: window.scrollY } })}
            onPointerDown={() => { void preloadRouteByPath('/profile').catch(() => undefined) }}
            onPointerEnter={() => { void preloadRouteByPath('/profile').catch(() => undefined) }}
            onFocus={() => { void preloadRouteByPath('/profile').catch(() => undefined) }}
            data-active={current === 'profile'}
            aria-current={current === 'profile' ? 'page' : undefined}
            aria-label="Profile"
            style={current === 'profile' ? { color: 'var(--text-strong)', background: 'var(--selected-bg)' } : undefined}
          >
            <User size={16} />
          </button>

        </div>
      </div>
    </header>
  )
}
