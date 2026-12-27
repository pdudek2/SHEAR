import { create } from 'zustand'
import { createSessionId } from '../lib/sessionIdentity'
import { clampSetValue, isValidCompletedSet, logOpenSets, MAX_DONE_SETS_PER_EXERCISE, MAX_SESSION_EXERCISES } from '../shared/workoutLimits'
import { NEW_EXERCISE_SETS, prefillSets, prefillWeights } from '../shared/setInput'
import { applyCorrection, applyOverload, carryLoggedWeight, sessionRoles, startCorrection, type WeightCorrection } from '../shared/nextSessionRecommendation'
import { latestLoggedAt, reconcileRest, resumedRest, type RestCheck } from '../shared/workoutDisplay'
import type { CompressionProposal, CompressionRecord } from '../shared/compressionRecord'
import { cutRest } from '../shared/sessionCut'
import type { CutChoice } from '../shared/sessionCut'
import type { ExerciseMeta } from '../shared/nextSessionRecommendation'

export type ExerciseSource = 'global' | 'user'

export interface WorkoutSet {
  clientId?: string
  weight: string
  reps: string
  done: boolean
  // Device time the set was marked done; present only while it is done.
  completedAt?: number
}

export interface WorkoutExercise {
  clientId?: string
  exerciseId: string
  exerciseSource: ExerciseSource
  name: string
  sets: WorkoutSet[]
  // Pair or circuit of a compressed day.
  group?: string
}

export interface ActiveWorkout {
  sessionId: string
  startedAt: number
  templateId?: string | null
  planDayId?: string | null
  label?: string
  exercises: WorkoutExercise[]
  compression?: CompressionRecord | null
  proposals?: CompressionProposal[] | null
}

export interface RestTimerState {
  startedAt: number
  totalSec: number
}

export interface DisplacedWorkout {
  uid: string
  session: ActiveWorkout
  reason: 'closed' | 'replaced' | 'pending' | 'changed'
}

interface WorkoutState {
  active: ActiveWorkout | null
  displaced: DisplacedWorkout | null
  keepForReview: (draft: DisplacedWorkout) => void
  restTimer: RestTimerState | null
  // The newest logged set already checked for a rest to bring back, as on Android.
  restChecked: RestCheck | null
  // The logged set whose rest was last started or skipped, so adding a set does not bring that rest back.
  restHandled: RestCheck | null
  skipRest: () => void
  // The user's own exercises, so a rest brought back lasts as long as the one the page started.
  exerciseMeta: ReadonlyMap<string, ExerciseMeta> | null
  // The logged set whose weight is being corrected and the open sets that follow it, chosen when the correction started.
  weightCorrection: (WeightCorrection & { sessionId: string }) | null
  setExerciseMeta: (meta: ReadonlyMap<string, ExerciseMeta>) => void
  startWorkout: () => void
  hydrateFromDoc: (workout: ActiveWorkout) => void
  startRestTimer: (totalSec: number, startedAt?: number) => void
  addRestTimerSeconds: (deltaSec: number) => void
  clearRestTimer: () => void
  setLabel: (label: string) => void
  addExercise: (exerciseId: string, name: string, source: ExerciseSource) => void
  addSet: (exerciseIndex: number) => void
  removeSet: (exerciseIndex: number, setIndex: number) => void
  updateSet: (exerciseIndex: number, setIndex: number, field: 'weight' | 'reps', value: string) => void
  applyOverload: (exerciseIndex: number, values: { weight?: number; reps?: number }) => void
  adjustSet: (exerciseIndex: number, setIndex: number, field: 'weight' | 'reps', delta: number) => void
  toggleSetDone: (exerciseIndex: number, setIndex: number) => void
  removeExercise: (exerciseIndex: number) => void
  replaceExercise: (exerciseIndex: number, exerciseId: string, name: string, source: ExerciseSource) => void
  prefillSets: (exerciseIndex: number, weightKg: number, reps: number) => void
  prefillWeights: (exerciseIndex: number, weightKg: number) => void
  logOpenSets: () => void
  cutRest: (choice: CutChoice, now: number, userExercises: ReadonlyMap<string, ExerciseMeta>) => void
  clearWorkout: () => void
}

let clientIdCounter = 0

