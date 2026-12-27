import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import AppLayout from '../AppLayout'

vi.mock('../TopNav', () => ({ default: () => null }))
vi.mock('../BottomNav', () => ({ default: () => null }))
vi.mock('../../hooks/usePassiveActiveSessionSync', () => ({ usePassiveActiveSessionSync: () => {} }))

it('keeps focus when the new page has already received input focus before the next frame', () => {
  vi.useFakeTimers()
  try {
    render(
      <MemoryRouter initialEntries={['/templates/new']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/templates/new" element={<textarea aria-label="Plan text" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const field = screen.getByRole('textbox')
    act(() => field.focus())
    act(() => vi.advanceTimersToNextFrame())
    expect(field).toHaveFocus()
  } finally {
    vi.useRealTimers()
  }
})
