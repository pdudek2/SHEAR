import { describe, expect, it } from 'vitest'

import { newPlanDayId, planDayId, planDayName, PLAN_DAY_ID_PATTERN } from '../planDay'
import { activePlanDay, newerActivePlan, startedActivePlan } from '../activePlan'
import { nextPlanWorkout } from '../week'

const day = (id?: string, exercises = 1) => ({ ...(id ? { id } : {}), exercises: Array.from({ length: exercises }, () => ({})) })
const plan = { id: 'ul', days: [day('upper-a'), day('lower-a'), day('rest', 0), day('upper-b')] }
const done = (planDayId: string | null, finishedAt: number, templateId: string | null = 'ul') => ({ templateId, planDayId, finishedAt })

describe('planDayId', () => {
  it('reads a stored id and gives a legacy day its index', () => {
    expect(planDayId({ id: 'upper-a' }, 0)).toBe('upper-a')
    expect(planDayId({}, 2)).toBe('d2')
    expect(planDayId({ id: 'bad id!' }, 1)).toBe('d1')
    expect(newPlanDayId()).toMatch(PLAN_DAY_ID_PATTERN)
    expect(newPlanDayId()).not.toMatch(/^d\d+$/)
  })
})

describe('nextPlanWorkout', () => {
  it('proposes the day after the last finished one, skips empty days and wraps', () => {
    expect(nextPlanWorkout([plan], [done('upper-a', 1)])).toEqual({ templateId: 'ul', dayIndex: 1 })
    expect(nextPlanWorkout([plan], [done('lower-a', 1)])).toEqual({ templateId: 'ul', dayIndex: 3 })
    expect(nextPlanWorkout([plan], [done('upper-b', 1)])).toEqual({ templateId: 'ul', dayIndex: 0 })
  })

  it('follows the most recently finished plan workout, out of order or in another plan', () => {
    const other = { id: 'ppl', days: [day('push'), day('pull')] }
    expect(nextPlanWorkout([plan, other], [done('lower-a', 5), done('upper-b', 9)])).toEqual({ templateId: 'ul', dayIndex: 0 })
    expect(nextPlanWorkout([plan, other], [done('upper-a', 5), done('push', 9, 'ppl'), done(null, 12, null)])).toEqual({ templateId: 'ppl', dayIndex: 1 })
  })

  it('starts the plan from its first day when the day is unknown or deleted', () => {
    expect(nextPlanWorkout([plan], [done(null, 1)])).toEqual({ templateId: 'ul', dayIndex: 0 })
    expect(nextPlanWorkout([plan], [done('deleted', 1)])).toEqual({ templateId: 'ul', dayIndex: 0 })
    expect(nextPlanWorkout([{ id: 'legacy', days: [day(), day()] }], [done('d0', 1, 'legacy')])).toEqual({ templateId: 'legacy', dayIndex: 1 })
  })

  it('falls back to the first launchable day without plan workouts or with a deleted plan', () => {
    expect(nextPlanWorkout([plan], [])).toEqual({ templateId: 'ul', dayIndex: 0 })
    expect(nextPlanWorkout([plan], [done('upper-a', 1, 'gone')])).toEqual({ templateId: 'ul', dayIndex: 0 })
    expect(nextPlanWorkout([], [done('upper-a', 1)])).toBeNull()
  })
})

describe('activePlanDay', () => {
  const other = { id: 'ppl', days: [day('push'), day('pull')] }
  const active = (templateId: string, dayId: string | null, setAt = 5) => ({ templateId, dayId, setAt })

  it('keeps the chosen day, else runs the queue only inside the active plan', () => {
    const workouts = [done('upper-a', 5), done('push', 9, 'ppl')]
    expect(activePlanDay([other, plan], workouts, active('ul', 'upper-b'), 100)).toEqual({ target: { templateId: 'ul', dayIndex: 3 }, store: null })
    expect(activePlanDay([other, plan], workouts, active('ul', null), 100)).toEqual({ target: { templateId: 'ul', dayIndex: 1 }, store: null })
  })

  it('drops a deleted or emptied day with its old time, and settles once on the queue without a usable plan', () => {
    expect(activePlanDay([plan], [], active('ul', 'gone'), 100)).toEqual({ target: { templateId: 'ul', dayIndex: 0 }, store: active('ul', null) })
    expect(activePlanDay([plan], [], active('ul', 'rest'), 100).store).toEqual(active('ul', null))
    expect(activePlanDay([plan, other], [done('push', 9, 'ppl')], null, 100)).toEqual({ target: { templateId: 'ppl', dayIndex: 1 }, store: active('ppl', null, 100) })
    expect(activePlanDay([plan], [], active('deleted', 'x'), 100)).toEqual({ target: { templateId: 'ul', dayIndex: 0 }, store: active('ul', null, 100) })
    expect(activePlanDay([], [], active('deleted', 'x'), 100)).toEqual({ target: null, store: null })
  })

  it('never lets an older choice replace a newer one, and a start keeps a later choice in front', () => {
    expect(newerActivePlan(active('ul', 'upper-b', 9), active('ppl', null, 8))).toEqual(active('ul', 'upper-b', 9))
    expect(newerActivePlan(active('ul', 'upper-b', 9), active('ppl', null, 9))).toEqual(active('ppl', null, 9))
    expect(startedActivePlan({ templateId: 'ul', startedAt: 7 })).toEqual(active('ul', null, 7))
    expect(startedActivePlan({ templateId: null, startedAt: 7 })).toBeNull()
  })
})

describe('planDayName', () => {
  it('gives a one-day plan the plan name and a longer plan its day names', () => {
    expect(planDayName({ name: 'Full body', days: [{ name: 'Day 1' }] }, 0)).toBe('Full body')
    expect(planDayName({ name: 'Upper / Lower', days: [{ name: 'Upper' }, { name: ' ' }] }, 0)).toBe('Upper')
    expect(planDayName({ name: 'Upper / Lower', days: [{ name: 'Upper' }, { name: ' ' }] }, 1)).toBe('Upper / Lower')
  })
})
