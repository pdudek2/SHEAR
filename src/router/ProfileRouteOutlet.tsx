import { useEffect } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuthStore } from '../store/authStore'
import { useProfileStore } from '../store/profileStore'
import { ActionFeedback } from '../components/ActionFeedback'
import { LoadingState } from '../components/ui'

export default function ProfileRouteOutlet() {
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
