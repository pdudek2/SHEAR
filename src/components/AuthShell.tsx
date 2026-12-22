import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { showLoginLight } from '../shared/entry'
import './entry.css'
import BrandMark from './BrandMark'

interface AuthShellProps {
  title: string
  subtitle?: string
  login?: boolean
  children: ReactNode
}

export function BrandLink() {
  return (
    <Link to="/" className="auth-brand">
      <span className="auth-brand-mark">
        <BrandMark />
      </span>
      SHEAR
    </Link>
  )
}

export default function AuthShell({ title, subtitle, login, children }: AuthShellProps) {
  if (!subtitle) return <div className="entry">
    <main className={login && showLoginLight ? 'entry-light' : undefined}>
      <Link to="/" className="entry-brand"><BrandMark />SHEAR</Link>
      <h1>{title}</h1>
      {children}
    </main>
  </div>
  return (
    <div className="auth-shell">
      <header className="landing-bar">
        <BrandLink />
      </header>

      <main className="auth-main">
        <div className="auth-head">
          <h1>{title}</h1>
          <p>{subtitle}</p>
          <i className="auth-seam" aria-hidden="true" />
        </div>
        <div className="auth-panel">
          {children}
        </div>
      </main>
    </div>
  )
}
