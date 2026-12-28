import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { springAt, omegaOf, SPRING } from '../../shared/motion'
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

  describe('the line under the section', () => {
    afterEach(() => {
      vi.restoreAllMocks()
      Reflect.deleteProperty(HTMLElement.prototype, 'animate')
    })

    it('goes on from its place and speed on the next page, turns back halfway, and starts in place after another tab', async () => {
      let now = 1000
      vi.spyOn(performance, 'now').mockImplementation(() => now)
      const left: Record<string, number> = { Today: 0, Plans: 100, Exercises: 200 }
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return { left: this.tagName === 'I' ? left[this.parentElement!.textContent!] : 0 } as DOMRect
      })
      const starts: number[] = []
      Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: (frames: { transform: string }[]) => {
        starts.push(parseFloat(frames[0]!.transform.slice(11)))
        return { cancel: () => undefined }
      } })
      const Page = ({ at }: { at: '/dashboard' | '/templates' | '/exercises' | null }) =>
        <MemoryRouter>{at && <TrainSubNav key={at} current={at} />}</MemoryRouter>

      const view = render(<Page at="/dashboard" />)
      expect(starts).toEqual([])
      view.rerender(<Page at="/templates" />)
      expect(starts).toEqual([-100])
      now += 60
      const omega = omegaOf(SPRING.layout)
      const halfway = springAt(-100, 0, omega, 0.06)
      view.rerender(<Page at="/dashboard" />)
      expect(starts[1]).toBeCloseTo(100 + halfway.x, 1)
      now += 10
      // Still going right for a moment, so it keeps its speed when it turns.
      view.rerender(<Page at="/exercises" />)
      expect(starts[2]! + 200).toBeCloseTo(springAt(100 + halfway.x, halfway.v, omega, 0.01).x, 1)
      expect(starts[2]! + 200).toBeGreaterThan(100 + halfway.x)

      view.rerender(<Page at={null} />)
      await Promise.resolve()
      view.rerender(<Page at="/dashboard" />)
      expect(starts).toHaveLength(3)
    })
  })
})
