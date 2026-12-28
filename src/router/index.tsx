import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import {
  createBrowserRouter,
  createRoutesFromElements,
  matchRoutes,
  Navigate,
  Outlet,
  Route,
  RouterProvider,
  useLocation,
  useNavigation,
} from 'react-router-dom'
import { useAuthStore } from '../store/authStore'
import { mayHaveSavedSession, prepareUserSession } from '../lib/auth'
import { LoadingState } from '../components/ui'
import WorkoutDetailSkeleton from '../components/workout/WorkoutDetailSkeleton'
import { routeTitle } from '../lib/routeTitle'
import { listenForUserScrollCancel } from '../lib/scrollCancel'
import { PendingNavigationContext } from './pendingNavigation'
import { RouteError } from './RouteError'
import {
  loadChatPage,
  loadDashboardPage,
  loadExerciseDetailPage,
  loadExercisesPage,
  loadHistoryImportPage,
  loadHistoryPage,
  loadLandingPage,
  loadPrivacyPage,
  loadLoginPage,
  loadLogoutPage,
  loadNotFoundPage,
  loadOnboardingPage,
  loadProfilePage,
  loadProgressPage,
  loadRegisterPage,
  loadTemplateEditorPage,
  loadTemplatesPage,
  loadedWorkoutDetailPage,
  loadWorkoutDetailPage,
  loadWorkoutPage,
} from './pageLoaders'

async function loadProfileRoute() {
  const [route] = await Promise.all([import('./ProfileRouteOutlet'), prepareUserSession()])
  return { Component: route.default }
}

async function loadAppLayout() {
  const { default: Component } = await import('../components/AppLayout')
  return { Component }
}

const lazyComponent = <T extends { default: ComponentType }>(loader: () => Promise<T>) =>
  async () => ({ Component: (await loader()).default })

const LandingPage = lazy(loadLandingPage)
const PrivacyPage = lazy(loadPrivacyPage)
const LoginPage = lazy(loadLoginPage)
const LogoutPage = lazy(loadLogoutPage)
const RegisterPage = lazy(loadRegisterPage)
const OnboardingPage = lazy(loadOnboardingPage)
const WorkoutDetailPage = lazy(loadWorkoutDetailPage)
const NotFoundPage = lazy(loadNotFoundPage)

function AuthRedirect({ to }: { to: '/dashboard' | '/login' }) {
  return (
    <>
      <LoadingState message={to === '/dashboard' ? 'Loading profile...' : 'Checking session...'} />
      <Navigate to={to} replace />
    </>
  )
}

function WorkoutDetailRoute() {
  // lazy suspends on its first render even for loaded code, and React then holds the skeleton for 300 ms.
  // The choice is kept for the visit: switching components would remount the page and drop an open edit.
  const [Page] = useState(() => loadedWorkoutDetailPage() ?? WorkoutDetailPage)
  return (
    <Suspense fallback={<WorkoutDetailSkeleton />}>
      <Page />
    </Suspense>
  )
}

function LogoutRoute() {
  const uid = useAuthStore(state => state.user?.uid)
  const { state } = useLocation()
  const { location: pending } = useNavigation()
  // Returning to the original account before Dashboard loads must not revive a cancelled logout.
  if (!uid || state?.logoutUid !== uid || pending?.pathname === '/dashboard') {
    return <AuthRedirect to="/dashboard" />
  }

  return (
    <Suspense fallback={<LoadingState message="Signing out..." />}>
      <LogoutPage />
    </Suspense>
  )
}

function PrivateRouteOutlet() {
  const { user, loading } = useAuthStore()
  if (loading) return <LoadingState message="Checking session..." />
  if (!user) return <AuthRedirect to="/login" />
  return <Outlet />
}

function PublicRouteOutlet() {
  const { pathname, state } = useLocation()
  const { location: pending } = useNavigation()
  const { user, loading } = useAuthStore()
  if (pathname === '/privacy') return state?.fromRegister && !user ? <Outlet /> : <PrivacyPage />
  if (loading) return <LoadingState message="Checking session..." />
  if (user) return <AuthRedirect to="/dashboard" />
  if (pending?.pathname === '/dashboard') return <AuthRedirect to="/login" />
  return <Outlet />
}

