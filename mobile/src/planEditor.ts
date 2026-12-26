import { displayWeightStringToKg, kgToDisplayWeight, type WeightUnits } from '../../src/shared/weightUnits'
import { templateFingerprint } from '../../src/shared/templateFingerprint'
import { newPlanDayId, planDayId } from '../../src/shared/planDay'
import type { WorkoutTemplate, TemplateExercise } from './workoutLaunch'
import type { ImportedPlan, ImportedRow } from '../../src/shared/planImport'
import { picksForDay, skippedPicksMessage, type ExercisePick } from '../../src/shared/exercisePicks'
import { MAX_SESSION_EXERCISES } from '../../src/shared/workoutLimits'

export interface EditorExercise extends Omit<TemplateExercise, 'sets' | 'targetReps' | 'targetWeight'> {
  rowId: string
  sets: string
  targetReps: string
  weight: string
  fromText?: boolean
  originalWeightKg?: number
  originalWeightDisplay?: string
  // A pasted line that is not an exercise yet; the draft cannot be saved while one remains.
  unmatched?: ImportedRow['unmatched']
  detail?: string | null
  check?: string | null
}
export interface EditorDay { rowId: string; dayId?: string; name: string; exercises: EditorExercise[] }
export interface PlanSaveRequest {
  id?: string
  operationId: string
  baseline?: string
  name: string
  days: { id?: string; name: string; exercises: TemplateExercise[] }[]
}
export interface PlanDraft {
  draftId: string
  revision: number
  targetId: string | null
  baseline: string | null
  units: WeightUnits
  name: string
  days: EditorDay[]
  selectedDayId: string
  pending: PlanSaveRequest | null
  resolvedId: string | null
  dirty: boolean
  // Pasted lines that could not be read, shown until the draft is saved or discarded.
  skipped?: ImportedPlan['skipped']
  pastedText?: string
}

export function newPlanDraft(draftId: string, units: WeightUnits, template: WorkoutTemplate | null, newId: () => string): PlanDraft {
  const days = template?.days.length ? template.days.map((day) => ({
    rowId: newId(), ...(day.id ? { dayId: day.id } : {}), name: day.name,
    exercises: day.exercises.map((exercise) => {
      const weight = exercise.targetWeight ? String(kgToDisplayWeight(exercise.targetWeight, units)) : ''
      return { ...exercise, rowId: newId(), sets: String(exercise.sets), targetReps: String(exercise.targetReps),
        weight, originalWeightKg: exercise.targetWeight, originalWeightDisplay: weight }
    }),
  })) : [{ rowId: newId(), dayId: newPlanDayId(), name: '', exercises: [] }]
  return {
    draftId, revision: 0, targetId: template?.id ?? null, baseline: template ? templateFingerprint(template) : null,
    units, name: template?.name ?? '', days, selectedDayId: days[0]!.rowId, pending: null, resolvedId: null, dirty: false,
  }
}

export function renamePlanDay(draft: PlanDraft, name: string): PlanDraft {
  const current = draft.days.find(day => day.rowId === draft.selectedDayId)
  const trimmed = name.trim()
  if (!current || current.name.trim() === trimmed) return draft
  const days = draft.days.map(day => day === current ? { ...day, name: trimmed } : day)
  return { ...draft, days }
}

export class PlanFieldError extends Error {
  constructor(readonly dayRowId: string, readonly rowId: string, message: string) { super(message) }
}

function numeric(text: string, maximum: number, whole: boolean, invalid: () => Error): number {
  const clean = whole ? text.trim() : text.trim().replace(',', '.')
  if (!clean || !(whole ? /^\d+$/.test(clean) : /^(?:\d+\.?\d*|\.\d+)$/.test(clean))) throw invalid()
  const value = Number(clean)
  if (!Number.isFinite(value) || value < 0 || value > maximum || (whole && !Number.isInteger(value))) throw invalid()
  return value
}

