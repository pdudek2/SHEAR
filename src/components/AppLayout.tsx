import { Suspense, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import BottomNav from './BottomNav'
import MobileInteractionProvider from './MobileInteractionProvider'
import TopNav from './TopNav'
import ActiveWorkoutReturnBar from './ActiveWorkoutReturnBar'
import { usePassiveActiveSessionSync } from '../hooks/usePassiveActiveSessionSync'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useAuthStore } from '../store/authStore'

export type AppSection =
  | 'dashboard'
  | 'history'
  | 'templates'
  | 'exercises'
  | 'profile'
  | 'progress'
  | 'chat'

/**
 * Derives the active nav section from the current pathname. Keeps the layout
 * self-sufficient so we don't need a data router for `useMatches`.
 */
function sectionFromPath(path: string): AppSection | undefined {
  if (path.startsWith('/dashboard')) return 'dashboard'
  if (path.startsWith('/history')) return 'history'
  if (path.startsWith('/progress')) return 'progress'
  if (path.startsWith('/templates')) return 'templates'
  if (path.startsWith('/exercises')) return 'exercises'
  if (path.startsWith('/chat')) return 'chat'
  if (path.startsWith('/profile')) return 'profile'
  return undefined
}

function isWorkoutFocusShell(path: string): boolean {
  return path.startsWith('/workout/new')
}

// Route code loads fast; the page's own skeleton covers its data load.
function PageFallback() {
  return <div className="min-h-[50dvh]" aria-busy="true" />
}

export default function AppLayout() {
  const location = useLocation()
  const mainRef = useRef<HTMLElement>(null)
  const section = sectionFromPath(location.pathname)
  const workoutFocusShell = isWorkoutFocusShell(location.pathname)
  const importing = location.pathname === '/templates/new' && typeof location.state?.planText === 'string'
  const uid = useAuthStore((state) => state.user?.uid)
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  // The route whose content has finished coming in; the first one is already there.
  const [settled, setSettled] = useState(location.pathname)
  if ((reducedMotion || workoutFocusShell) && settled !== location.pathname) {
    setSettled(location.pathname)
  }
  const entering = !reducedMotion && !workoutFocusShell && settled !== location.pathname
  usePassiveActiveSessionSync(uid, !workoutFocusShell && section !== 'dashboard')

  useEffect(() => {
    if (!entering) return
    const fallback = window.setTimeout(() => setSettled(location.pathname), 240)
    return () => window.clearTimeout(fallback)
  }, [entering, location.pathname])

  useEffect(() => {
    const focusFrame = window.requestAnimationFrame(() => {
      const main = mainRef.current
      if (main && !main.contains(document.activeElement)) main.focus({ preventScroll: true })
    })

    return () => window.cancelAnimationFrame(focusFrame)
  }, [location.pathname])

  return (
    <MobileInteractionProvider>
      {!importing && <div className="app-sticky-header">
        <div className={workoutFocusShell || section === 'profile' ? 'top-nav-workout-mobile-shell' : undefined}>
          <TopNav current={section} />
        </div>
        {/* Workout detail hides the tab bar, so the way back to the session moves up here. */}
        {location.pathname.startsWith('/workout/') && <ActiveWorkoutReturnBar />}
      </div>}
      <main ref={mainRef} className="page-shell" tabIndex={-1}>
        <div className={section === 'dashboard' || section === 'progress' || workoutFocusShell ? 'page-container' : 'page-container page-container--column'}>
          <div className="min-w-0">
            <Suspense fallback={<PageFallback />}>
              <div
                className="route-content"
                data-entering={entering || undefined}
                onAnimationEnd={(event) => { if (event.target === event.currentTarget) setSettled(location.pathname) }}
              >
                <Outlet />
              </div>
            </Suspense>
          </div>
        </div>
      </main>
      {!importing && <BottomNav />}
    </MobileInteractionProvider>
  )
}
