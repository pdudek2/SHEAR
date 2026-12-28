import { Profiler } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MobileInteractionProvider, { useMobileInteraction, useSyncMobileFocus } from '../MobileInteractionProvider'

function Probe() {
  const state = useMobileInteraction()
  const syncFocus = useSyncMobileFocus()
  return (
    <>
      <input aria-label="Weight" />
      <button type="submit">Save</button>
      <button type="button" onClick={() => {
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
        syncFocus()
      }}>Log</button>
      <output data-testid="state">
        {JSON.stringify(state)}
      </output>
    </>
  )
}

describe('MobileInteractionProvider', () => {
  let viewport: EventTarget & { height: number; offsetTop: number }

  beforeEach(() => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 })
    viewport = Object.assign(new EventTarget(), { height: 844, offsetTop: 0 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  })

  afterEach(() => {
    document.documentElement.style.removeProperty('--mobile-viewport-bottom-inset')
    document.documentElement.removeAttribute('data-mobile-input-focused')
  })

  it('publishes focused input and reduced visual viewport geometry', () => {
    render(<MobileInteractionProvider><Probe /></MobileInteractionProvider>)
    fireEvent.focus(screen.getByRole('textbox', { name: 'Weight' }))
    viewport.height = 500
    act(() => viewport.dispatchEvent(new Event('resize')))

    expect(screen.getByTestId('state')).toHaveTextContent('"inputFocused":true')
    expect(screen.getByTestId('state')).toHaveTextContent('"viewportBottomInset":344')
    expect(screen.getByTestId('state')).toHaveTextContent('"compactFixedUi":true')
    expect(document.documentElement.style.getPropertyValue('--mobile-viewport-bottom-inset')).toBe('344px')
  })

  it('keeps input focus through a submit click before deferred focusout clears it', () => {
    vi.useFakeTimers()
    try {
      render(<MobileInteractionProvider><Probe /></MobileInteractionProvider>)
      const input = screen.getByRole('textbox', { name: 'Weight' })
      const submit = screen.getByRole('button', { name: 'Save' })
      Object.defineProperty(submit, 'isContentEditable', { configurable: true, value: false })

      act(() => {
        input.focus()
        fireEvent.focusOut(input)
        submit.focus()
        fireEvent.focusIn(submit)
        fireEvent.click(submit)
      })

      expect(screen.getByTestId('state')).toHaveTextContent('"inputFocused":true')

      act(() => vi.runAllTimers())
      expect(screen.getByTestId('state')).toHaveTextContent('"inputFocused":false')
    } finally {
      vi.useRealTimers()
    }
  })

  it('falls back to window geometry without visualViewport', () => {
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined })
    render(<MobileInteractionProvider><Probe /></MobileInteractionProvider>)
    expect(screen.getByTestId('state')).toHaveTextContent('"visualViewportHeight":844')
    expect(screen.getByTestId('state')).toHaveTextContent('"viewportBottomInset":0')
  })

  it('does not re-render consumers when visualViewport scroll/resize reports identical geometry', () => {
    const onRender = vi.fn()
    function Counter() {
      useMobileInteraction()
      return null
    }
    render(
      <MobileInteractionProvider>
        <Profiler id="counter" onRender={onRender}>
          <Counter />
        </Profiler>
      </MobileInteractionProvider>,
    )
    expect(onRender).toHaveBeenCalledTimes(1)

    act(() => {
      viewport.dispatchEvent(new Event('scroll'))
      viewport.dispatchEvent(new Event('resize'))
      window.dispatchEvent(new Event('resize'))
    })
    expect(onRender).toHaveBeenCalledTimes(1)
  })

  it('synchronously clears inputFocused on syncFocus without waiting for deferred focusout', () => {
    vi.useFakeTimers()
    try {
      render(<MobileInteractionProvider><Probe /></MobileInteractionProvider>)
      const input = screen.getByRole('textbox', { name: 'Weight' })
      const log = screen.getByRole('button', { name: 'Log' })

      act(() => {
        input.focus()
        fireEvent.focusIn(input)
      })
      expect(screen.getByTestId('state')).toHaveTextContent('"inputFocused":true')

      act(() => {
        fireEvent.focusOut(input)
        input.blur()
        fireEvent.click(log)
      })
      // Immediately false in the same commit — no two-stage jump waiting for setTimeout(0).
      expect(screen.getByTestId('state')).toHaveTextContent('"inputFocused":false')
      expect(document.documentElement.hasAttribute('data-mobile-input-focused')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
