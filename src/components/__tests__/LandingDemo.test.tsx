import { act, fireEvent, render, screen } from '@testing-library/react'
import { motionValue } from 'framer-motion'
import { expect, it, vi } from 'vitest'
import LandingDemo from '../LandingDemo'
import { MINUTES_LEFT, WORKOUT_SETS, timeAt } from '../landing/story'

it('takes minutes off with every logged set, by scroll and by hand, and never undoes a set on the way down', () => {
  const scroll = motionValue(0)
  const onMinutes = vi.fn()
  render(<LandingDemo scroll={scroll} onMinutes={onMinutes} />)

  fireEvent.click(screen.getByRole('button', { name: 'Log set 1 for Bench Press' }))
  fireEvent.click(screen.getByRole('button', { name: 'Log set 2 for Bench Press' }))
  expect(onMinutes).toHaveBeenLastCalledWith(MINUTES_LEFT[2])

  act(() => scroll.set(0.19))
  expect(onMinutes).toHaveBeenLastCalledWith(MINUTES_LEFT[2])
  act(() => scroll.set(1))
  expect(onMinutes).toHaveBeenLastCalledWith(0)
  expect(screen.getByRole('button', { name: 'Finish workout' })).toBeTruthy()
  act(() => scroll.set(0))
  expect(onMinutes).toHaveBeenLastCalledWith(MINUTES_LEFT[0])
})

it('leaves less time after every set and none after the last', () => {
  expect(MINUTES_LEFT).toHaveLength(WORKOUT_SETS + 1)
  expect(MINUTES_LEFT.every((min, index) => index === 0 || min < MINUTES_LEFT[index - 1]!)).toBe(true)
  expect(MINUTES_LEFT.at(-1)).toBe(0)
})

it('holds on every time of the scale while the page scrolls', () => {
  const times = [70, 30, 20, 15]
  expect([0, 0.1, 0.35, 0.65, 0.9, 1].map((progress) => timeAt(progress, times))).toEqual([70, 70, 30, 20, 15, 15])
  expect(timeAt(1.4 / 6.8, times)).toBeCloseTo(50)
})
