import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactElement,
} from 'react'

export interface MobileInteractionState {
  inputFocused: boolean
  visualViewportHeight: number
  viewportBottomInset: number
  compactFixedUi: boolean
}

function isEditable(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable)
}

function readState(inputFocused = isEditable(document.activeElement)): MobileInteractionState {
  const viewport = window.visualViewport
  const height = viewport?.height ?? window.innerHeight
  const offsetTop = viewport?.offsetTop ?? 0
  const viewportBottomInset = Math.max(0, window.innerHeight - offsetTop - height)

  return {
    inputFocused,
    visualViewportHeight: height,
    viewportBottomInset,
    compactFixedUi: inputFocused || viewportBottomInset >= 96,
  }
}

function sameState(a: MobileInteractionState, b: MobileInteractionState): boolean {
  return a.inputFocused === b.inputFocused
    && a.visualViewportHeight === b.visualViewportHeight
    && a.viewportBottomInset === b.viewportBottomInset
    && a.compactFixedUi === b.compactFixedUi
}

const noop = () => undefined
const MobileInteractionContext = createContext<MobileInteractionState | null>(null)
const MobileInteractionSyncContext = createContext<() => void>(noop)

// The provider and its hook intentionally form one public context boundary.
// eslint-disable-next-line react-refresh/only-export-components
export function useMobileInteraction(): MobileInteractionState {
  const value = useContext(MobileInteractionContext)
  if (!value) throw new Error('useMobileInteraction must be used inside MobileInteractionProvider')
  return value
}

// Synchronizes input focus immediately when an action blurs an input and updates layout in the same commit.
// eslint-disable-next-line react-refresh/only-export-components
export function useSyncMobileFocus(): () => void {
  return useContext(MobileInteractionSyncContext)
}

export default function MobileInteractionProvider({ children }: PropsWithChildren): ReactElement {
  const [state, setState] = useState<MobileInteractionState>(() => readState())
  const focusOutTimerRef = useRef<number | null>(null)

  const commitState = useCallback((next: MobileInteractionState) => {
    setState((current) => (sameState(current, next) ? current : next))
  }, [])

  const syncFocusState = useCallback(() => {
    if (focusOutTimerRef.current !== null) {
      window.clearTimeout(focusOutTimerRef.current)
      focusOutTimerRef.current = null
    }
    commitState(readState())
  }, [commitState])

  useEffect(() => {
    const updateGeometry = () => setState((current) => {
      const next = readState(current.inputFocused)
      return sameState(current, next) ? current : next
    })
    const onFocusIn = (event: FocusEvent) => {
      if (!isEditable(event.target)) return
      if (focusOutTimerRef.current !== null) {
        window.clearTimeout(focusOutTimerRef.current)
        focusOutTimerRef.current = null
      }
      commitState(readState(true))
    }
    const onFocusOut = () => {
      if (focusOutTimerRef.current !== null) window.clearTimeout(focusOutTimerRef.current)
      focusOutTimerRef.current = window.setTimeout(() => {
        focusOutTimerRef.current = null
        commitState(readState())
      }, 0)
    }
    const viewport = window.visualViewport

    window.addEventListener('focusin', onFocusIn)
    window.addEventListener('focusout', onFocusOut)
    window.addEventListener('resize', updateGeometry, { passive: true })
    viewport?.addEventListener('resize', updateGeometry, { passive: true })
    viewport?.addEventListener('scroll', updateGeometry, { passive: true })

    return () => {
      if (focusOutTimerRef.current !== null) {
        window.clearTimeout(focusOutTimerRef.current)
        focusOutTimerRef.current = null
      }
      window.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('focusout', onFocusOut)
      window.removeEventListener('resize', updateGeometry)
      viewport?.removeEventListener('resize', updateGeometry)
      viewport?.removeEventListener('scroll', updateGeometry)
    }
  }, [commitState])

  useLayoutEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--mobile-viewport-bottom-inset', `${state.viewportBottomInset}px`)
    root.style.setProperty('--mobile-visual-viewport-height', `${state.visualViewportHeight}px`)
    root.toggleAttribute('data-mobile-input-focused', state.inputFocused)
  }, [state.viewportBottomInset, state.visualViewportHeight, state.inputFocused])

  useEffect(() => () => {
    const root = document.documentElement
    root.style.removeProperty('--mobile-viewport-bottom-inset')
    root.style.removeProperty('--mobile-visual-viewport-height')
    root.removeAttribute('data-mobile-input-focused')
  }, [])

  return (
    <MobileInteractionSyncContext.Provider value={syncFocusState}>
      <MobileInteractionContext.Provider value={state}>
        {children}
      </MobileInteractionContext.Provider>
    </MobileInteractionSyncContext.Provider>
  )
}
