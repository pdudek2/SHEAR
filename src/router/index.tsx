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
import { useProfileStore } from '../store/profileStore'
import { ActionFeedback } from '../components/ActionFeedback'
import { LoadingState } from '../components/ui'
import AppLayout from '../components/AppLayout'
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

const LandingPage = lazy(loadLandingPage)
const PrivacyPage = lazy(loadPrivacyPage)
const LoginPage = lazy(loadLoginPage)
const LogoutPage = lazy(loadLogoutPage)
const RegisterPage = lazy(loadRegisterPage)
const DashboardPage = lazy(loadDashboardPage)
const OnboardingPage = lazy(loadOnboardingPage)
const WorkoutPage = lazy(loadWorkoutPage)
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

export function ProfileRouteOutlet() {
  const { user } = useAuthStore()
  const location = useLocation()
  const { profileUid, status, loadProfile } = useProfileStore()

  useEffect(() => {
    if (user && profileUid !== user.uid) void loadProfile(user.uid)
  }, [loadProfile, profileUid, user])

  if (!user || profileUid !== user.uid || status === 'loading') {
    return <LoadingState message="Loading profile..." />
  }

  if (status === 'error') {
    return (
      <div className="page-shell flex items-center justify-center">
        <div className="page-container max-w-lg">
          <ActionFeedback
            status="error"
            message="Could not load your profile. Check your connection and try again."
            onRetry={() => { void loadProfile(user.uid) }}
          />
        </div>
      </div>
    )
  }

  if (status === 'missing') {
    return location.pathname === '/onboarding'
      ? <Outlet />
      : <Navigate to="/onboarding" replace />
  }

  return location.pathname === '/onboarding'
    ? <Navigate to="/dashboard" replace />
    : <Outlet />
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
        <Route path="/register" />
        <Route path="/privacy" element={<PrivacyPage />} />
      </Route>
    </Route>
    <Route element={<PrivateRouteOutlet />}>
      <Route path="/logout" element={<LogoutRoute />} />
      <Route element={<ProfileRouteOutlet />}>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route element={<AppLayout />}>
          <Route errorElement={<RouteError />}>
            <Route path="/dashboard" element={<DashboardPage />} />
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
            <Route path="/workout/new" element={<WorkoutPage />} />
            <Route path="/workout/:id" element={<WorkoutDetailPage />} />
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
