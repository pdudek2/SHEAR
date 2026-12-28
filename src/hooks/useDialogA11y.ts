import { useEffect, useEffectEvent, useRef } from 'react'
import type { RefObject } from 'react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
    .filter((element) => !element.hasAttribute('disabled') && !element.getAttribute('aria-hidden'))
}

// A closing dialog can unmount after the next one opens (exit animations), so the lock is counted, not saved per dialog.
let scrollLocks = 0
let unlockedOverflow = ''

interface UseDialogA11yOptions {
  containerRef: RefObject<HTMLElement | null>
  onClose: () => void
  initialFocusRef?: RefObject<HTMLElement | null>
  /** False while a dialog animates out: it releases keys, scroll and focus before it unmounts. */
  active?: boolean
  /** Another dialog is over this one; the field in use gets focus back after it. */
  suspended?: boolean
}

export function useDialogA11y({
  containerRef,
  onClose,
  initialFocusRef,
  active = true,
  suspended = false,
}: UseDialogA11yOptions) {
  const closeDialog = useEffectEvent(onClose)
  const opener = useRef<HTMLElement | null>(null)
  const resume = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const dialog = containerRef.current
    // Opened again on its way out, a dialog starts over instead of on the button that closed it.
    if (!active) resume.current = null
    if (!dialog || !active || suspended) return
    const dialogElement: HTMLElement = dialog

    if (scrollLocks === 0) unlockedOverflow = document.body.style.overflow
    scrollLocks += 1
    document.body.style.overflow = 'hidden'

    const focusInitialElement = () => {
      const preferred = initialFocusRef?.current
      const fallback = getFocusableElements(dialogElement)[0] ?? dialogElement
      ;(preferred ?? fallback)?.focus()
    }

    if (resume.current?.isConnected) resume.current.focus()
    else {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      focusInitialElement()
    }
    resume.current = null

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeDialog()
        return
      }

      if (event.key !== 'Tab') return

      const focusableElements = getFocusableElements(dialogElement)
      if (focusableElements.length === 0) {
        event.preventDefault()
        dialogElement.focus()
        return
      }

      const first = focusableElements[0]
      const last = focusableElements[focusableElements.length - 1]
      const activeElement = document.activeElement as HTMLElement | null

      if (event.shiftKey) {
        if (activeElement === first || !dialogElement.contains(activeElement)) {
          event.preventDefault()
          last.focus()
        }
        return
      }

      if (activeElement === last || !dialogElement.contains(activeElement)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      scrollLocks -= 1
      if (scrollLocks === 0) document.body.style.overflow = unlockedOverflow
      const focused = document.activeElement
      if (focused instanceof HTMLElement && dialogElement.contains(focused)) resume.current = focused
      if (!focused || focused === document.body || resume.current) opener.current?.focus?.()
    }
  }, [containerRef, initialFocusRef, active, suspended])
}