function createClientId(prefix: 'exercise' | 'set'): string {
  clientIdCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${clientIdCounter.toString(36)}`
}

function settleDone<T extends WorkoutSet>(set: T, done: boolean): T {
  if (done) return { ...set, done }
  const rest = { ...set }
  delete rest.completedAt
  return { ...rest, done }
}

const emptySet = (): WorkoutSet => ({ clientId: createClientId('set'), weight: '', reps: '', done: false })

// Rows of the same session keep their ids (matched by position and exercise), so a save from another device does not
// remount them and drop the focused input.
function withClientIds(workout: ActiveWorkout, previous?: ActiveWorkout | null): ActiveWorkout {
  const sameSession = previous?.sessionId === workout.sessionId ? previous : null
  return {
    ...workout,
    exercises: workout.exercises.map((exercise, exerciseIndex) => {
      const before = sameSession?.exercises[exerciseIndex]
      const kept = before?.exerciseId === exercise.exerciseId && before.exerciseSource === exercise.exerciseSource ? before : null
      return {
        ...exercise,
        clientId: exercise.clientId ?? kept?.clientId ?? createClientId('exercise'),
        sets: exercise.sets.map((set, setIndex) => settleDone({
          ...set,
          clientId: set.clientId ?? kept?.sets[setIndex]?.clientId ?? createClientId('set'),
        }, set.done && isValidCompletedSet(set))),
      }
    }),
  }
}

export function stripWorkoutClientIds(workout: ActiveWorkout): ActiveWorkout {
  return {
    ...workout,
    exercises: workout.exercises.map((exercise) => ({
      exerciseId: exercise.exerciseId,
      exerciseSource: exercise.exerciseSource,
      name: exercise.name,
      ...(exercise.group === undefined ? {} : { group: exercise.group }),
      sets: exercise.sets.map((set) => ({
        weight: set.weight,
        reps: set.reps,
        done: set.done,
        ...(set.completedAt === undefined ? {} : { completedAt: set.completedAt }),
      })),
    })),
  }
}

function parseSetNumber(value: string, field: 'weight' | 'reps'): number {
  const parsed = field === 'weight'
    ? Number.parseFloat(value)
    : Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? parsed : 0
}

// Weights keep the four decimals a lbs value needs in kg (2.5 lbs = 1.1340 kg), as native and typed input do.
function formatAdjustedSetValue(value: number, field: 'weight' | 'reps'): string {
  return String(field === 'weight' ? Math.round(value * 10_000) / 10_000 : Math.round(value))
}

// One edit of a set's weight or reps; a weight correction of a logged set moves the open sets it chose when it started.
function editSet(s: WorkoutState, exerciseIndex: number, setIndex: number, field: 'weight' | 'reps', edit: (set: WorkoutSet) => WorkoutSet): Partial<WorkoutState> | WorkoutState {
  const exercise = s.active?.exercises[exerciseIndex]
  const target = exercise?.sets[setIndex]
  if (!s.active || !exercise || !target) return s
  const edited = exercise.sets.map((st, si) => {
    if (si !== setIndex) return st
    const next = edit(st)
    return settleDone(next, next.done && isValidCompletedSet(next))
  })
  let sets = edited
  let correction = s.weightCorrection
  if (field === 'weight') {
    const current = correction?.sessionId === s.active.sessionId && correction.setId === target.clientId
      ? correction
      : { ...startCorrection(exercise.sets, setIndex), sessionId: s.active.sessionId }
    const applied = applyCorrection(edited, setIndex, current)
    sets = applied.sets
    correction = { ...applied.correction, sessionId: s.active.sessionId }
  }
  const exercises = s.active.exercises.map((ex, i) => (i === exerciseIndex ? { ...ex, sets } : ex))
  return { active: { ...s.active, exercises }, weightCorrection: correction }
}

function editSets(s: WorkoutState, exerciseIndex: number, edit: (sets: WorkoutSet[]) => WorkoutSet[]): Partial<WorkoutState> | WorkoutState {
  const exercise = s.active?.exercises[exerciseIndex]
  if (!s.active || !exercise) return s
  const sets = edit(exercise.sets)
  if (sets === exercise.sets) return s
  return { active: { ...s.active, exercises: s.active.exercises.map((ex, i) => (i === exerciseIndex ? { ...ex, sets } : ex)) } }
}

// A Skip survives a reload in this tab: the store is empty then, and the hydrate would bring the skipped rest back.
const SKIPPED_REST_KEY = 'ironlog:rest-skipped'

function readSkippedRest(sessionId: string): RestCheck | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(SKIPPED_REST_KEY) ?? 'null') as RestCheck | null
    return stored?.sessionId === sessionId && typeof stored.at === 'number' ? stored : null
  } catch {
    return null
  }
}

function writeSkippedRest(check: RestCheck | null) {
  try {
    if (check) sessionStorage.setItem(SKIPPED_REST_KEY, JSON.stringify(check))
  } catch {
    // Without storage a Skip still holds until the next reload
  }
}

const handled = (active: ActiveWorkout | null, current: RestCheck | null): RestCheck | null => (
  active ? { sessionId: active.sessionId, at: latestLoggedAt(active.exercises) } : current
)

// The rest a set or exercise added after the last open set brings back, once per logged set; a running rest stays.
function restAfterAdding(s: WorkoutState): Pick<WorkoutState, 'restTimer' | 'restHandled'> {
  const unchanged = { restTimer: s.restTimer, restHandled: s.restHandled }
  if (!s.active || s.restTimer) return unchanged
  const latest = latestLoggedAt(s.active.exercises)
  if (s.restHandled?.sessionId === s.active.sessionId && latest <= s.restHandled.at) return unchanged
  const rest = resumedRest(s.active.exercises, sessionRoles(s.active.exercises, s.exerciseMeta ?? undefined), s.active.compression?.shortRest === true, Date.now())
  return rest ? { restTimer: rest, restHandled: handled(s.active, s.restHandled) } : unchanged
}

export const useWorkoutStore = create<WorkoutState>()((set) => ({
  active: null,
  displaced: null,
  keepForReview: (draft) => set({ active: null, displaced: draft, restTimer: null, restChecked: null, restHandled: null, weightCorrection: null }),
  restTimer: null,
  restChecked: null,
  restHandled: null,
  exerciseMeta: null,
  weightCorrection: null,

  startWorkout: () =>
    set({ active: { sessionId: createSessionId(), startedAt: Date.now(), templateId: null, planDayId: null, exercises: [] }, restTimer: null, restChecked: null, restHandled: null, weightCorrection: null }),

  // A reload or another device's log brings back the rest still running after the newest logged set.
  hydrateFromDoc: (workout) =>
    set((state) => {
      const active = withClientIds(workout, state.active)
      const current = state.active?.sessionId === active.sessionId && state.restTimer ? { sessionId: active.sessionId, ...state.restTimer } : null
      // Before the user's own exercises load (right after a reload) their rests use the 120 s default, as on Android.
      const roles = sessionRoles(active.exercises, state.exerciseMeta ?? undefined)
      const skipped = state.restChecked || state.restHandled ? null : readSkippedRest(active.sessionId)
      const checked = state.restChecked ?? skipped
      const next = reconcileRest(current, checked, active, roles, active.compression?.shortRest === true, Date.now())
      return {
        active,
        displaced: null,
        restTimer: next.rest === current ? (current && state.restTimer) : next.rest && { startedAt: next.rest.startedAt, totalSec: next.rest.totalSec },
        restChecked: next.checked,
        // The skipped set also stays handled, so adding a set after the reload does not bring its rest back
        ...(skipped ? { restHandled: skipped } : {}),
      }
    }),

  setExerciseMeta: (meta) => set({ exerciseMeta: meta }),

  startRestTimer: (totalSec, startedAt = Date.now()) =>
    set((state) => ({ restTimer: { startedAt, totalSec }, restHandled: handled(state.active, state.restHandled) })),

  skipRest: () => {
    useWorkoutStore.getState().clearRestTimer()
    set((state) => ({ restHandled: handled(state.active, state.restHandled) }))
    writeSkippedRest(useWorkoutStore.getState().restChecked)
  },

  addRestTimerSeconds: (deltaSec) =>
    set((state) => ({
      restTimer: state.restTimer
        ? { ...state.restTimer, totalSec: state.restTimer.totalSec + deltaSec }
        : null,
    })),

  // A skipped rest stays skipped when the same session arrives again.
  clearRestTimer: () =>
    set((state) => ({
      restTimer: null,
      restChecked: state.active
        ? { sessionId: state.active.sessionId, at: Math.max(latestLoggedAt(state.active.exercises), state.restChecked?.sessionId === state.active.sessionId ? state.restChecked.at : 0) }
        : state.restChecked,
    })),

  setLabel: (label) =>
    set((s) => s.active ? { active: { ...s.active, label } } : s),

  addExercise: (exerciseId, name, source) =>
    set((s) => {
      if (!s.active || s.active.exercises.length >= MAX_SESSION_EXERCISES) return s
      return {
        active: {
          ...s.active,
          exercises: [...s.active.exercises, { clientId: createClientId('exercise'), exerciseId, exerciseSource: source, name, sets: Array.from({ length: NEW_EXERCISE_SETS }, emptySet) }],
        },
        ...restAfterAdding(s),
      }
    }),

  addSet: (exerciseIndex) =>
    set((s) => {
      if (!s.active) return s
      const exercises = s.active.exercises.map((ex, i) => {
        if (i !== exerciseIndex) return ex
        const lastSet = ex.sets.length > 0 ? ex.sets[ex.sets.length - 1] : null
        const newSet: WorkoutSet = lastSet && (lastSet.weight || lastSet.reps)
          ? { clientId: createClientId('set'), weight: lastSet.weight, reps: lastSet.reps, done: false }
          : emptySet()
        return { ...ex, sets: [...ex.sets, newSet] }
      })
      return { active: { ...s.active, exercises }, ...(exerciseIndex < s.active.exercises.length ? restAfterAdding(s) : {}) }
    }),

  removeSet: (exerciseIndex, setIndex) =>
    set((s) => {
      if (!s.active) return s
      const exercises = s.active.exercises.map((ex, i) =>
        i === exerciseIndex
          ? { ...ex, sets: ex.sets.filter((_, si) => si !== setIndex) }
          : ex
      )
      return { active: { ...s.active, exercises } }
    }),

  updateSet: (exerciseIndex, setIndex, field, value) =>
    set((s) => editSet(s, exerciseIndex, setIndex, field, (st) => ({ ...st, [field]: value }))),

  applyOverload: (exerciseIndex, values) =>
    set((s) => {
      if (!s.active) return s
      const exercises = s.active.exercises.map((ex, i) =>
        i === exerciseIndex ? { ...ex, sets: applyOverload(ex.sets, values) } : ex
      )
      return { active: { ...s.active, exercises } }
    }),

  adjustSet: (exerciseIndex, setIndex, field, delta) =>
    set((s) => editSet(s, exerciseIndex, setIndex, field, (st) => (
      { ...st, [field]: formatAdjustedSetValue(clampSetValue(parseSetNumber(st[field], field) + delta, field), field) }
    ))),

  toggleSetDone: (exerciseIndex, setIndex) =>
    set((s) => {
      if (!s.active) return s
      const exercises = s.active.exercises.map((ex, i) => {
        if (i !== exerciseIndex) return ex
        const wasDone = ex.sets[setIndex]?.done
        const sets = ex.sets.map((st, si) => {
          if (si !== setIndex) return st
          if (st.done) return settleDone(st, false)
          const completed = ex.sets.filter((other) => other.done).length
          return completed < MAX_DONE_SETS_PER_EXERCISE && isValidCompletedSet(st) ? { ...st, done: true, completedAt: Date.now() } : st
        })
        return { ...ex, sets: wasDone || !sets[setIndex] ? sets : carryLoggedWeight(sets, sets[setIndex], ex) }
      })
      // The check follows the sets logged here as reconcileRest would, so the next snapshot does not restore their rest.
      const toggled = exercises[exerciseIndex]?.sets[setIndex]
      const checked = s.restChecked?.sessionId === s.active.sessionId ? s.restChecked.at : null
      const at = toggled?.done && toggled.completedAt !== undefined
        ? toggled.completedAt
        : Math.min(latestLoggedAt(exercises), checked ?? Infinity)
      return { active: { ...s.active, exercises }, restChecked: { sessionId: s.active.sessionId, at }, weightCorrection: null }
    }),

  removeExercise: (exerciseIndex) =>
    set((s) => {
      if (!s.active) return s
      return {
        active: {
          ...s.active,
          exercises: s.active.exercises.filter((_, i) => i !== exerciseIndex),
        },
      }
    }),

  // Same slot, pair and set count with the planned reps; weights belonged to the old exercise. Logged sets block it.
  replaceExercise: (exerciseIndex, exerciseId, name, source) =>
    set((s) => {
      const old = s.active?.exercises[exerciseIndex]
      if (!s.active || !old || old.sets.some((st) => st.done)) return s
      const replacement: WorkoutExercise = {
        ...(old.group ? { group: old.group } : {}),
        clientId: createClientId('exercise'),
        exerciseId,
        exerciseSource: source,
        name,
        sets: old.sets.map((st) => ({ ...emptySet(), reps: st.reps })),
      }
      return { active: { ...s.active, exercises: s.active.exercises.map((ex, i) => (i === exerciseIndex ? replacement : ex)) } }
    }),

  prefillSets: (exerciseIndex, weightKg, reps) => set((s) => editSets(s, exerciseIndex, (sets) => prefillSets(sets, weightKg, reps))),

  prefillWeights: (exerciseIndex, weightKg) => set((s) => editSets(s, exerciseIndex, (sets) => prefillWeights(sets, weightKg))),

  logOpenSets: () =>
    set((s) => {
      if (!s.active) return s
      const now = Date.now()
      return {
        active: { ...s.active, exercises: s.active.exercises.map((ex) => ({ ...ex, sets: logOpenSets(ex.sets, now) })) },
        restChecked: { sessionId: s.active.sessionId, at: now },
        weightCorrection: null,
      }
    }),

  cutRest: (choice, now, userExercises) => set((s) => (s.active ? { active: cutRest(s.active, choice, now, userExercises) } : s)),

  clearWorkout: () => set({ active: null, displaced: null, restTimer: null, restChecked: null, restHandled: null, weightCorrection: null }),
}))