function RouteScrollReset() {
  const { pathname, hash, key, state } = useLocation()
  const currentEntry = useEffectEvent(() => ({ key, state }))
  const profileOrigin = useRef<{ key: string; top: number } | null>(null)

  useEffect(() => {
    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual'
    }
  }, [])

  useLayoutEffect(() => {
    if (hash) {
      window.requestAnimationFrame(() => {
        document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
      })
      return
    }

    const { key, state } = currentEntry()
    const previous = profileOrigin.current
    profileOrigin.current = pathname === '/profile' && state?.fromKey
      ? { key: state.fromKey, top: state.scrollY } : null
    const top = previous?.key === key ? previous.top : 0
    window.scrollTo({ top, left: 0, behavior: 'auto' })
    if (!top || window.scrollY >= top) return
    let cancelled = false
    const cancel = () => {
      cancelled = true
      observer.disconnect()
      stopListening()
    }
    const observer = new ResizeObserver(() => {
      if (cancelled) return
      if (document.documentElement.scrollHeight < top + window.innerHeight) return
      observer.disconnect()
      stopListening()
      window.scrollTo({ top, behavior: 'auto' })
    })
    const stopListening = listenForUserScrollCancel(cancel)
    observer.observe(document.body)
    return () => {
      observer.disconnect()
      stopListening()
    }
  }, [pathname, hash])

  return null
}

function RouteDocumentTitle() {
  const { pathname } = useLocation()
  useEffect(() => { document.title = routeTitle(pathname) }, [pathname])
  return null
}

function RootRoute() {
  const current = useLocation()
  const { state, location } = useNavigation()
  const pending = state === 'loading' ? (location ?? null) : null
  const pendingNav = useMemo(() => ({ current, pending }), [current, pending])
  return (
    <PendingNavigationContext.Provider value={pendingNav}>
      <RouteScrollReset />
      <RouteDocumentTitle />
      {pending && <div className="route-loading-bar" role="progressbar" aria-label="Loading screen" />}
      <Outlet />
    </PendingNavigationContext.Provider>
  )
}

const routes = createRoutesFromElements(
  <Route element={<RootRoute />} errorElement={<RouteError framed />}>
    <Route element={<PublicRouteOutlet />}>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RegisterPage />}>
        <Route path="/register" element={null} />
        <Route path="/privacy" element={<PrivacyPage />} />
      </Route>
    </Route>
    <Route id="private" element={<PrivateRouteOutlet />}>
      <Route path="/logout" element={<LogoutRoute />} errorElement={<RouteError framed />} />
      <Route
        lazy={loadProfileRoute}
        errorElement={<RouteError framed />}
        hydrateFallbackElement={<LoadingState message="Loading profile..." />}
      >
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route lazy={loadAppLayout}>
          <Route errorElement={<RouteError />}>
            <Route path="/dashboard" lazy={lazyComponent(loadDashboardPage)} />
            <Route path="/history" lazy={lazyComponent(loadHistoryPage)} />
            <Route path="/history/import" lazy={lazyComponent(loadHistoryImportPage)} />
            <Route path="/progress" lazy={lazyComponent(loadProgressPage)} />
            <Route path="/templates" lazy={lazyComponent(loadTemplatesPage)} />
            <Route path="/templates/new" lazy={lazyComponent(loadTemplateEditorPage)} />
            <Route path="/templates/:id/edit" lazy={lazyComponent(loadTemplateEditorPage)} />
            <Route path="/exercises" lazy={lazyComponent(loadExercisesPage)} />
            <Route path="/exercises/:source/:id" lazy={lazyComponent(loadExerciseDetailPage)} />
            <Route path="/chat" lazy={lazyComponent(loadChatPage)} />
            <Route path="/profile" lazy={lazyComponent(loadProfilePage)} />
            <Route path="/workout/new" lazy={lazyComponent(loadWorkoutPage)} />
            <Route path="/workout/:id" element={<WorkoutDetailRoute />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Route>
    </Route>
  </Route>,
)

function startRouter() {
  const { user, loading } = useAuthStore.getState()
  // React Router starts lazy imports before the first guard renders, including on the installed app's /dashboard.
  if (!user && matchRoutes(routes, window.location)?.some(match => match.route.id === 'private')) {
    if (loading && !mayHaveSavedSession()) return null
    // A blocked Back uses the distance between entries. Retain the position while dropping the previous account's state.
    if (!loading) window.history.replaceState({ idx: window.history.state?.idx }, '', '/login')
  }
  return createBrowserRouter(routes)
}

let router = startRouter()

export default function AppRouter() {
  const [active, setActive] = useState(router)
  useEffect(() => {
    if (active) return
    function initialize() {
      router ??= startRouter()
      if (!router) return
      unsubscribe()
      setActive(router)
    }
    const unsubscribe = useAuthStore.subscribe(initialize)
    initialize()
    return unsubscribe
  }, [active])
  return active ? <RouterProvider router={active} /> : <LoadingState message="Checking session..." />
}
