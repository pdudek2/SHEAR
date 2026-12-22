import { exercises, rankByQuery } from '../../data/exercises'
import { compressDay, exerciseKey } from './compression'
import { picksForDay, togglePick, type ExercisePick } from './exercisePicks'
import { displayWeightStringToKg, kgToDisplayWeight, type WeightUnits, weightStep } from './weightUnits'
import { MAX_SESSION_EXERCISES, MAX_SET_WEIGHT_KG } from './workoutLimits'

export const prompts = ['What changed last week?', 'What should I focus on next?', 'How ready am I today?']
export const equipmentOptions = [
  ['barbell', 'Barbell'], ['dumbbell', 'Dumbbells'], ['cable', 'Cable'],
  ['machine', 'Machines'], ['bodyweight', 'Bodyweight'], ['kettlebell', 'Kettlebell'],
] as const
export const levels = [['beginner', 'Beginner'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']] as const
export const privacyCopy = 'Coach sends your question, profile, check-ins, workouts and records to OpenRouter and the AI model provider. SHEAR does not save the conversation.'
export const planPrivacy = 'Coach sends your brief, profile, workout history and exercise library to OpenRouter and the AI model provider.'

type Lift = { exerciseId: string; exerciseSource: 'global' | 'user'; name: string; sets: number; targetReps: number; targetWeight: number }
export type CoachPlan = { name: string; summary: string; days: { name: string; exercises: Lift[] }[] }
export const fields = ['sets', 'targetReps', 'targetWeight'] as const
export type Field = typeof fields[number]
export const fieldLabel = (key: Field, units: WeightUnits) => key === 'targetWeight' ? 'Weight (' + units + ')' : key === 'sets' ? 'Sets' : 'Reps'
export const fieldValue = (lift: Lift, key: Field, units: WeightUnits) => key === 'targetWeight'
  ? lift.targetWeight ? String(kgToDisplayWeight(lift.targetWeight, units)) : ''
  : String(lift[key])

export function adjustLift(lift: Lift, key: Field, text: string, units: WeightUnits, step = 0): Lift | null {
  const weight = key === 'targetWeight'
  const value = Number(text.replace(',', '.')) + step * (weight ? weightStep(units) : 1)
  if (!Number.isFinite(value) || value < 0 || (!weight && (!Number.isInteger(value) || !text.trim()))) return null
  if (weight) {
    if (value === kgToDisplayWeight(lift.targetWeight, units)) return lift
    const kg = Number(displayWeightStringToKg(String(value), units))
    return kg <= MAX_SET_WEIGHT_KG ? { ...lift, targetWeight: kg } : null
  }
  if (key === 'sets' ? value < 1 || value > 20 : value > 1000) return null
  return { ...lift, [key]: value }
}

export function move<T>(rows: T[], from: number, to: number) {
  if (from === to || !rows[from] || !rows[to]) return rows
  const next = rows.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

export function addPicks(rows: Lift[], picks: ExercisePick[]): Lift[] {
  return [...rows, ...picksForDay(rows, picks, MAX_SESSION_EXERCISES).added.map(pick => ({
    exerciseId: pick.exerciseId, exerciseSource: pick.source, name: pick.name, sets: 3, targetReps: 10, targetWeight: 0,
  }))]
}

type Metadata = { id: string; name: string; category: string; equipment: string; muscles: readonly string[] }
const catalogue = exercises.map(row => ({ ...row, source: 'global' as const }))
export function shelfRows(custom: Metadata[], rows: Lift[], query: string, category: string, equipment: string) {
  const taken = new Set(rows.map(exerciseKey))
  const all = [...catalogue, ...custom.map(row => ({ ...row, source: 'user' as const }))]
  return rankByQuery(all.filter(row => !taken.has(row.source + ':' + row.id) &&
    (!category || category === row.category) && (!equipment || equipment === row.equipment)), query)
}
export function dayMinutes(rows: Lift[], custom: Metadata[]) {
  if (!rows.length) return 0
  const planned = rows.map(row => {
    const meta = (row.exerciseSource === 'user' ? custom : catalogue).find(item => item.id === row.exerciseId)
    return { ...row, muscles: meta?.muscles ?? [], category: meta?.category, equipment: meta?.equipment }
  })
  return Math.round(compressDay({ exercises: planned, budgetMin: null }).fullEstimateSec / 60)
}

export function editDay(plan: CoachPlan, index: number, exercises: Lift[]) {
  return { ...plan, days: plan.days.map((day, i) => i === index ? { ...day, exercises } : day) }
}
export function coachPlanError(plan: CoachPlan) {
  if (plan.name.trim().length < 2) return 'Enter a plan name.'
  if (plan.days.some(day => !day.name.trim())) return 'Name every day.'
  if (plan.days.every(day => !day.exercises.length)) return 'Add at least one exercise.'
  return null
}

export type Selection = ReturnType<typeof shelfRows>[number]
type Entry = { index: number; field: Field; text: string; units: WeightUnits }
export type EditState = { plan: CoachPlan; day: number; expanded: number | null; editing: boolean; issue?: string; invalidRow?: Lift; acknowledged?: boolean; entry?: Entry }
export const preview = (plan: CoachPlan): EditState => ({ plan, day: 0, expanded: null, editing: false })

function finishEntry(state: EditState, step = 0): EditState {
  if (!state.entry) return state
  const { field, index, units, text } = state.entry
  const rows = state.plan.days[state.day]!.exercises
  const row = rows[index]!
  const next = adjustLift(row, field, text, units, step)
  if (!next) return { ...state, entry: undefined, invalidRow: row, acknowledged: false, issue: 'Check ' + fieldLabel(field, units).toLowerCase() + ' for ' + row.name + '.' }
  return { ...state, entry: undefined, invalidRow: undefined, issue: undefined, plan: editDay(state.plan, state.day, rows.map((r,i) => i === index ? next : r)) }
}

type Names = { name: string; days: { name: string; origin?: number }[] }
export function planEditor(state: EditState, update: (apply: (current: EditState) => EditState) => void) {
  const { plan, day } = state
  const rows = plan.days[day]?.exercises ?? []
  const names: Names = { name: plan.name, days: plan.days.map(({ name }, origin) => ({ name, origin })) }
  function set(next: Partial<EditState>) { update(current => ({ ...finishEntry(current), ...next })) }
  function withPlan(base: EditState, next: CoachPlan) {
    const removed = base.invalidRow && !next.days.some(d => d.exercises.includes(base.invalidRow!))
    return removed ? { ...base, plan: next, invalidRow: undefined, issue: undefined } : { ...base, plan: next }
  }
  function change(apply: (rows: Lift[]) => Lift[], collapse = true) {
    update(current => {
      const base = finishEntry(current)
      const exercises = apply(base.plan.days[base.day]!.exercises)
      return { ...withPlan(base, editDay(base.plan, base.day, exercises)), expanded: collapse ? null : base.expanded }
    })
  }
  return {
    ...state, rows, set, names,
    number(index: number, field: Field, units: WeightUnits) {
      const current = fieldValue(rows[index]!, field, units)
      const same = (e?: Entry) => e?.index === index && e.field === field
      return {
        label: fieldLabel(field, units),
        value: same(state.entry) ? state.entry!.text : current,
        type(text: string) {
          update(s => ({ ...(same(s.entry) ? s : finishEntry(s)), issue: undefined, entry: { index, field, units, text } }))
        },
        blur() { update(s => same(s.entry) ? finishEntry(s) : s) },
        step(by: number) {
          update(s => {
            const base = finishEntry(s)
            const text = fieldValue(base.plan.days[base.day]!.exercises[index]!, field, units)
            return finishEntry({ ...base, entry: { index, field, units, text } }, by)
          })
        },
      }
    },
    accept() {
      update(current => {
        const next = finishEntry(current)
        if (next.invalidRow && !next.acknowledged) return { ...next, acknowledged: true }
        const issue = coachPlanError(next.plan)
        return issue ? { ...next, issue } : { ...next, issue: undefined, invalidRow: undefined, editing: false, expanded: null }
      })
    },
    select(index: number) { set({ day: index, expanded: null }) },
    toggle(index: number) { set({ expanded: state.expanded === index ? null : index }) },
    add(picks: ExercisePick[]) { change(items => addPicks(items, picks)) },
    remove(index: number) { change(items => items.filter((_, i) => i !== index)) },
    move(from: number, to: number) { change(items => move(items, from, to)) },
    replace(index: number, patch: Partial<Lift>) { change(items => items.map((item, i) => index === i ? { ...item, ...patch } : item), false) },
    rename(next: Names) {
      update(current => {
        const base = finishEntry(current)
        const days = next.days.map(({ name, origin }) => ({ name, exercises: origin === undefined ? [] : base.plan.days[origin]!.exercises }))
        const selected = next.days.findIndex(d => d.origin === base.day)
        return { ...withPlan(base, { ...base.plan, name: next.name, days }), day: selected < 0 ? 0 : selected, expanded: null }
      })
    },
  }
}
export type Editor = ReturnType<typeof planEditor>
export function toggleShelfPick(row: Selection, daySize: number) {
  return (current: ExercisePick[]) => {
    const next = togglePick(current, { exerciseId: row.id, name: row.name, source: row.source })
    return daySize + next.length > MAX_SESSION_EXERCISES ? current : next
  }
}
