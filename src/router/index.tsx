import { lazy, Suspense, useEffect, useEffectEvent, useRef } from 'react'
import {
  createBrowserRouter,
  createRoutesFromElements,
  Navigate,
  Outlet,
  Route,
  RouterProvider,
  useLocation,
} from 'react-router-dom'
import { useAuthStore } from '../store/authStore'
import { prepareUserSession } from '../lib/auth'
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

function LogoutRoute() {
  return (
    <Suspense fallback={<LoadingState message="Signing out..." />}>
      <LogoutPage />
    </Suspense>
  )
}

function PrivateRouteOutlet() {
  const { user, loading } = useAuthStore()
  if (loading) return <LoadingState message="Checking session..." />
  if (!user) return <Navigate to="/login" replace />
  return <Outlet />
}

function PublicRouteOutlet() {
  const { pathname, state } = useLocation()
  const { user, loading } = useAuthStore()
  if (pathname === '/privacy') return state?.fromRegister && !user ? <Outlet /> : <PrivacyPage />
  if (loading) return <LoadingState message="Checking session..." />
  if (user) return <Navigate to="/dashboard" replace />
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

const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<RootRoute />} errorElement={<RouteError framed />}>
    <Route element={<PublicRouteOutlet />}>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RegisterPage />}>
        <Route path="/register" element={null} />
        <Route path="/privacy" element={<PrivacyPage />} />
      </Route>
    </Route>
    <Route element={<PrivateRouteOutlet />}>
      <Route path="/logout" element={<LogoutRoute />} />
      <Route lazy={loadProfileRoute} hydrateFallbackElement={<LoadingState message="Loading profile..." />}>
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
))

export default function AppRouter() {
  return <RouterProvider router={router} />
}