// A pasted plan opens as a dirty new draft, so the journal keeps it, open lines included, across a restart.
export function importedPlanDraft(plan: ImportedPlan, units: WeightUnits, newId: () => string): PlanDraft {
  const days = plan.days.map((day) => ({ rowId: newId(), dayId: newPlanDayId(), name: day.name, exercises: day.rows.map((row) => {
    const weight = row.targetWeight ? String(kgToDisplayWeight(row.targetWeight, units)) : ''
    return { rowId: newId(), fromText: true, exerciseId: row.exercise?.exerciseId ?? '', exerciseSource: row.exercise?.exerciseSource ?? 'global' as const, name: row.name,
      sets: String(row.sets), targetReps: String(row.targetReps), weight, originalWeightKg: row.targetWeight, originalWeightDisplay: weight,
      detail: row.detail, check: row.check, ...(row.unmatched ? { unmatched: row.unmatched } : {}) }
  }) }))
  return { draftId: newId(), revision: 0, targetId: null, baseline: null, resolvedId: null, units, name: plan.name, days,
    selectedDayId: days[0]!.rowId, pending: null, dirty: true, ...(plan.skipped.length ? { skipped: plan.skipped } : {}) }
}

export function normalizePlanDraft(draft: PlanDraft, operationId: string): PlanSaveRequest {
  if (!draft.targetId && draft.resolvedId) throw new Error('This plan was already created. Reload or discard this draft before creating another.')
  if (draft.targetId && draft.baseline === null) throw new Error('The edit baseline is missing. Reload this plan.')
  const name = draft.name.trim()
  if (name.length < 2 || name.length > 120) throw new Error('Plan name must be 2–120 characters.')
  if (draft.days.length < 1 || draft.days.length > 14) throw new Error('A plan needs 1–14 days.')
  if (draft.days.every((day) => day.exercises.length === 0)) throw new Error('Add at least one exercise.')
  if (draft.days.some((day) => day.exercises.some((exercise) => exercise.unmatched))) throw new Error('Choose an exercise for every pasted line.')
  const days = draft.days.map((day, index) => {
    const dayName = day.name.trim() || `Day ${index + 1}`
    if (dayName.length > 80) throw new Error('Day name cannot exceed 80 characters.')
    if (day.exercises.length > 20) throw new Error('A day can have at most 20 exercises.')
    const seen = new Set<string>()
    return { ...(day.dayId ? { id: day.dayId } : {}), name: dayName, exercises: day.exercises.map((exercise) => {
      const key = `${exercise.exerciseSource}:${exercise.exerciseId}`
      const invalid = (message: string) => new PlanFieldError(day.rowId, exercise.rowId, `${dayName} · ${exercise.name}\n${message}`)
      if (seen.has(key)) throw invalid('This exercise is already in this day.')
      seen.add(key)
      // An empty weight field means no starting weight, saved as 0.
      const invalidWeight = () => invalid(`Enter a valid weight in ${draft.units}.`)
      const displayWeight = exercise.weight.trim() ? numeric(exercise.weight, draft.units === 'lbs' ? 4_409.25 : 2_000, false, invalidWeight) : 0
      const converted = exercise.originalWeightDisplay === exercise.weight && exercise.originalWeightKg !== undefined
        ? String(exercise.originalWeightKg) : displayWeightStringToKg(String(displayWeight), draft.units)
      const invalidSets = () => invalid('Enter sets as a whole number from 1 to 20.')
      const sets = numeric(exercise.sets, 20, true, invalidSets)
      if (sets === 0) throw invalidSets()
      return {
        exerciseId: exercise.exerciseId, exerciseSource: exercise.exerciseSource, name: exercise.name,
        sets,
        targetReps: numeric(exercise.targetReps, 1000, true, () => invalid('Enter reps as a whole number from 0 to 1,000.')),
        targetWeight: numeric(converted, 2000, false, invalidWeight),
      }
    }) }
  })
  return {
    ...(draft.targetId ? { id: draft.targetId, baseline: draft.baseline! } : {}),
    operationId, name, days,
  }
}

