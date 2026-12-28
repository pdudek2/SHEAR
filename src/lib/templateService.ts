import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  where,
} from 'firebase/firestore'
import type { ActiveWorkout, ExerciseSource } from '../store/workoutStore'
import { useDashboardStore } from '../store/dashboardStore'
import { useProfileStore } from '../store/profileStore'
import { db } from './firebase'
import { callAuthedApi } from './authedApi'
import { templateFingerprint, type EditableTemplate } from '../shared/templateFingerprint'
import { planDayId, planDayName } from '../shared/planDay'
import { createSessionId } from './sessionIdentity'
import { templateStartWeight } from '../shared/workoutDisplay'
import { confirmedQuery } from './confirmedQuery'
import { readOwnedDocument } from './ownedDocument'

export interface TemplateExercise {
  exerciseId: string
  exerciseSource: ExerciseSource
  name: string
  sets: number
  targetReps: number
  targetWeight: number
}

export interface TemplateDay {
  // Missing only on a day an editor has not saved yet; the server then assigns one.
  id?: string
  name: string
  exercises: TemplateExercise[]
}

export interface WorkoutTemplate {
  id: string
  userId: string
  name: string
  createdAt: number
  updatedAt: number
  days: TemplateDay[]
}

export interface TemplateInput {
  name: string
  days: TemplateDay[]
}

export interface TemplateExerciseHistory {
  bestSetWeight: number
  bestSetReps: number
}

export type TemplateExerciseHistoryMap = Map<string, TemplateExerciseHistory>

import { templateExerciseKey, type TemplateLaunch } from '../shared/nextSessionRecommendation'
import { isValidLaunchList } from '../shared/compressionRecord'
export { templateExerciseKey, type TemplateLaunch } from '../shared/nextSessionRecommendation'

export async function getTemplates(uid: string): Promise<WorkoutTemplate[]> {
  const snap = confirmedQuery(await getDocs(
    query(collection(db, 'templates'), where('userId', '==', uid)),
  ))

  return snap.docs
    .map((docSnap) => normalizeTemplate(docSnap.id, docSnap.data()))
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

// The server compares this fingerprint of the stored document before an edit is saved, so it is taken from the raw
// data rather than the normalized template. null when the stored plan is too malformed to fingerprint.
export async function getTemplate(id: string, serverOnly = false): Promise<(WorkoutTemplate & { editBaseline: string | null }) | null> {
  const stored = await readOwnedDocument('templates', id, serverOnly)
  if (!stored) return null
  let editBaseline: string | null
  try {
    editBaseline = templateFingerprint(stored.data as EditableTemplate)
  } catch {
    editBaseline = null
  }
  return { ...normalizeTemplate(stored.id, stored.data), editBaseline }
}

// A retried save reuses its operationId, so a lost response cannot create the plan twice.
export async function createTemplate(uid: string, input: TemplateInput, operationId?: string): Promise<WorkoutTemplate> {
  const template = await saveTemplate(input, undefined, uid, operationId ? { operationId } : undefined)
  useDashboardStore.getState().clearPlans(uid)
  useProfileStore.getState().activateCreatedPlan(uid, template.id)
  return template
}

// With a guard the server refuses the edit when the plan changed since it was loaded, instead of overwriting it.
export async function updateTemplate(
  id: string,
  input: TemplateInput,
  guard?: { operationId: string; baseline: string },
): Promise<void> {
  const saved = await saveTemplate(input, id, undefined, guard)
  if (saved.userId) useDashboardStore.getState().clearPlans(saved.userId)
}

export async function deleteTemplate(target: WorkoutTemplate): Promise<WorkoutTemplate | null> {
  const ref = doc(db, 'templates', target.id)
  const baseline = templateFingerprint(target)
  const changed = await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref)
    if (!snapshot.exists()) return null
    const current = normalizeTemplate(target.id, snapshot.data())
    if (current.userId !== target.userId) throw new Error('Plan owner changed.')
    if (current.updatedAt !== target.updatedAt || templateFingerprint(current) !== baseline) return current
    transaction.delete(ref)
    return null
  })
  useDashboardStore.getState().clearPlans(target.userId)
  return changed
}

function launchItems(exercises: TemplateExercise[], launch?: TemplateLaunch): { exercise: TemplateExercise; sets: number; weight?: number; reps?: number; group?: string }[] {
  if (!launch) return exercises.map((exercise) => ({ exercise, sets: exercise.sets }))
  if (!isValidLaunchList(exercises, launch.items)) throw new Error('Invalid recommendation.')
  return launch.items.map((item) => ({ exercise: exercises[item.dayExerciseIndex]!, sets: item.sets, weight: item.weight, reps: item.reps, group: item.group }))
}

