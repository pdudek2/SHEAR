import { useState } from 'react'
import type * as React from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getAuthErrorMessage, loginUser, resetPassword } from '../lib/auth'
import { PasswordField } from '../components/PasswordField'
import AuthShell from '../components/AuthShell'
import { Button, Input } from '../components/ui'

const resetSent = 'If an account exists, we have sent a password reset link.'

type LoginField = 'email' | 'password'

interface LoginError {
  field: LoginField
  message: string
}

export default function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<LoginError | null>(null)
  const [searchParams] = useSearchParams()
  const [resetNotice, setResetNotice] = useState(() => (searchParams.get('deleted') === '1' ? 'Your account has been deleted.' : ''))
  const [loading, setLoading] = useState(false)
  const [resetLoading, setResetLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (loading || resetLoading) return
    setError(null)
    setResetNotice('')
    setLoading(true)
    try {
      await loginUser(email, password)
      // onAuthStateChanged zaktualizuje store → PublicRoute przekieruje
    } catch (err) {
      setError({ field: 'password', message: getAuthErrorMessage(err, 'login') })
      setLoading(false)
    }
  }

  async function handlePasswordReset() {
    const normalizedEmail = email.trim()
    setError(null)
    setResetNotice('')

    if (!normalizedEmail) {
      setError({ field: 'email', message: 'Enter your email and we will send a password reset link.' })
      return
    }

    setResetLoading(true)
    try {
      await resetPassword(normalizedEmail)
      setResetNotice(resetSent)
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'auth/user-not-found') {
        setResetNotice(resetSent)
        return
      }
      setError({ field: 'email', message: 'Could not send the link. Check your email and try again.' })
    } finally {
      setResetLoading(false)
    }
  }

  const describedBy = resetNotice ? 'login-reset-notice' : undefined

  return (
    <AuthShell title="Welcome back" login>
      <form onSubmit={handleSubmit} className="entry-auth" aria-describedby={describedBy}>
        <div className="entry-field">
          <label htmlFor="login-email">Email</label>
          <Input
            id="login-email"
            name="email"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              if (error?.field === 'email') setError(null)
            }}
            error={error?.field === 'email' ? error.message : undefined}
            autoComplete="email"
            required
          />
        </div>

        <PasswordField value={password} onChange={value => {
          setPassword(value)
          if (error?.field === 'password') setError(null)
        }} error={error?.field === 'password' ? error.message : undefined}
          reset={<button type="button" onClick={handlePasswordReset} disabled={loading || resetLoading}>
            {resetLoading ? 'Sending…' : 'Forgot password?'}
          </button>} />

        {resetNotice && <p id="login-reset-notice" role="status" className="text-sm" style={{ color: 'var(--success)' }}>{resetNotice}</p>}

        <Button type="submit" loading={loading} disabled={resetLoading} className="entry-submit">
          Sign in
        </Button>
        <div className="entry-alt">New to SHEAR? <Link to="/register">Create account</Link></div>
      </form>
    </AuthShell>
  )
}
