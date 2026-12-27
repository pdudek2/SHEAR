// API functions import workoutLimits as unbundled ESM, so the rules that need unit conversion live here.
import { displayWeightDeltaToKg, kgToDisplayWeight, type WeightUnits } from './weightUnits'
import { isAssistedExercise } from './assistance'
import { logOpenSets, MAX_SET_REPS, MAX_SET_WEIGHT_KG } from './workoutLimits'

const WEIGHT_INPUT = /^\d{0,4}(?:[.,]\d{0,2})?$/
const REPS_INPUT = /^\d{0,4}$/

function removesOnly(next: string, previous: string): boolean {
  let kept = 0
  for (const char of previous) if (char === next[kept]) kept += 1
  return kept === next.length && next.length < previous.length
}

function fitsRule(text: string, field: 'weight' | 'reps', units: WeightUnits): boolean {
  if (field === 'reps') return REPS_INPUT.test(text) && Number(text || 0) <= MAX_SET_REPS
  if (!WEIGHT_INPUT.test(text)) return false
  const value = Number.parseFloat(text.replace(',', '.'))
  return !(value > 0) || displayWeightDeltaToKg(value, units) <= MAX_SET_WEIGHT_KG
}

// A keystroke that breaks the rule is refused, never clamped. Deleting from a value that already broke it passes,
// so an old draft's "8690.25" or "90.7185" left by a lbs → kg switch can still be cleared.
export function acceptSetInput(next: string, previous: string, field: 'weight' | 'reps', units: WeightUnits): boolean {
  return fitsRule(next, field, units) || (removesOnly(next, previous) && !fitsRule(previous, field, units))
}

// More than twice the reference is likelier a slip (881.75 for 88.75) than a real jump, so it is asked about, not refused.
export function weightSlip(weightKg: string | number, referenceKg: number | undefined, units: WeightUnits, label = 'Last time'): { title: string; message: string } | null {
  const weight = Number(weightKg)
  if (referenceKg === undefined || !(referenceKg > 0) || !(weight > 2 * referenceKg)) return null
  const shown = (kg: number) => `${kgToDisplayWeight(kg, units)} ${units}`
  return { title: `${shown(weight)}?`, message: `${label} ${shown(referenceKg)}` }
}

// The heaviest set of the last finished session; 0 when there is none.
export const lastSessionBest = (sessions: readonly { sets: readonly { weight: number }[] }[]): number => Math.max(0, ...(sessions[0]?.sets.map((set) => set.weight) ?? []))

export const NEW_EXERCISE_SETS = 3

type EditableSet = { weight: string; reps: string; done: boolean }

const LOADED = new Set(['barbell', 'dumbbell', 'machine', 'cable', 'kettlebell'])

// A loaded exercise logged without weight is asked about, not refused: lunges, step-ups and calf raises are often
// done unloaded, and a custom exercise defaults to barbell. Cardio machines log time, not weight.
export function needsWeightConfirm(
  set: { weight: string },
  exercise: { exerciseId: string; exerciseSource?: 'global' | 'user'; equipment?: string; category?: string },
): boolean {
  if (!exercise.equipment || !LOADED.has(exercise.equipment) || exercise.category === 'cardio' || isAssistedExercise(exercise.exerciseId, exercise.exerciseSource)) return false
  const weight = Number.parseFloat(set.weight)
  return !(weight > 0)
}

// Log all asks the single set's weight question once: the first set it would log with no weight on a loaded exercise.
export function firstUnweightedOpenSet<E extends { exerciseId: string; exerciseSource?: 'global' | 'user'; sets: EditableSet[] }>(
  exercises: readonly E[],
  metaOf: (exercise: E) => { equipment?: string; category?: string },
): { exerciseIndex: number; setIndex: number } | null {
  for (const [exerciseIndex, exercise] of exercises.entries()) {
    const logged = logOpenSets(exercise.sets, 0)
    const setIndex = logged.findIndex((set, index) => set.done && !exercise.sets[index]!.done && needsWeightConfirm(set, { exerciseId: exercise.exerciseId, exerciseSource: exercise.exerciseSource, ...metaOf(exercise) }))
    if (setIndex >= 0) return { exerciseIndex, setIndex }
  }
  return null
}

// An exercise just added takes last time's best set in every set, unless one was touched before history arrived.
export function prefillSets<T extends EditableSet>(sets: T[], weightKg: number, reps: number): T[] {
  if (sets.some((set) => set.done || set.weight || set.reps)) return sets
  return sets.map((set) => ({ ...set, weight: String(weightKg), reps: reps > 0 ? String(reps) : '' }))
}

// A swapped-in exercise keeps its planned reps; only open sets without a weight take its own last best.
export const prefillWeights = <T extends EditableSet>(sets: T[], weightKg: number): T[] => (
  sets.map((set) => (set.done || set.weight ? set : { ...set, weight: String(weightKg) }))
)
