import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowUpRight, Check, ChevronLeft, Download, LogOut, Pencil, Upload } from 'lucide-react'
import { AnimatePresence } from 'framer-motion'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import BottomSheet from '../components/BottomSheet'
import { deleteAccount } from '../lib/accountDeletionService'
import { getAuthErrorMessage } from '../lib/auth'
import { useWorkoutStore } from '../store/workoutStore'
import { FEEDBACK_EMAIL, feedbackMailto } from '../shared/feedbackMail'
import { useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import { toast } from 'sonner'
import { ProfileSaveNotConfirmedError, updateProfile, type PrimaryGoal, type Units } from '../lib/userProfile'
import { useProfileStore } from '../store/profileStore'
import { useAuthStore } from '../store/authStore'
import { Button, Input } from '../components/ui'
import { pluralize } from '../lib/pluralize'
import { getFirstWorkoutAt, getRecentWorkouts, getWorkoutHistory } from '../lib/workoutService'
import { historyCsv } from '../shared/historyCsv'
import { getRecords } from '../lib/progressService'
import { trainingSinceLabel } from '../shared/workoutDisplay'
import './profile.css'

const GOALS: { value: PrimaryGoal; label: string }[] = [
  { value: 'strength', label: 'Strength' },
  { value: 'hypertrophy', label: 'Muscle growth' },
  { value: 'endurance', label: 'Endurance' },
  { value: 'weight_loss', label: 'Fat loss' },
]

const STATS_WORKOUTS = 50

type Settings = { displayName: string; primaryGoal: PrimaryGoal; weeklyGoal: number; units: Units }

export default function ProfilePage() {
  const { user } = useAuthStore()
  return user && <ProfileSettings key={user.uid} uid={user.uid} email={user.email} />
}

function ProfileSettings({ uid, email }: { uid: string; email: string | null }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [account, setAccount] = useState(false)
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const { profile, setProfile } = useProfileStore()

  const [draft, setDraft] = useState<Partial<Settings>>({})
  const [deleting, setDeleting] = useState<'pending' | 'open' | null>(null)
  const saved: Settings = {
    displayName: profile?.displayName ?? '',
    primaryGoal: profile?.primaryGoal ?? 'hypertrophy',
    weeklyGoal: profile?.weeklyGoal ?? 3,
    units: profile?.units ?? 'kg',
  }
  const { displayName, primaryGoal, weeklyGoal, units } = { ...saved, ...draft }
  const [saving, setSaving] = useState(false)
  const [nameError, setNameError] = useState('')
  const [stats, setStats] = useState<{ workouts: number; records: number } | null>(null)
  const [firstWorkoutAt, setFirstWorkoutAt] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)

  async function exportHistory() {
    setExporting(true)
    try {
      const { workouts, truncated } = await getWorkoutHistory(uid, 250, 20_000)
      const url = URL.createObjectURL(new Blob([historyCsv(workouts)], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `shear-history-${new Date().toISOString().slice(0, 10)}.csv`
      link.click()
      // Some browsers start the download after click returns; the object URL must outlive it.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      if (truncated) toast.message('The file holds your latest 20,000 workouts.')
    } catch {
      toast.error('Could not read your workouts. Try again.')
    } finally {
      setExporting(false)
    }
  }

  useEffect(() => {
    let live = true
    Promise.all([getRecentWorkouts(uid, STATS_WORKOUTS), getRecords(uid)])
      .then(([workouts, { records }]) => {
        if (!live) return
        setStats({ workouts: workouts.length, records: records.length })
      })
      .catch(() => {})
    getFirstWorkoutAt(uid, 'startedAt').then((at) => { if (live) setFirstWorkoutAt(at) }).catch(() => {})
    return () => { live = false }
  }, [uid])

  const changed = displayName !== saved.displayName || primaryGoal !== saved.primaryGoal
    || weeklyGoal !== saved.weeklyGoal || units !== saved.units
  const guard = useUnsavedChangesGuard(changed || saving)
  const leavePending = guard.blocked || deleting === 'pending'

  useEffect(() => {
    if (guard.blocked && !changed && !saving) guard.proceed()
  }, [guard, changed, saving])

  function keepEditing() {
    if (saving) return
    guard.reset()
    setDeleting(null)
  }

  function discard() {
    setDraft({})
    if (deleting === 'pending' && !guard.blocked) setDeleting('open')
  }

  async function saveProfile() {
    if (saving || !changed || !displayName.trim() || !profile) return
    setSaving(true)
    const updated = { displayName: displayName.trim(), primaryGoal, weeklyGoal, units }
    try {
      await updateProfile(uid, updated).catch((error: unknown) => {
        // Firestore keeps the queued write and sends it once connected, so this counts as saved
        if (!(error instanceof ProfileSaveNotConfirmedError)) throw error
      })
      const latest = useProfileStore.getState()
      if (latest.profileUid !== uid || !latest.profile) return
      setProfile(uid, { ...latest.profile, ...updated })
      setDraft({})
      if (deleting === 'pending') setDeleting('open')
      toast.success('Profile saved')
    } catch {
      toast.error('Could not save. Try again.')
    } finally {
      setSaving(false)
    }
  }

  function changeSection(next: boolean) {
    if (account === next) return
    setAccount(next)
    window.scrollTo(0, 0)
  }

  return (
    <div className="settings-page">
      <header className="settings-bar">
        <button type="button" className="settings-back" aria-label="Back" onClick={() => location.state?.returnTo ? navigate(-1) : navigate('/dashboard')}>
          <ChevronLeft size={24} strokeWidth={1.75} />
        </button>
        <nav aria-label="Settings">
          <button type="button" aria-current={!account ? 'page' : undefined} onClick={() => changeSection(false)}>Profile</button>
          <button type="button" aria-current={account ? 'page' : undefined} onClick={() => changeSection(true)}>Account</button>
        </nav>
        {changed && <button type="button" className="settings-save" aria-label="Save changes" disabled={saving} onClick={() => void saveProfile()}>{saving ? 'Saving…' : 'Save'}</button>}
      </header>
      {!account ? <section className="settings-profile">
        <div className="settings-identity">
          <h1 aria-label="Profile">
            <button type="button" aria-label="Edit name" disabled={saving} onClick={() => { setNameError(''); setNameDraft(displayName) }}>
              <span>{displayName}</span><Pencil size={17} strokeWidth={1.75} />
            </button>
          </h1>
          <p>
            {profile?.createdAt && <span className="profile-since">{trainingSinceLabel(profile.createdAt, firstWorkoutAt, true)}</span>}
            {stats && <span>{stats.workouts >= STATS_WORKOUTS ? `${STATS_WORKOUTS}+` : stats.workouts} {pluralize(stats.workouts, 'workout', 'workouts')} · {stats.records} {pluralize(stats.records, 'record', 'records')}</span>}
          </p>
        </div>
        <h2 id="profile-goals">Primary goal</h2>
        <div className="settings-list" role="group" aria-labelledby="profile-goals">
          {GOALS.map(({ value, label }) => (
            <button key={value} type="button" disabled={saving} aria-pressed={primaryGoal === value} onClick={() => setDraft({ ...draft, primaryGoal: value })}>
              {label}{primaryGoal === value && <Check size={21} />}
            </button>
          ))}
        </div>
        <div className="settings-frequency">
          <h2 id="profile-frequency">Workouts per week {weeklyGoal > 7 && <output>{weeklyGoal}</output>}</h2>
          <div className="settings-numbers" role="group" aria-label="Workouts per week">
            {[1, 2, 3, 4, 5, 6, 7].map(n => (
              <button key={n} type="button" disabled={saving} aria-pressed={weeklyGoal === n} onClick={() => setDraft({ ...draft, weeklyGoal: n })}>{n}</button>
            ))}
          </div>
        </div>
        <div className="settings-units">
          <h2 id="profile-units">Weight units</h2>
          <div className="settings-toggle" role="group" aria-labelledby="profile-units">
            {(['kg', 'lbs'] as const).map(unit => (
              <button key={unit} type="button" disabled={saving} aria-pressed={units === unit} onClick={() => setDraft({ ...draft, units: unit })}>{unit}</button>
            ))}
          </div>
        </div>
      </section> : <section className="settings-account">
        <div className="settings-identity">
          <p>Signed in as</p>
          <h1>{email}</h1>
        </div>
        <h2 id="account-history">Workout history</h2>
        <nav className="settings-list" aria-labelledby="account-history">
          <Link to="/history/import">Import history<Upload size={18} /></Link>
          <button type="button" disabled={exporting} onClick={() => void exportHistory()}>
            {exporting ? 'Preparing the file…' : 'Export history'}<Download size={18} />
          </button>
        </nav>
        <div className="settings-help">
          <h2 id="account-help">Help &amp; privacy</h2>
          <nav className="settings-list" aria-labelledby="account-help">
            <a href={feedbackMailto({ platform: 'Web', system: navigator.userAgent, version: typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev', date: new Date() })}>
              <span>Send feedback<small>{FEEDBACK_EMAIL}</small></span><ArrowUpRight size={18} />
            </a>
            <Link to="/privacy">Privacy policy<ArrowUpRight size={18} /></Link>
          </nav>
        </div>
        <div className="settings-list">
          <button type="button" onClick={() => navigate('/logout')}>Sign out<LogOut size={18} /></button>
          <button type="button" className="settings-delete" disabled={saving} onClick={() => setDeleting(changed ? 'pending' : 'open')}>
            Delete account
          </button>
        </div>
      </section>}
      {nameDraft !== null && <BottomSheet title="Your name" initialFocusRef={nameInput} onClose={() => setNameDraft(null)}>
        <form className="settings-name-form" onSubmit={event => {
          event.preventDefault()
          if (!nameDraft.trim()) { setNameError('Enter your name'); return }
          setDraft({ ...draft, displayName: nameDraft.trim() })
          setNameDraft(null)
        }}>
          <input ref={nameInput} aria-label="Name" value={nameDraft} autoComplete="name" maxLength={80}
            aria-invalid={!!nameError} onFocus={event => event.currentTarget.select()}
            onChange={event => { setNameDraft(event.target.value); setNameError('') }} />
          {nameError && <p role="alert" className="ui-field-error">{nameError}</p>}
          <Button type="submit" className="w-full">Done</Button>
        </form>
      </BottomSheet>}
      {leavePending && changed && <BottomSheet title="Save changes?" onClose={keepEditing}>
        <div className="grid gap-2">
          <Button loading={saving} onClick={() => void saveProfile()}>Save and continue</Button>
          <Button variant="ghost" disabled={saving} onClick={discard}>Discard changes</Button>
          <Button variant="ghost" disabled={saving} onClick={keepEditing}>Keep editing</Button>
        </div>
      </BottomSheet>}
      <AnimatePresence>
        {deleting === 'open' && <DeleteAccountSheet onClose={() => setDeleting(null)} />}
      </AnimatePresence>
    </div>
  )
}

const WRONG_PASSWORD = new Set(['auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-login-credentials'])

function DeleteAccountSheet({ onClose }: { onClose: () => void }) {
  const activeWorkout = useWorkoutStore((store) => store.active)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (activeWorkout) { setError('Finish or discard your workout first.'); return }
    if (!navigator.onLine) { setError('Connect to the internet to delete your account.'); return }
    if (!password) { setError('Enter your password.'); return }
    setBusy(true)
    setError('')
    try {
      await deleteAccount(password)
    } catch (cause) {
      const code = typeof cause === 'object' && cause && 'code' in cause ? String(cause.code) : ''
      setError(WRONG_PASSWORD.has(code) ? 'Wrong password.'
        : code.startsWith('auth/') ? getAuthErrorMessage(cause, 'login')
        : cause instanceof Error && cause.message ? cause.message : 'Could not delete your account. Try again.')
      setBusy(false)
    }
  }

  return (
    <BottomSheet title="Delete account" onClose={busy ? () => undefined : onClose}>
      <form className="profile-delete-sheet" onSubmit={(event) => { void submit(event) }}>
        <p>This deletes your account, profile, plans, workouts, records and check-ins at once. It cannot be undone.</p>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium" style={{ color: 'var(--muted)' }}>Password</span>
          <Input type="password" autoComplete="current-password" disabled={busy} value={password} onChange={(event) => { setPassword(event.target.value); setError('') }} />
        </label>
        {error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        <p>Forgot your password? Sign out and use “Forgot password?” on the sign-in screen.</p>
        <Button type="submit" loading={busy} className="w-full">Delete account</Button>
      </form>
    </BottomSheet>
  )
}
