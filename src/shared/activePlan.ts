import { planDayIndex } from './planDay'
import { nextPlanWorkout } from './week'

// users/{uid}.activePlan: the plan Train follows and, until it is started, the day chosen in Change workout.
export interface ActivePlan { templateId: string; dayId: string | null; setAt: number }

type Plan = { id: string; days: Array<{ id?: unknown; exercises: unknown[] }> }
type Done = { templateId?: string | null; planDayId?: string | null; finishedAt: number }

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

// Train's day: the chosen day of the active plan, else the next day inside it. Without a usable active plan the queue
// over all plans picks one once; `store` is what the caller should save. A deleted or emptied chosen day is dropped
// with its old setAt, so a newer choice from another device still wins.
export function activePlanDay(plans: Plan[], workouts: Done[], active: ActivePlan | null, now: number): {
  target: { templateId: string; dayIndex: number } | null
  store: ActivePlan | null
} {
  const plan = active && plans.find((candidate) => candidate.id === active.templateId && candidate.days.some((day) => day.exercises.length > 0))
  if (active && plan) {
    const chosen = planDayIndex(plan, active.dayId)
    if (chosen >= 0 && plan.days[chosen]!.exercises.length > 0) return { target: { templateId: plan.id, dayIndex: chosen }, store: null }
    return { target: nextPlanWorkout([plan], workouts), store: active.dayId === null ? null : { ...active, dayId: null } }
  }
  const target = nextPlanWorkout(plans, workouts)
  return { target, store: target ? { templateId: target.templateId, dayId: null, setAt: now } : null }
}

// A confirmed plan start makes its plan active and ends the chosen day; the start time keeps a later choice in front.
export const startedActivePlan = (session: { templateId?: string | null; startedAt: number }): ActivePlan | null => (
  session.templateId ? { templateId: session.templateId, dayId: null, setAt: session.startedAt } : null
)
