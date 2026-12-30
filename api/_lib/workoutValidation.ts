import { createHash } from 'node:crypto'

import { ApiError } from './errors.js'
import { PLAN_DAY_ID_PATTERN } from '../../src/shared/planDay.js'
import { parseCompressionRecord, parseGroup, parseProposals, type CompressionProposal, type CompressionRecord } from '../../src/shared/compressionRecord.js'
import { MAX_DONE_SETS_PER_EXERCISE, MAX_SESSION_EXERCISES, MAX_SET_REPS, MAX_SET_WEIGHT_KG, partialSessionSets } from '../../src/shared/workoutLimits.js'

export type ExerciseSource = 'global' | 'user'

export interface ValidatedWorkoutSet {
  weight: number
  reps: number
  completedAt?: number
}

export interface ValidatedWorkoutExercise {
  exerciseId: string
  exerciseSource: ExerciseSource
  name: string
  sets: ValidatedWorkoutSet[]
  // Pair or circuit id from a compressed day.
  group?: string
}

export interface FinalizeWorkoutInput {
  sessionId: string
  templateId: string | null
  planDayId: string | null
  startedAt: number
  finishedAt: number
  label: string | null
  exercises: ValidatedWorkoutExercise[]
  sessionSetCount?: number
  // Absent unless the session had one; a malformed value is stored as null.
  compression?: CompressionRecord | null
  proposals?: CompressionProposal[] | null
}

interface NormalizeWorkoutExercisesOptions {
  allowEmpty?: boolean
}

export const MAX_WORKOUT_EXERCISES = MAX_SESSION_EXERCISES
export const MAX_SETS_PER_EXERCISE = MAX_DONE_SETS_PER_EXERCISE
export const MAX_WORKOUT_LABEL_LENGTH = 120
export const MAX_EXERCISE_NAME_LENGTH = 120
export const MAX_EXERCISE_ID_LENGTH = 160
export const MAX_FIRESTORE_DOCUMENT_ID_LENGTH = 160
export { MAX_SET_REPS, MAX_SET_WEIGHT_KG }

// A device clock can run ahead of the server deadline for finishedAt.
const SET_TIME_EARLY_MS = 5 * 60_000
const SET_TIME_LATE_MS = 12 * 60 * 60_000
const EXERCISE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/
const FINALIZE_FIELDS = new Set(['sessionId', 'sessionRevision', 'requestedAt'])

export interface FinalizeWorkoutRequest {
  sessionId: string
  requestedAt?: number
  // Always present from the HTTP parser; server-side callers may finalize without the fence.
  sessionRevision?: string
}

export function parseFinalizeWorkoutRequest(raw: unknown): FinalizeWorkoutRequest {
  const record = asRecord(raw, 'Invalid workout payload.')
  for (const field of Object.keys(record)) {
    if (!FINALIZE_FIELDS.has(field)) throw badRequest(`Unexpected field ${field}.`)
  }
  if (record.sessionRevision === undefined || record.sessionRevision === null) throw badRequest('Missing sessionRevision field.')
  const { requestedAt } = record
  if (requestedAt !== undefined && (typeof requestedAt !== 'number' || !Number.isSafeInteger(requestedAt) || requestedAt <= 0)) {
    throw badRequest('Invalid field requestedAt.')
  }
  return {
    sessionId: validateFirestoreDocumentId(record.sessionId, 'sessionId'),
    sessionRevision: validateFirestoreDocumentId(record.sessionRevision, 'sessionRevision'),
    ...(requestedAt !== undefined && { requestedAt }),
  }
}

