import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { readWorkoutResult } from '../lib/savedWorkoutView'
import { preloadRouteByPath } from '../router/pageLoaders'
import { selectNavRoute, usePendingNavigation } from '../router/pendingNavigation'
import { useWorkoutStore } from '../store/workoutStore'
import ActiveWorkoutReturnBar from './ActiveWorkoutReturnBar'
import { useMobileInteraction } from './MobileInteractionProvider'

interface NavBtnProps {
  icon: string
  label: string
  active: boolean
  onClick: () => void
  preloadTo?: string
}

function NavBtn({ icon, label, active, onClick, preloadTo }: NavBtnProps) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      onPointerDown={() => { if (preloadTo) void preloadRouteByPath(preloadTo).catch(() => undefined) }}
      onPointerEnter={() => { if (preloadTo) void preloadRouteByPath(preloadTo).catch(() => undefined) }}
      onFocus={() => { if (preloadTo) void preloadRouteByPath(preloadTo).catch(() => undefined) }}
      className="bottom-nav-button mobile-touch-target flex flex-1 flex-col items-center justify-center gap-0.5"
      data-active={active}
      whileTap={{ scale: 0.88 }}
      aria-current={active ? 'page' : undefined}
      aria-label={label}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={icon} />
      </svg>
      <span className="text-xs">{label}</span>
    </motion.button>
  )
}

export default function BottomNav() {
  const location = useLocation()
  const navigate = useNavigate()
  const { pending } = usePendingNavigation()
  const { inputFocused } = useMobileInteraction()
  const hasActiveSession = useWorkoutStore((state) => state.active !== null)
  const navRef = useRef<HTMLElement>(null)

  const path = location.pathname
  const workoutActive = path.startsWith('/workout/new')
  const workoutDetail = path.startsWith('/workout/') && !workoutActive
  // The page that follows Finish belongs to Train and keeps the tabs; other workout pages hide them.
  const savedWorkout = workoutDetail && readWorkoutResult(location.state, decodePathPart(path.slice('/workout/'.length))) !== null
  const fromProgress = path.startsWith('/exercises/') && (location.state as { from?: unknown } | null)?.from === 'progress'
  const go = (to: string) => selectNavRoute(navigate, to, location, pending)

  // With no session /workout/new is a resting page, so the bar stays as the way out.
  const navHidden = (workoutActive && hasActiveSession) || (workoutDetail && !savedWorkout) || inputFocused

  useEffect(() => {
    if (!navHidden) return

    const activeElement = document.activeElement
    if (!(activeElement instanceof HTMLElement) || !navRef.current?.contains(activeElement)) return
    document.querySelector<HTMLElement>('main.page-shell')?.focus({ preventScroll: true })
  }, [navHidden])

  return (
    <nav
      ref={navRef}
      aria-label="Bottom navigation"
      aria-hidden={navHidden ? true : undefined}
      inert={navHidden}
      className="bottom-nav fixed bottom-0 left-0 right-0 z-50 flex flex-col lg:hidden"
    >
      {!workoutDetail && <ActiveWorkoutReturnBar />}
      <div className="bottom-nav-panel flex w-full items-stretch">
        <NavBtn
          icon="M2 9v6m3-9v12m14-12v12m3-9v6M5 12h14"
          label="Train"
          active={path === '/dashboard' || path.startsWith('/templates') || (path.startsWith('/exercises') && !fromProgress) || savedWorkout}
          preloadTo="/dashboard"
          onClick={() => go('/dashboard')}
        />

        <NavBtn
          icon="M3 9a9 9 0 1 1 1.2 8M3 4v5h5m4-2v5l3 2"
          label="History"
          active={path.startsWith('/history')}
          preloadTo="/history"
          onClick={() => go('/history')}
        />

        <NavBtn
          icon="M3 20v-5h6V9h6V4h6v16Z"
          label="Progress"
          active={path.startsWith('/progress') || fromProgress}
          preloadTo="/progress"
          onClick={() => go('/progress')}
        />

        <NavBtn
          icon="M4 19v-3a4 4 0 0 1-1.5-3.1V8A4 4 0 0 1 6.5 4h11a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4H9l-5 3ZM8 9h8m-8 4h4"
          label="Coach"
          active={path.startsWith('/chat')}
          preloadTo="/chat"
          onClick={() => go('/chat')}
        />
      </div>
    </nav>
  )
}

function decodePathPart(part: string): string | undefined {
  try {
    return decodeURIComponent(part)
  } catch {
    return undefined
  }
}