// Settle display strings in their original units, retaining exact kg for unchanged values.
export function refreshPlanDraftUnits(draft: PlanDraft, units: WeightUnits): PlanDraft {
  if (draft.units === units) return draft
  return { ...draft, units, days: draft.days.map(day => ({ ...day, exercises: day.exercises.map(exercise => {
    if (!exercise.weight.trim()) return { ...exercise, originalWeightKg: undefined, originalWeightDisplay: undefined }
    const display = numeric(exercise.weight, draft.units === 'lbs' ? 4_409.25 : 2_000, false, () => new Error('Enter a valid weight in the previous units.'))
    const kg = exercise.originalWeightDisplay === exercise.weight && exercise.originalWeightKg !== undefined
      ? exercise.originalWeightKg : Number(displayWeightStringToKg(String(display), draft.units))
    const weight = String(kgToDisplayWeight(kg, units))
    return { ...exercise, weight, originalWeightKg: kg, originalWeightDisplay: weight }
  }) })) }
}

// Picks added to a day in tap order; `day` is null when nothing was added, so the draft stays as it was.
export function addPicksToDay(day: EditorDay, picks: ExercisePick[], newId: () => string): { day: EditorDay | null; message: string | null } {
  const result = picksForDay(day.exercises, picks, MAX_SESSION_EXERCISES)
  const message = skippedPicksMessage(result, MAX_SESSION_EXERCISES)
  if (!result.added.length) return { day: null, message }
  const added = result.added.map(({ exerciseId, name, source }) => ({ rowId: newId(), fromText: false, exerciseId, exerciseSource: source, name, sets: '4', targetReps: '8', weight: '' }))
  return { day: { ...day, exercises: [...day.exercises, ...added] }, message }
}

export interface PlanAddition { exerciseId: string; name: string; source: 'global' | 'user'; dayId: string }

// Add to plan lists only plans the server confirmed: the device's copy can miss a plan or a day.
export const addToPlanChoices = <T>(read: { data: T[]; fromCache: boolean }): T[] | null => (read.fromCache ? null : read.data)

// Add to plan from an exercise page: the day is found by its plan id. A day saved without one reads as d<index>,
// trusted only on a clean draft, since an edited one may have deleted or reordered such days. A pick the day already
// holds, or one over its limit, only selects the day (`rowId` null), so a clean draft stays clean.
export function applyPlanAddition(current: PlanDraft, addition: PlanAddition, newId: () => string): { draft: PlanDraft | null; rowId: string | null; message: string | null } {
  const index = current.days.findIndex((day, position) => {
    const id = planDayId({ id: day.dayId }, position)
    return id === addition.dayId && (id === day.dayId || !current.dirty)
  })
  const day = current.days[index]
  if (!day) return { draft: null, rowId: null, message: 'That day is no longer in this plan.' }
  const result = addPicksToDay(day, [{ exerciseId: addition.exerciseId, name: addition.name, source: addition.source }], newId)
  if (!result.day) return { draft: { ...current, selectedDayId: day.rowId }, rowId: null, message: result.message }
  return { draft: { ...current, selectedDayId: day.rowId, days: current.days.map((item) => item.rowId === day.rowId ? result.day! : item) },
    rowId: result.day.exercises.at(-1)!.rowId, message: result.message }
}

export function resolveExercise(row: EditorExercise, exerciseId: string, name: string, source: 'global' | 'user', pasted = false): EditorExercise {
  const fromText = row.fromText ?? (pasted && row.originalWeightDisplay !== undefined)
  if (row.unmatched || fromText) return { ...row, exerciseId, exerciseSource: source, name, unmatched: undefined, detail: row.unmatched?.line ?? row.detail }
  if (row.exerciseId === exerciseId && row.exerciseSource === source) return row
  return { rowId: row.rowId, exerciseId, exerciseSource: source, name, sets: row.sets, targetReps: row.targetReps, weight: '', check: null }
}
