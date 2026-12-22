import { useState, type ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Input } from './ui'

interface Props {
  value: string
  onChange: (value: string) => void
  error?: string
  reset?: ReactNode
}

export function PasswordField({ value, onChange, error, reset }: Props) {
  const [visible, setVisible] = useState(false)
  const id = reset ? 'login-password' : 'register-password'
  const Icon = visible ? EyeOff : Eye
  return <div className="entry-field">
    <label htmlFor={id}>Password</label>
    <div className="entry-password">
      <Input id={id} name="password" type={visible ? 'text' : 'password'}
        autoComplete={reset ? 'current-password' : 'new-password'} required
        minLength={reset ? undefined : 6} aria-describedby={reset ? undefined : 'register-password-help'}
        value={value} onChange={event => onChange(event.target.value)} error={error} />
      <button type="button" className="entry-eye" aria-controls={id}
        onMouseDown={event => event.preventDefault()} onClick={() => setVisible(!visible)}>
        <span className="sr-only">{visible ? 'Hide password' : 'Show password'}</span>
        <Icon size={21} strokeWidth={1.7} aria-hidden />
      </button>
    </div>
    <div className="entry-aside">{reset ?? <small id="register-password-help">6+ characters</small>}</div>
  </div>
}
