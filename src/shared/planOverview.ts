import { choiceStamp, type ActivePlan } from './activePlan'
import { planDayId } from './planDay'
import { kgToDisplayWeight, type WeightUnits } from './weightUnits'

type Day = { id?: string; exercises: { sets: number }[] }
type Plan = { id: string; days: Day[] }

export function selectDay(plan: Plan, index: number, active?: ActivePlan | null) {
  return { templateId: plan.id, dayId: planDayId(plan.days[index]!, index), setAt: choiceStamp(Date.now(), active) }
}

export function dayCounts(length: number, sets: number) {
  return length ? length + (length === 1 ? ' exercise' : ' exercises') + ' · ' + sets + (sets === 1 ? ' set' : ' sets') : 'No exercises'
}
export function planCounts({ days }: Plan) {
  const count = days.reduce((sum, d) => sum + d.exercises.length, 0)
  return (days.length > 1 ? days.length + ' days · ' : '') + (count ? count + (count === 1 ? ' exercise' : ' exercises') : 'No exercises')
}
export function planWeight(kg: number, units: WeightUnits) {
  return kg ? kgToDisplayWeight(kg, units) + ' ' + units : 'Auto'
}