export function buildFinishedWorkoutFromActiveSession(
  raw: unknown,
  finishedAt: number,
  requestedAt?: number,
): FinalizeWorkoutInput {
  const record = asRecord(raw, 'Invalid active session.')
  const startedAt = normalizeTimestamp(record.startedAt, 'startedAt')
  const normalizedFinishedAt = normalizeTimestamp(finishedAt, 'finishedAt')
  if (normalizedFinishedAt < startedAt) {
    throw badRequest('Finish time cannot be before start time.')
  }
  const completed = normalizeActiveWorkoutExercises(record.exercises)
  const exercises = boundSetTimes(completed.exercises, startedAt)
  let end = normalizedFinishedAt
  if (requestedAt !== undefined && requestedAt >= startedAt && requestedAt < end) {
    // Retries keep the original Finish time, within the recorded work and the server deadline.
    const logged = exercises.flatMap(row => row.sets.map(set => set.completedAt ?? startedAt))
    end = Math.min(end, Math.max(requestedAt, ...logged))
  }

  return {
    sessionId: validateFirestoreDocumentId(record.sessionId, 'sessionId'),
    templateId: record.templateId === undefined || record.templateId === null
      ? null
      : validateFirestoreDocumentId(record.templateId, 'templateId'),
    planDayId: typeof record.planDayId === 'string' && PLAN_DAY_ID_PATTERN.test(record.planDayId) ? record.planDayId : null,
    startedAt,
    finishedAt: end,
    label: validateWorkoutLabel(record.label),
    ...completed,
    exercises,
    ...optionalSessionField('compression', record.compression, parseCompressionRecord),
    ...optionalSessionField('proposals', record.proposals, parseProposals),
  }
}

function optionalSessionField<K extends string, T>(key: K, raw: unknown, parse: (raw: unknown) => T | null): { [P in K]?: T | null } {
  if (raw === undefined) return {}
  const value = parse(raw)
  if (value === null) console.warn(`Dropped an invalid ${key} record from a finished session.`)
  return { [key]: value } as { [P in K]?: T | null }
}

export function normalizeWorkoutExercises(
  raw: unknown,
  options: NormalizeWorkoutExercisesOptions = {},
): ValidatedWorkoutExercise[] {
  if (!Array.isArray(raw)) {
    throw badRequest('Workout exercises must be an array.')
  }
  if (!options.allowEmpty && raw.length === 0) {
    throw badRequest('A workout must contain at least one exercise.')
  }
  if (raw.length > MAX_WORKOUT_EXERCISES) {
    throw badRequest('Too many exercises in the workout.')
  }

  return raw.map((exercise) => normalizeWorkoutExercise(exercise))
}

function normalizeActiveWorkoutExercises(raw: unknown) {
  if (!Array.isArray(raw)) throw badRequest('Workout exercises must be an array.')

  let total = 0
  const completed = raw.map((exercise) => {
    const record = asRecord(exercise, 'Invalid workout exercise.')
    const sets = Array.isArray(record.sets)
      ? record.sets.flatMap((set) => {
        total++
        const setRecord = asRecord(set, 'Invalid workout set.')
        return setRecord.done === true
          ? [{ weight: setRecord.weight, reps: setRecord.reps, completedAt: setRecord.completedAt }]
          : []
      })
      : []

    return {
      exerciseId: record.exerciseId,
      exerciseSource: record.exerciseSource,
      name: record.name,
      sets,
      group: record.group,
    }
  }).filter((exercise) => exercise.sets.length > 0)

  const exercises = normalizeWorkoutExercises(completed)
  return { exercises, ...partialSessionSets(total, exercises) }
}

// A wrong phone clock drops the set time; it never blocks saving the workout.
export function boundSetTimes(exercises: ValidatedWorkoutExercise[], startedAt: number): ValidatedWorkoutExercise[] {
  return exercises.map((exercise) => ({
    ...exercise,
    sets: exercise.sets.map(({ completedAt, ...set }) => (
      completedAt !== undefined && completedAt >= startedAt - SET_TIME_EARLY_MS && completedAt <= startedAt + SET_TIME_LATE_MS
        ? { ...set, completedAt }
        : set
    )),
  }))
}

export function validateWorkoutLabel(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw badRequest('Invalid workout name.')

  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > MAX_WORKOUT_LABEL_LENGTH) {
    throw badRequest('Workout name is too long.')
  }

  return trimmed
}

