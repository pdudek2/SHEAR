import { afterEach, describe, expect, it, vi } from 'vitest'
import { weekMeasure, workoutToday } from '../week'

describe('workoutToday', () => {
  it('keeps the most recent result on the day it was finished, including a workout across midnight', () => {
    const now = new Date(2026, 10, 27, 20, 0)
    const morning = { id: 'today', startedAt: new Date(2026, 10, 27, 7, 30).getTime() }
    const lastNight = { id: 'yesterday', startedAt: new Date(2026, 10, 26, 23, 50).getTime() }
    expect(workoutToday([morning, lastNight], now)?.id).toBe('today')
    expect(workoutToday([lastNight], now)).toBeNull()
    const overnight = { ...lastNight, finishedAt: new Date(2026, 10, 27, 0, 15).getTime() }
    expect(workoutToday([overnight], now)).toBe(overnight)
    expect(workoutToday([morning, overnight], now)).toBe(morning)
  })
})

describe('weekMeasure', () => {
  // [start, minutes it took (0 = imported, no time), kg per set, sets]
  const workout = (startedAt: Date, minutes = 60, kg = 100, sets = 3) => ({
    startedAt: startedAt.getTime(),
    finishedAt: startedAt.getTime() + minutes * 60_000,
    kg,
    exercises: [{ sets: Array.from({ length: sets }, () => ({})) }],
  })
  const volume = (item: ReturnType<typeof workout>) => item.kg * item.exercises[0]!.sets.length
  const measure = (items: ReturnType<typeof workout>[], now: Date) => weekMeasure(items, now, volume)

  it('counts a workout in the week and day it started, also when it ends after Sunday midnight', () => {
    // Thursday 26 November 2026; the week is Monday 23 to Sunday 29.
    const now = new Date(2026, 10, 26, 12, 0)
    const week = measure([
      workout(new Date(2026, 10, 29, 23, 50), 50),
      workout(new Date(2026, 10, 23, 0, 0)),
      workout(new Date(2026, 10, 30, 0, 0)),
      workout(new Date(2026, 10, 22, 23, 59)),
      workout(new Date(2026, 10, 16, 0, 0)),
      workout(new Date(2026, 10, 15, 23, 59)),
    ], now)
    expect(week.done).toBe(2)
    expect(week.previousDone).toBe(2)
    expect(week.days.map((day) => day.workouts)).toEqual([1, 0, 0, 0, 0, 0, 1])
    expect(week.days.map((day) => day.isToday)).toEqual([false, false, false, true, false, false, false])
    expect(week.workouts.map((item) => new Date(item.startedAt).getDate())).toEqual([29, 23])
  })

  it('keeps the week whole across both Warsaw clock changes', () => {
    // Sunday 25 October 2026 has 25 hours, Sunday 29 March has 23.
    const autumn = measure([workout(new Date(2026, 9, 25, 23, 30)), workout(new Date(2026, 9, 26, 0, 10)), workout(new Date(2026, 9, 19, 0, 0))], new Date(2026, 9, 25, 12, 0))
    expect(autumn.days.map((day) => day.workouts)).toEqual([1, 0, 0, 0, 0, 0, 1])
    const spring = measure([workout(new Date(2026, 2, 29, 23, 30)), workout(new Date(2026, 2, 30, 0, 10)), workout(new Date(2026, 2, 23, 0, 0)), workout(new Date(2026, 2, 22, 23, 30))], new Date(2026, 2, 30, 9, 0))
    expect(spring.done).toBe(1)
    expect(spring.previousDone).toBe(2)
    expect(spring.days[0]).toMatchObject({ label: 'Mon', workouts: 1, isToday: true })
  })

  it('averages only workouts with a recorded time and names the day with the most volume', () => {
    const now = new Date(2026, 10, 26, 12, 0)
    const week = measure([
      workout(new Date(2026, 10, 23, 18, 0), 40, 50, 4),
      workout(new Date(2026, 10, 25, 7, 0), 30, 100, 2),
      workout(new Date(2026, 10, 25, 18, 0), 50, 100, 3),
      workout(new Date(2026, 10, 24, 18, 0), 0, 10, 5),
    ], now)
    expect(week.averageMinutes).toBe(40)
    expect(week.volume).toBe(750)
    expect(week.peakDay).toMatchObject({ label: 'Wed', volume: 500, sets: 5 })
  })

  afterEach(() => vi.unstubAllEnvs())

  it('starts the week at Monday 00:00 when today has no midnight', () => {
    vi.stubEnv('TZ', 'America/Santiago')
    // Guards the test itself: in a worker thread Node ignores a TZ change.
    expect(new Date('2026-09-06T00:00:00').getHours()).toBe(1)
    expect(measure([workout(new Date('2026-08-31T00:30:00'))], new Date('2026-09-06T12:00:00')).done).toBe(1)
  })

  it('has no strong day without volume and no average without a timed workout', () => {
    const week = measure([workout(new Date(2026, 10, 24, 18, 0), 0, 0, 3)], new Date(2026, 10, 26, 12, 0))
    expect(week.done).toBe(1)
    expect(week.peakDay).toBeNull()
    expect(week.averageMinutes).toBe(0)
  })
})
