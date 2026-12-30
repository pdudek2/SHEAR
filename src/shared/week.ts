import { planDayIndex } from './planDay'
import { getCappedWorkoutFinishedAt, hasRecordedDuration } from './sessionDuration'

// Calendar and launch helpers that Home shows the same way on web and native.
export const WEEK_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

export const weekdayLabel = (timestamp: number) => WEEK_LABELS[(new Date(timestamp).getDay() + 6) % 7]!

export function addLocalDays(date: Date, days: number): Date {
  const next = new Date(date.getTime())
  next.setDate(next.getDate() + days)
  return next
}

// A session crossing midnight still has its receipt on Today. Week and history stay on its start date.
export function workoutToday<T extends { startedAt: number; finishedAt?: number }>(workouts: T[], now: Date): T | null {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const end = addLocalDays(new Date(start), 1).getTime()
  return workouts.find(workout => {
    const date = Math.max(workout.startedAt, workout.finishedAt ?? 0)
    return date >= start && date < end
  }) ?? null
}

export function startOfWeek(date: Date): Date {
  const monday = new Date(date)
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  // Midnight comes last: where DST skips midnight, setting it first leaves Monday at 01:00.
  monday.setHours(0, 0, 0, 0)
  return monday
}

export function getWeekDates(now: Date): Date[] {
  const monday = startOfWeek(now)
  return Array.from({ length: 7 }, (_, index) => addLocalDays(monday, index))
}

interface WeekWorkout { startedAt: number; finishedAt: number; exercises: readonly { sets: readonly unknown[] }[] }

// The week as Train and Progress count it: workouts by the local day they started, Monday to Sunday around `now`.
// The caller passes the volume because ./progress imports this file.
export function weekMeasure<W extends WeekWorkout>(workouts: readonly W[], now: Date, volumeOf: (workout: W) => number) {
  const dates = getWeekDates(now)
  const start = dates[0]!.getTime()
  const end = addLocalDays(dates[6]!, 1).getTime()
  const previousStart = addLocalDays(dates[0]!, -7).getTime()
  const week = workouts.filter((workout) => workout.startedAt >= start && workout.startedAt < end)
  const days = dates.map((date, index) => {
    const dayEnd = addLocalDays(date, 1).getTime()
    const daily = week.filter((workout) => workout.startedAt >= date.getTime() && workout.startedAt < dayEnd)
    return {
      label: WEEK_LABELS[index]!,
      workouts: daily.length,
      volume: daily.reduce((sum, workout) => sum + volumeOf(workout), 0),
      sets: daily.reduce((sum, workout) => sum + workout.exercises.reduce((inner, exercise) => inner + exercise.sets.length, 0), 0),
      isToday: date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate(),
    }
  })
  // Imported workouts carry no time, so they are left out of the average.
  const timed = week.filter((workout) => hasRecordedDuration(workout.startedAt, workout.finishedAt))
  return {
    workouts: week,
    done: week.length,
    previousDone: workouts.filter((workout) => workout.startedAt >= previousStart && workout.startedAt < start).length,
    days,
    volume: days.reduce((sum, day) => sum + day.volume, 0),
    // The day with the most volume; null when nothing was lifted.
    peakDay: days.reduce<(typeof days)[number] | null>((peak, day) => (day.volume > (peak?.volume ?? 0) ? day : peak), null),
    averageMinutes: timed.length
      ? Math.round(timed.reduce((sum, workout) => sum + getCappedWorkoutFinishedAt(workout.startedAt, workout.finishedAt) - workout.startedAt, 0) / timed.length / 60_000)
      : 0,
  }
}

export function formatWeekRange(dates: Date[]): string {
  const start = dates[0]
  const end = dates.at(-1)
  if (!start || !end) return ''
  const startMonth = start.toLocaleDateString('en-US', { month: 'short' })
  const endMonth = end.toLocaleDateString('en-US', { month: 'short' })
  return start.getMonth() === end.getMonth()
    ? `${startMonth} ${start.getDate()}–${end.getDate()}`
    : `${startMonth} ${start.getDate()} – ${endMonth} ${end.getDate()}`
}

export function getGreeting(now: Date): string {
  const hour = now.getHours()
  if (hour < 6) return 'Good night'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Hello'
  return 'Good evening'
}

// The first plan day that has exercises, used when Home has no saved choice.
export function firstLaunchableWorkout(
  templates: Array<{ id: string; days: Array<{ exercises: unknown[] }> }>,
): { templateId: string; dayIndex: number } | null {
  for (const template of templates) {
    const dayIndex = template.days.findIndex((day) => day.exercises.length > 0)
    if (dayIndex >= 0) return { templateId: template.id, dayIndex }
  }
  return null
}

// The day after the last finished plan workout; one queue that follows that workout's plan.
export function nextPlanWorkout(
  plans: Array<{ id: string; days: Array<{ id?: unknown; exercises: unknown[] }> }>,
  workouts: Array<{ templateId?: string | null; planDayId?: string | null; finishedAt: number }>,
): { templateId: string; dayIndex: number } | null {
  const last = workouts
    .filter((workout) => plans.some((plan) => plan.id === workout.templateId && plan.days.some((day) => day.exercises.length > 0)))
    .reduce<(typeof workouts)[number] | null>((latest, workout) => (!latest || workout.finishedAt > latest.finishedAt ? workout : latest), null)
  if (!last) return firstLaunchableWorkout(plans)
  const plan = plans.find((candidate) => candidate.id === last.templateId)!
  const done = planDayIndex(plan, last.planDayId)
  const count = plan.days.length
  for (let step = 1; step <= count; step += 1) {
    const dayIndex = done < 0 ? step - 1 : (done + step) % count
    if (plan.days[dayIndex]!.exercises.length > 0) return { templateId: plan.id, dayIndex }
  }
  return null
}
