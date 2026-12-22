import { describe, expect, it } from 'vitest'

import { newPlanDayId, planDayId, planDayName, PLAN_DAY_ID_PATTERN } from '../planDay'
import { planListTarget, activePlanDay, choiceStamp, createdActivePlan, newerActivePlan, repairedActivePlan } from '../activePlan'
import { nextPlanWorkout } from '../week'

const day = (id?: string, exercises = 1) => ({ ...(id ? { id } : {}), exercises: Array.from({ length: exercises }, () => ({})) })
const plan = { id: 'ul', days: [day('upper-a'), day('lower-a'), day('rest', 0), day('upper-b')] }
const done = (planDayId: string | null, finishedAt: number, templateId: string | null = 'ul') => ({ templateId, planDayId, startedAt: finishedAt - 1, finishedAt })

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
  const active = (templateId: string, dayId: string | null, setAt = 50) => ({ templateId, dayId, setAt })
  const settled = (plans: Parameters<typeof activePlanDay>[0], workouts: Parameters<typeof activePlanDay>[1], stored: Parameters<typeof activePlanDay>[2]) => {
    const first = activePlanDay(plans, workouts, stored, 1)
    expect(activePlanDay(plans, workouts, first.next, 1)).toEqual({ ...first, changed: false })
    return first
  }

  it('keeps the chosen day, else runs the queue only inside the active plan', () => {
    const workouts = [done('upper-a', 5), done('push', 9, 'ppl')]
    expect(activePlanDay([other, plan], workouts, active('ul', 'upper-b'), 1)).toEqual({ target: { templateId: 'ul', dayIndex: 3 }, next: active('ul', 'upper-b'), changed: false })
    expect(activePlanDay([other, plan], workouts, active('ul', null), 1)).toEqual({ target: { templateId: 'ul', dayIndex: 1 }, next: active('ul', null), changed: false })
  })

  it('drops a deleted or emptied day or plan with its old stamp, and clears the plan when none is left', () => {
    expect(settled([plan], [], active('ul', 'gone'))).toEqual({ target: { templateId: 'ul', dayIndex: 0 }, next: active('ul', null), changed: true })
    expect(settled([plan], [], active('ul', 'rest')).next).toEqual(active('ul', null))
    expect(settled([plan], [], active('deleted', 'x'))).toEqual({ target: { templateId: 'ul', dayIndex: 0 }, next: active('ul', null), changed: true })
    expect(settled([], [], active('deleted', 'x'))).toEqual({ target: null, next: null, changed: true })
    expect(settled([], [], null)).toEqual({ target: null, next: null, changed: false })
  })

  it('stamps a first fallback with the profile creation time, older than any deliberate choice', () => {
    expect(activePlanDay([plan, other], [done('push', 9, 'ppl')], null, 3)).toEqual({ target: { templateId: 'ppl', dayIndex: 1 }, next: active('ppl', null, 8), changed: true })
    expect(activePlanDay([plan, other], [], null, 3)).toEqual({ target: { templateId: 'ul', dayIndex: 0 }, next: active('ul', null, 3), changed: true })
    // Profiles written by other tools may lack a numeric creation time; the stamp stays one the rules accept.
    for (const createdAt of [undefined, Number.NaN, 1.5, -4, '2026-01-01']) {
      expect(activePlanDay([plan], [], null, createdAt as unknown as number).next).toEqual(active('ul', null, 0))
    }
  })

  it('stamps a deliberate choice or a new plan past what this device has seen, even a stamp from a clock running ahead', () => {
    expect(choiceStamp(100, null)).toBe(100)
    expect(choiceStamp(100, active('ul', null, 40))).toBe(100)
    expect(choiceStamp(100, active('ul', null, 500))).toBe(501)
    expect(createdActivePlan('new', 100, active('ul', 'upper-b', 500))).toEqual(active('new', null, 501))
    expect(newerActivePlan(active('ul', 'upper-b', 500), createdActivePlan('new', 100, active('ul', 'upper-b', 500)))).toEqual(active('new', null, 501))
  })

  it('repairs the plan from a confirmed start newer than the stored choice and then holds still', () => {
    // A finished workout of another plan makes that plan active and ends the chosen day.
    expect(settled([plan, other], [done('push', 60, 'ppl')], active('ul', 'upper-b'))).toEqual({ target: { templateId: 'ppl', dayIndex: 1 }, next: active('ppl', null, 59), changed: true })
    // A choice made after the start stays.
    expect(settled([plan, other], [done('push', 40, 'ppl')], active('ul', 'upper-b')).next).toEqual(active('ul', 'upper-b'))
    // The latest start's plan was deleted: the newest start of a plan that still exists counts.
    expect(settled([plan, other], [done('x', 90, 'gone'), done('push', 70, 'ppl')], active('ul', 'upper-b')).next).toEqual(active('ppl', null, 69))
    expect(settled([plan], [done('x', 90, 'gone')], active('ul', 'upper-b')).next).toEqual(active('ul', 'upper-b'))
    expect(repairedActivePlan([plan], [{ templateId: 'ul', startedAt: 50 }], active('ppl', null))).toEqual(active('ppl', null))
  })

  it('keeps the chosen day through a start that was discarded and ends it once a workout from the plan is finished', () => {
    // A discarded session leaves no workout behind, so the choice is still offered.
    expect(settled([plan, other], [], active('ul', 'upper-b')).target).toEqual({ templateId: 'ul', dayIndex: 3 })
    expect(settled([plan, other], [done('upper-b', 60)], active('ul', 'upper-b'))).toEqual({ target: { templateId: 'ul', dayIndex: 0 }, next: active('ul', null, 59), changed: true })
    // Finishing a different day of the same plan also ends the choice; the queue moves on from the finished day.
    expect(settled([plan, other], [done('upper-a', 60)], active('ul', 'upper-b'))).toEqual({ target: { templateId: 'ul', dayIndex: 1 }, next: active('ul', null, 59), changed: true })
  })

  it('never lets an older choice replace a newer one', () => {
    expect(newerActivePlan(active('ul', 'upper-b', 9), active('ppl', null, 8))).toEqual(active('ul', 'upper-b', 9))
    expect(newerActivePlan(active('ul', 'upper-b', 9), active('ppl', null, 9))).toEqual(active('ppl', null, 9))
  })
})

describe('planDayName', () => {
  it('gives a one-day plan the plan name and a longer plan its day names', () => {
    expect(planDayName({ name: 'Full body', days: [{ name: 'Day 1' }] }, 0)).toBe('Full body')
    expect(planDayName({ name: 'Upper / Lower', days: [{ name: 'Upper' }, { name: ' ' }] }, 0)).toBe('Upper')
    expect(planDayName({ name: 'Upper / Lower', days: [{ name: 'Upper' }, { name: ' ' }] }, 1)).toBe('Upper / Lower')
  })
})

it('labels Today only with a manual choice or confirmed history', () => {
  const active = { templateId: plan.id, dayId: null, setAt: 1 }
  for (const history of [undefined, null]) {
    expect(planListTarget([plan], history, null)).toBeNull()
    expect(planListTarget([plan], history, active)).toEqual({ templateId: plan.id, dayIndex: -1 })
    expect(planListTarget([plan], history, { ...active, dayId: 'upper-b' })?.dayIndex).toBe(3)
  }
  expect(planListTarget([plan], [], active)?.dayIndex).toBe(0)
  expect(planListTarget([plan], [done('upper-a', 10)], active)?.dayIndex).toBe(1)
})
