import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react'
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

const LandingPage = lazy(loadLandingPage)
const PrivacyPage = lazy(loadPrivacyPage)
const LoginPage = lazy(loadLoginPage)
const LogoutPage = lazy(loadLogoutPage)
const RegisterPage = lazy(loadRegisterPage)
const OnboardingPage = lazy(loadOnboardingPage)
const WorkoutDetailPage = lazy(loadWorkoutDetailPage)
const HistoryPage = lazy(loadHistoryPage)
const HistoryImportPage = lazy(loadHistoryImportPage)
const ProfilePage = lazy(loadProfilePage)
const ExercisesPage = lazy(loadExercisesPage)
const ExerciseDetailPage = lazy(loadExerciseDetailPage)
const TemplatesPage = lazy(loadTemplatesPage)
const TemplateEditorPage = lazy(loadTemplateEditorPage)
const ProgressPage = lazy(loadProgressPage)
const ChatPage = lazy(loadChatPage)
const NotFoundPage = lazy(loadNotFoundPage)

function AuthRedirect({ to }: { to: '/dashboard' | '/login' }) {
  return (
    <>
      <LoadingState message={to === '/dashboard' ? 'Loading profile...' : 'Checking session...'} />
      <Navigate to={to} replace />
    </>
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

  useEffect(() => {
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
    const observer = new ResizeObserver(() => {
      if (document.documentElement.scrollHeight < top + window.innerHeight) return
      observer.disconnect()
      window.scrollTo({ top, behavior: 'auto' })
    })
    observer.observe(document.body)
    return () => observer.disconnect()
  }, [pathname, hash])

  return null
}

function RouteDocumentTitle() {
  const { pathname } = useLocation()
  useEffect(() => { document.title = routeTitle(pathname) }, [pathname])
  return null
}

function RootRoute() {
  return (
    <>
      <RouteScrollReset />
      <RouteDocumentTitle />
      <Outlet />
    </>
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
            <Route path="/dashboard" lazy={async () => ({ Component: (await loadDashboardPage()).default })} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/history/import" element={<HistoryImportPage />} />
            <Route path="/progress" element={<ProgressPage />} />
            <Route path="/templates" element={<TemplatesPage />} />
            <Route path="/templates/new" element={<TemplateEditorPage />} />
            <Route path="/templates/:id/edit" element={<TemplateEditorPage />} />
            <Route path="/exercises" element={<ExercisesPage />} />
            <Route path="/exercises/:source/:id" element={<ExerciseDetailPage />} />
            <Route path="/chat" element={<ChatPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/workout/new" lazy={async () => ({ Component: (await loadWorkoutPage()).default })} />
            <Route path="/workout/:id" element={
              <Suspense fallback={<WorkoutDetailSkeleton />}>
                <WorkoutDetailPage />
              </Suspense>
            } />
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
