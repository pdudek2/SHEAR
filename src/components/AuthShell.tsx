import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { showLoginLight } from '../shared/entry'
import './entry.css'
import BrandMark from './BrandMark'

interface AuthShellProps {
  title: string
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

export default function AuthShell({ title, login, children }: AuthShellProps) {
  return <div className="entry">
    <main className={login && showLoginLight ? 'entry-light' : undefined}>
      <Link to="/" className="entry-brand"><BrandMark />SHEAR</Link>
      <h1>{title}</h1>
      {children}
    </main>
  </div>
}
