import { describe, expect, it } from 'vitest'
import { flingSpeed, omegaOf, returnSpeed, rowsStart, settleSpeed, springAt, SPRING, TODAY_MOTION } from '../motion'

const { rows, shift, settle } = TODAY_MOTION

describe('springAt', () => {
  it('keeps position and speed when the target turns back halfway', () => {
    const t = 0.05
    const step = 1e-5
    const there = springAt(-100, 0, rows, t)
    expect(there.v).toBeCloseTo((springAt(-100, 0, rows, t + step).x - there.x) / step, 0)

    // The old target now lies 100 away: same place, same speed, no jump in the next frame.
    const back = springAt(there.x + 100, there.v, rows, 0)
    expect(back.x - 100).toBeCloseTo(there.x)
    expect(back.v).toBeCloseTo(there.v)
    expect(springAt(there.x + 100, there.v, rows, 0.004).x).toBeGreaterThan(there.x + 100)
    expect(Math.abs(springAt(there.x + 100, there.v, rows, settle / 1000).x)).toBeLessThan(0.5)
  })

  it('never passes its target from rest', () => {
    for (let t = 0; t < 1; t += 0.01) expect(springAt(80, 0, rows, t).x).toBeGreaterThanOrEqual(0)
  })
})

describe('settleSpeed', () => {
  it('lets a mark go straight to its place, at the finger\'s speed but never past the place or away from it', () => {
    const omega = TODAY_MOTION.mark
    for (const at of [-250, -40, -0.5, 0, 0.5, 40, 250]) for (const speed of [-7000, -300, 0, 300, 7000]) {
      const v0 = settleSpeed(at, speed, omega)
      for (let t = 0; t < 1; t += 0.005) {
        const { x } = springAt(at, v0, omega, t)
        expect(Math.abs(x)).toBeLessThanOrEqual(Math.abs(at) + 1e-9)
        expect(x * at).toBeGreaterThanOrEqual(0)
      }
    }
    expect(settleSpeed(40, -300, omega)).toBe(-300)
    expect(settleSpeed(-40, 300, omega)).toBe(300)
  })
})

describe('rowsStart', () => {
  it('waits for a name to fade only from rest, and never starts that wait again', () => {
    expect(rowsStart(5000, 0, false)).toBe(5000)
    const first = rowsStart(5000, 0, true)
    expect(first).toBe(5000 + shift)
    expect(rowsStart(5050, first, true)).toBe(first)
    // Already moving: on from where the rows are, however many changes follow.
    let start = first
    for (let now = first + 60; now < first + 2 * settle; now += 60) {
      start = rowsStart(now, start, true)
      expect(start).toBe(now)
    }
    expect(rowsStart(start + settle, start, true)).toBe(start + settle + shift)
  })
})

describe('a sheet let go', () => {
  const moves = (...points: [number, number][]) => points.map(([t, y]) => ({ t, y }))

  it('takes the speed of the last moves in px per second, and none from a finger that stopped', () => {
    expect(flingSpeed(moves([0, 0], [16, 4], [100, 40], [116, 56], [132, 72]))).toBeCloseTo(1000)
    expect(flingSpeed(moves([0, 0], [16, 60], [32, 120], [400, 120]))).toBe(0)
    expect(flingSpeed(moves([0, 0], [40, 80], [80, 40]))).toBeLessThan(0)
    expect(flingSpeed(moves([5, 0], [5, 60]))).toBe(0)
  })

  it('comes back up as fast as it was thrown but never above its place', () => {
    const omega = omegaOf(SPRING.sheet)
    expect(returnSpeed(60, 300, omega)).toBe(300)
    expect(returnSpeed(60, -200, omega)).toBe(-200)
    const thrown = returnSpeed(60, -4000, omega)
    for (let t = 0; t < 1; t += 0.01) expect(springAt(60, thrown, omega, t).x).toBeGreaterThanOrEqual(0)
    expect(returnSpeed(0, -4000, omega)).toBeCloseTo(0)
  })
})
