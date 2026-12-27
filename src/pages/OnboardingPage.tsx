import { useState } from 'react'
import type * as React from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { saveProfile, type UserProfile } from '../lib/userProfile'
import { useProfileStore } from '../store/profileStore'
import { useAuthStore } from '../store/authStore'
import AuthShell from '../components/AuthShell'
import { Button, Input } from '../components/ui'

import { TrainingPreferences } from './TrainingPreferences'

export default function OnboardingPage() {
  const { user } = useAuthStore()
  const { setProfile } = useProfileStore()
  const navigate = useNavigate()

  const [draft, setDraft] = useState<Pick<UserProfile, 'displayName' | 'primaryGoal' | 'weeklyGoal' | 'units'>>({
    displayName: '', primaryGoal: 'hypertrophy', weeklyGoal: 3, units: 'kg',
  })
  const [loading, setLoading] = useState(false)
  const [nameError, setNameError] = useState('')
  const [submitError, setSubmitError] = useState('')

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!user || loading) return
    if (!draft.displayName.trim()) {
      setNameError('Enter your name')
      return
    }
    setNameError('')
    setSubmitError('')
    setLoading(true)
    try {
      const profile = await saveProfile(user.uid, { ...draft, displayName: draft.displayName.trim(), createdAt: Date.now() })
      if (useAuthStore.getState().user?.uid !== user.uid) return
      setProfile(user.uid, profile)
      navigate('/dashboard', { replace: true })
    } catch {
      const message = 'Could not save your profile. Try again.'
      setSubmitError(message)
      setLoading(false)
      toast.error(message)
    }
  }

  return <AuthShell title="Your profile" action={
    !loading && user && <Link className="entry-logout" to="/logout" state={{ logoutUid: user.uid }} replace>Sign out</Link>
  }>
    <form className="entry-setup" onSubmit={handleSubmit}>
      <div className="entry-field">
        <label htmlFor="onboarding-display-name">Your name</label>
        <Input id="onboarding-display-name" name="displayName" autoComplete="name" disabled={loading}
          placeholder="First name or nickname" maxLength={80} error={nameError} value={draft.displayName}
          onChange={event => {
            setDraft({ ...draft, displayName: event.target.value })
            setNameError('')
          }} />
      </div>
      <TrainingPreferences {...draft} compactGoal disabled={loading} onChange={patch => setDraft({ ...draft, ...patch })} />
      <p className="entry-hint">You can change these settings anytime.</p>
      {submitError && <p role="alert" className="ui-field-error">{submitError}</p>}
      <div className="entry-continue">
        <Button type="submit" className="entry-submit w-full" loading={loading}>Continue</Button>
      </div>
    </form>
  </AuthShell>
}
