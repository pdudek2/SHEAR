import { useState } from 'react'
import type * as React from 'react'
import { Link, Outlet, useMatch } from 'react-router-dom'
import { getAuthErrorMessage, registerUser } from '../lib/auth'
import { PasswordField } from '../components/PasswordField'
import AuthShell from '../components/AuthShell'
import { Button, Input } from '../components/ui'

export default function RegisterPage() {
  const policy = useMatch('/privacy')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  if (policy) return <Outlet />

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (loading) return
    setError('')
    setLoading(true)
    try {
      await registerUser(email, password)
      // onAuthStateChanged zaktualizuje store → PublicRoute przekieruje
    } catch (err) {
      setError(getAuthErrorMessage(err, 'register'))
      setLoading(false)
    }
  }

  return (
    <AuthShell title="Create account">
      <form onSubmit={handleSubmit} className="entry-auth" aria-describedby={error ? 'register-form-error' : undefined}>
        <div className="entry-field">
          <label htmlFor="register-email">Email</label>
          <Input
            id="register-email"
            name="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
          />
        </div>

        <PasswordField value={password} onChange={setPassword} />
        <p className="entry-legal">See how we use your data in our <Link to="/privacy" state={{ fromRegister: true }}>Privacy policy</Link>.</p>

        {error && <p id="register-form-error" role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>}

        <Button type="submit" loading={loading} className="entry-submit">
          Create account
        </Button>
        <div className="entry-alt">Already have an account? <Link to="/login">Sign in</Link></div>
      </form>
    </AuthShell>
  )
}
