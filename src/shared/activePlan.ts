import { planDayIndex } from './planDay'
import { nextPlanWorkout } from './week'

// users/{uid}.activePlan: the plan Train follows and the day chosen in Change workout, until a workout from it is finished.
export interface ActivePlan { templateId: string; dayId: string | null; setAt: number }

type Plan = { id: string; days: Array<{ id?: unknown; exercises: unknown[] }> }
type Done = { templateId?: string | null; planDayId?: string | null; startedAt: number; finishedAt: number }

export function parseActivePlan(value: unknown): ActivePlan | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { templateId, dayId, setAt } = value as Record<string, unknown>
  return typeof templateId === 'string' && templateId && (dayId === null || typeof dayId === 'string') && Number.isSafeInteger(setAt)
    ? { templateId, dayId, setAt: setAt as number }
    : null
}

export const newerActivePlan = (a: ActivePlan | null | undefined, b: ActivePlan | null | undefined): ActivePlan | null => (
  !a ? b ?? null : !b ? a : b.setAt >= a.setAt ? b : a
)

export const sameActivePlan = (a: ActivePlan | null, b: ActivePlan | null) => (
  a === b || (!!a && !!b && a.templateId === b.templateId && a.dayId === b.dayId && a.setAt === b.setAt)
)

const usablePlan = (plans: Plan[], id: string) => plans.find((plan) => plan.id === id && plan.days.some((day) => day.exercises.length > 0))

// A deliberate choice outranks what this device has seen, even when another device's clock runs ahead.
export const choiceStamp = (now: number, seen: ActivePlan | null | undefined) => Math.max(now, (seen?.setAt ?? 0) + 1)

// Every confirmed new plan becomes the one Train follows; editing a plan never switches it.
export const createdActivePlan = (templateId: string, now: number, seen?: ActivePlan | null): ActivePlan => ({ templateId, dayId: null, setAt: choiceStamp(now, seen) })

// The newest finished workout started after the stored choice makes its plan active and ends the chosen day. Workouts
// of deleted or empty plans are skipped. Only server-produced workouts may be passed here.
export function repairedActivePlan(plans: Plan[], starts: Array<{ templateId?: string | null; startedAt: number }>, active: ActivePlan | null): ActivePlan | null {
  let latest: { templateId: string; startedAt: number } | null = null
  for (const { templateId, startedAt } of starts) {
    if (templateId && startedAt > (active?.setAt ?? -Infinity) && startedAt > (latest?.startedAt ?? -Infinity) && usablePlan(plans, templateId)) {
      latest = { templateId, startedAt }
    }
  }
  return latest ? { templateId: latest.templateId, dayId: null, setAt: latest.startedAt } : active
}

// Train's day: the chosen day of the active plan, else the next day inside it. Without a usable active plan the queue
// over all plans picks one. `next` is what the profile should hold; a fallback never carries a newer stamp than what it
// replaces (the old setAt, or the profile's creation time), so a deliberate choice elsewhere still wins.
export function activePlanDay(plans: Plan[], workouts: Done[], stored: ActivePlan | null, fallbackSetAt: number): {
  target: { templateId: string; dayIndex: number } | null
  next: ActivePlan | null
  changed: boolean
} {
  const active = repairedActivePlan(plans, workouts, stored)
  const plan = active && usablePlan(plans, active.templateId)
  let target: { templateId: string; dayIndex: number } | null
  let next: ActivePlan | null
  if (active && plan) {
    const chosen = planDayIndex(plan, active.dayId)
    if (chosen >= 0 && plan.days[chosen]!.exercises.length > 0) {
      target = { templateId: plan.id, dayIndex: chosen }
      next = active
    } else {
      target = nextPlanWorkout([plan], workouts)
      next = active.dayId === null ? active : { ...active, dayId: null }
    }
  } else {
    target = nextPlanWorkout(plans, workouts)
    // A profile without a numeric creation time still gets a stamp the rules accept, older than any choice.
    next = target ? { templateId: target.templateId, dayId: null, setAt: active?.setAt ?? (Number.isSafeInteger(fallbackSetAt) && fallbackSetAt >= 0 ? fallbackSetAt : 0) } : null
  }
  return { target, next, changed: !sameActivePlan(next, stored) }
}

// A save the rules refused means the profile holds a newer choice; anything else (offline, lost answer) keeps ours.
export const rejectedByRules = (error: unknown) => (
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' && error.code.endsWith('permission-denied')
)

export function planListTarget(plans: Plan[], history: Done[] | undefined | null, active: ActivePlan | null) {
  if (history) return activePlanDay(plans, history, active, 0).target
  const plan = active && usablePlan(plans, active.templateId)
  if (!plan) return null
  const index = planDayIndex(plan, active.dayId)
  return { templateId: plan.id, dayIndex: plan.days[index]?.exercises.length ? index : -1 }
}
