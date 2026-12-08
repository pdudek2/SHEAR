import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { TrainSubNav } from '../TrainSubNav'

vi.mock('../../router/pageLoaders', () => ({ preloadRouteByPath: async () => undefined }))

function Where() {
  const location = useLocation()
  return <output aria-label="Path">{`${location.pathname} ${location.key}`}</output>
}

describe('TrainSubNav', () => {
  it.each([
    ['/dashboard', 'Today'],
    ['/templates', 'Plans'],
    ['/exercises', 'Exercises'],
  ] as const)('on %s marks %s as the current section and pushes the others', (path, label) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={<><TrainSubNav current={path} /><Where /></>} />
        </Routes>
      </MemoryRouter>,
    )
    const nav = screen.getByRole('navigation', { name: 'Train sections' })
    const buttons = within(nav).getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toEqual(['Today', 'Plans', 'Exercises'])
    expect(buttons.filter((button) => button.getAttribute('aria-current') === 'page').map((button) => button.textContent)).toEqual([label])

    const before = screen.getByRole('status', { name: 'Path' }).textContent
    fireEvent.click(within(nav).getByRole('button', { name: label }))
    expect(screen.getByRole('status', { name: 'Path' })).toHaveTextContent(before!)

    const other = buttons.find((button) => button.textContent !== label)!
    fireEvent.click(other)
    expect(screen.getByRole('status', { name: 'Path' })).toHaveTextContent(new RegExp(`^${['/dashboard', '/templates', '/exercises'][buttons.indexOf(other)]} `))
  })
})
