import { createContext, useContext, useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'

import { observeAuth, type AuthUser } from './firebase'
import { useActiveSession } from './useActiveSession'
import type { RowSelection } from '../../src/shared/workoutSelection'
import { useWorkoutClosure } from './useWorkoutClosure'

type AuthRuntime = { user: AuthUser | null | undefined; startupError: boolean }
type ActiveRuntime = ReturnType<typeof useActiveSession>
type ClosureRuntime = ReturnType<typeof useWorkoutClosure>

const AuthContext = createContext<AuthRuntime | null>(null)
const ActiveContext = createContext<ActiveRuntime | null>(null)
type Selection = RowSelection | null
const SelectionContext = createContext<[Selection, Dispatch<SetStateAction<Selection>>] | null>(null)
const ClosureContext = createContext<ClosureRuntime | null>(null)

export function AuthRuntimeProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined)
  const [startupError, setStartupError] = useState(false)
  useEffect(() => observeAuth(setUser, () => setStartupError(true)), [])
  const value = useMemo(() => ({ user, startupError }), [startupError, user])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function ActiveRuntimeProvider({ uid, children }: { uid: string | null; children: ReactNode }) {
  const active = useActiveSession(uid)
  return <ActiveContext.Provider value={active}><SelectionProvider>{children}</SelectionProvider></ActiveContext.Provider>
}

function SelectionProvider({ children }: { children: ReactNode }) {
  const selection = useState<Selection>(null)
  return <SelectionContext.Provider value={selection}>{children}</SelectionContext.Provider>
}

export function useWorkoutSelection() {
  const value = useContext(SelectionContext)
  if (!value) throw new Error('ActiveRuntimeProvider is missing.')
  return value
}

export function ClosureRuntimeProvider({ uid, children }: { uid: string; children: ReactNode }) {
  const { savedSession, unchangedSession } = useActiveRuntime()
  const closure = useWorkoutClosure(uid, savedSession, unchangedSession)
  return <ClosureContext.Provider value={closure}>{children}</ClosureContext.Provider>
}

export function useAuthRuntime(): AuthRuntime {
  const value = useContext(AuthContext)
  if (!value) throw new Error('AuthRuntimeProvider is missing.')
  return value
}

export function useActiveRuntime(): ActiveRuntime {
  const value = useContext(ActiveContext)
  if (!value) throw new Error('ActiveRuntimeProvider is missing.')
  return value
}

export function useClosureRuntime(): ClosureRuntime {
  const value = useContext(ClosureContext)
  if (!value) throw new Error('ClosureRuntimeProvider is missing.')
  return value
}

export function useOptionalClosureRuntime(): ClosureRuntime | null {
  return useContext(ClosureContext)
}