export function buildActiveWorkoutFromTemplate(
  template: WorkoutTemplate,
  dayIndex = 0,
  historyByExercise: TemplateExerciseHistoryMap = new Map(),
  launch?: TemplateLaunch,
): ActiveWorkout {
  const resolvedIndex = template.days[dayIndex] ? dayIndex : 0
  const day = template.days[resolvedIndex]
  const label = planDayName(template, resolvedIndex)

  return {
    sessionId: createSessionId(),
    startedAt: Date.now(),
    templateId: template.id,
    planDayId: day ? planDayId(day, resolvedIndex) : null,
    label,
    ...(launch?.compression ? { compression: launch.compression } : {}),
    ...(launch?.proposals ? { proposals: launch.proposals } : {}),
    exercises: launchItems(day?.exercises ?? [], launch).map(({ exercise, sets, weight: launchWeight, reps: launchReps, group }) => {
      const history = historyByExercise.get(templateExerciseKey(exercise.exerciseId, exercise.exerciseSource))
      const weightValue = launchWeight ?? templateStartWeight(exercise, history)
      // The plan's target, not last time's best: the progression hint asks for more when it is due.
      const repsValue = launchReps ?? exercise.targetReps
      const weight = weightValue > 0 ? String(weightValue) : ''
      const reps = repsValue > 0 ? String(repsValue) : ''

      return {
        exerciseId: exercise.exerciseId,
        exerciseSource: exercise.exerciseSource,
        name: exercise.name,
        ...(group ? { group } : {}),
        sets: Array.from({ length: Math.max(1, Math.round(sets)) }, () => ({
          weight,
          reps,
          done: false,
        })),
      }
    }),
  }
}

function normalizeTemplate(id: string, raw: unknown): WorkoutTemplate {
  const record = asRecord(raw)

  return {
    id,
    userId: typeof record.userId === 'string' ? record.userId : '',
    name: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : 'Template',
    createdAt: toFiniteNumber(record.createdAt),
    updatedAt: toFiniteNumber(record.updatedAt ?? record.createdAt),
    days: normalizeDays(record.days),
  }
}

async function saveTemplate(
  input: TemplateInput,
  id?: string,
  expectedUid?: string,
  guard?: { operationId: string; baseline?: string },
): Promise<WorkoutTemplate> {
  const response = await callAuthedApi<unknown>('/api/save-template', {
    ...(id ? { id } : {}),
    name: input.name,
    days: input.days,
    ...guard,
  }, expectedUid)
  const record = asRecord(response)
  const template = asNullableRecord(record.template)
  if (!template || typeof template.id !== 'string') throw new Error('Invalid server response.')
  return normalizeTemplate(template.id, template)
}

function normalizeDays(raw: unknown): TemplateDay[] {
  if (!Array.isArray(raw)) return []

  return raw.flatMap((day, index) => {
    const record = asNullableRecord(day)
    if (!record) return []

    const name = typeof record.name === 'string' && record.name.trim()
      ? record.name.trim()
      : `Day ${index + 1}`

    const exercises = normalizeExercises(record.exercises)

    return [{ id: planDayId(record, index), name, exercises }]
  })
}

function normalizeExercises(raw: unknown): TemplateExercise[] {
  if (!Array.isArray(raw)) return []

  return raw.flatMap((exercise) => {
    const record = asNullableRecord(exercise)
    if (!record) return []

    const exerciseId = typeof record.exerciseId === 'string' ? record.exerciseId : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''

    if (!exerciseId || !name) return []

    return [{
      exerciseId,
      exerciseSource: record.exerciseSource === 'user' ? 'user' : 'global',
      name,
      sets: clampPositiveInteger(record.sets, 1),
      targetReps: clampPositiveInteger(record.targetReps, 0),
      targetWeight: clampPositiveNumber(record.targetWeight, 0),
    }]
  })
}

function clampPositiveInteger(value: unknown, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number.parseInt(String(value), 10)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(fallback, Math.round(numeric))
}

function clampPositiveNumber(value: unknown, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number.parseFloat(String(value))
  if (!Number.isFinite(numeric)) return fallback
  // Four decimals, as saved: a lbs target stored in kg must read back as the same lbs value.
  return Math.max(fallback, Math.round(numeric * 10_000) / 10_000)
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function asNullableRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function toFiniteNumber(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numeric) ? numeric : 0
}