export function validateFirestoreDocumentId(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw badRequest(`Missing field ${fieldName}.`)
  }

  const trimmed = value.trim()
  if (trimmed.includes('/') || trimmed.length > MAX_FIRESTORE_DOCUMENT_ID_LENGTH) {
    throw badRequest(`Invalid field ${fieldName}.`)
  }

  return trimmed
}

export function buildExerciseSessionDocumentId(
  workoutId: string,
  exerciseSource: ExerciseSource,
  exerciseId: string,
  orderIndex: number,
): string {
  const hash = createHash('sha256')
    .update(`${exerciseSource}:${exerciseId}:${orderIndex}`)
    .digest('hex')
    .slice(0, 24)

  return `${workoutId}_${exerciseSource}_${orderIndex}_${hash}`
}

function normalizeWorkoutExercise(raw: unknown): ValidatedWorkoutExercise {
  const record = asRecord(raw, 'Invalid workout exercise.')
  const exerciseId = validateExerciseId(record.exerciseId)
  const exerciseSource = validateExerciseSource(record.exerciseSource)
  const name = validateExerciseName(record.name)
  const sets = normalizeWorkoutSets(record.sets)
  const group = parseGroup(record.group)

  return group ? { exerciseId, exerciseSource, name, sets, group } : { exerciseId, exerciseSource, name, sets }
}

function normalizeWorkoutSets(raw: unknown): ValidatedWorkoutSet[] {
  if (!Array.isArray(raw)) {
    throw badRequest('Exercise sets must be an array.')
  }
  if (raw.length === 0) {
    throw badRequest('An exercise must contain at least one set.')
  }
  if (raw.length > MAX_SETS_PER_EXERCISE) {
    throw badRequest('Too many sets in the exercise.')
  }

  return raw.map((set) => normalizeWorkoutSet(set))
}

function normalizeWorkoutSet(raw: unknown): ValidatedWorkoutSet {
  const record = asRecord(raw, 'Invalid exercise set.')
  const weight = normalizeNumber(record.weight ?? record.weightKg, 'Invalid set weight.')
  const reps = normalizeNumber(record.reps, 'Invalid set reps.')

  if (weight < 0 || weight > MAX_SET_WEIGHT_KG) {
    throw badRequest('Invalid set weight.')
  }
  if (reps <= 0 || reps > MAX_SET_REPS || !Number.isInteger(reps)) {
    throw badRequest('Invalid set reps.')
  }

  return Number.isSafeInteger(record.completedAt) && Number(record.completedAt) > 0
    ? { weight, reps, completedAt: Number(record.completedAt) }
    : { weight, reps }
}

export function validateExerciseId(value: unknown): string {
  if (typeof value !== 'string') {
    throw badRequest('Invalid exercise ID.')
  }

  const trimmed = value.trim()
  if (
    !trimmed
    || trimmed.length > MAX_EXERCISE_ID_LENGTH
    || !EXERCISE_ID_PATTERN.test(trimmed)
  ) {
    throw badRequest('Invalid exercise ID.')
  }

  return trimmed
}

export function validateExerciseSource(value: unknown): ExerciseSource {
  if (value === 'global' || value === 'user') return value
  throw badRequest('Invalid exercise source.')
}

export function validateExerciseName(value: unknown): string {
  if (typeof value !== 'string') {
    throw badRequest('Invalid exercise name.')
  }

  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_EXERCISE_NAME_LENGTH) {
    throw badRequest('Invalid exercise name.')
  }

  return trimmed
}

function normalizeNumber(value: unknown, message: string): number {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) throw badRequest(message)
  return numeric
}

function normalizeTimestamp(value: unknown, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw badRequest(`Invalid field ${fieldName}.`)
  }
  return value
}

function asRecord(value: unknown, message: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw badRequest(message)
  }
  return value as Record<string, unknown>
}

function badRequest(message: string): never {
  throw new ApiError(400, message)
}
