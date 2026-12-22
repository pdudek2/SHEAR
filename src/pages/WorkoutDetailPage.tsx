import type { WorkoutMutationGuard } from '../shared/workoutMutation'
import { ApiRejectedError } from '../lib/authedApi'
import { useEffect, useRef, useState } from 'react'
import { useParams, useLocation, useNavigate } from 'react-router-dom'
import { mainExercise } from '../shared/workoutMoments'
import { savedBest } from '../shared/workoutHistory'
import { countsTowardVolume } from '../shared/progress'
import { acceptSetInput, weightSlip } from '../shared/setInput'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronDown,
  ChevronLeft,
  Ellipsis,
  Trash2,
  X,
} from 'lucide-react'
import BrandMark from '../components/BrandMark'
import SetProgress from '../components/workout/SetProgress'
import BottomSheet from '../components/BottomSheet'
import {
  getWorkout,
  readWorkoutMutationState,
  deleteWorkout,
  retryWorkoutMaterialization,
  updateWorkout,
  calcVolume,
  type WorkoutSummary,
} from '../lib/workoutService'
import { readWorkoutDeleteRecovery } from '../lib/workoutDeleteRecovery'
import { exercises as exerciseDb } from '../data/exercises'
import { useAuthStore } from '../store/authStore'
import { useUserExercises } from '../hooks/useUserExercises'
import type { ExerciseSource } from '../store/workoutStore'
import { toast } from 'sonner'
import ExercisePicker from '../components/ExercisePicker'
import WeightInput from '../components/workout/WeightInput'
import { selectOnRetap } from '../components/workout/sessionHelpers'
import ConfirmDialog from '../components/ConfirmDialog'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { ActionFeedback } from '../components/ActionFeedback'
import { pluralize } from '../lib/pluralize'
import { readWorkoutResult, savedWorkoutEntry } from '../lib/savedWorkoutView'
import { WorkoutDetailMobileActions } from '../components/WorkoutDetailMobileActions'
import WorkoutProjectionStatus, {
  type ProjectionRetryState,
} from '../components/workout/WorkoutProjectionStatus'
import { Bone, PageSkeleton } from '../components/ui'
import { WorkoutSteps } from '../components/WorkoutSteps'
import {
  EXERCISE_CATEGORY_LABELS,
  getEquipmentLabel,
} from '../lib/exerciseLabels'
import { getCappedWorkoutFinishedAt, hasRecordedDuration } from '../lib/sessionDuration'
import { workoutTitle } from '../lib/workoutCopy'
import { useProfileStore } from '../store/profileStore'
import { useDashboardStore } from '../store/dashboardStore'
import {
  displayWeightStringToKg,
  formatCompactVolume,
  kgToDisplayWeight,
} from '../lib/weightUnits'

const WORKOUT_LABELS = ['Push', 'Pull', 'Legs', 'Upper Body', 'Lower Body', 'Full Body', 'Back & Biceps', 'Chest & Triceps', 'Cardio', 'Crossfit', 'Mobility'] as const
const exerciseMap = new Map(exerciseDb.map((exercise) => [exercise.id, exercise]))

interface WorkoutReadState {
  uid: string | null
  workoutId: string | undefined
  status: 'loading' | 'ready' | 'error'
  workout: WorkoutSummary | null
}

interface WorkoutDeleteOperation {
  workoutId: string
  uid: string
  status: 'pending' | 'cleanup_pending' | 'unknown' | 'error'
}


function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function formatDuration(start: number, end: number): string {
  const cappedEnd = getCappedWorkoutFinishedAt(start, end)
  const minutes = Math.round((cappedEnd - start) / 60_000)
  if (minutes < 1) return '< 1 min'
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function cloneExercises(exercises: WorkoutSummary['exercises']): WorkoutSummary['exercises'] {
  return exercises.map((exercise) => ({
    ...(exercise.exerciseId !== undefined && { exerciseId: exercise.exerciseId }),
    exerciseSource: exercise.exerciseSource ?? 'global',
    name: exercise.name,
    sets: exercise.sets.map((set) => ({ weight: set.weight, reps: set.reps, ...(set.completedAt === undefined ? {} : { completedAt: set.completedAt }) })),
    ...(exercise.group === undefined ? {} : { group: exercise.group }),
  }))
}

// History state survives sign-out in the same tab, so a preview only opens for the account that wrote it.
function readWorkoutPreview(state: unknown, workoutId: string | undefined, uid: string | undefined): WorkoutSummary | null {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return null

  const { workoutPreview: preview, previewUid } = state as { workoutPreview?: WorkoutSummary; previewUid?: string }
  if (!preview || preview.id !== workoutId || !uid || previewUid !== uid) return null

  return preview
}

function parseSetDraftValue(field: 'weight' | 'reps', value: string): number {
  if (value.trim() === '') return 0

  const parsedValue = field === 'weight' ? Number.parseFloat(value) : Number.parseInt(value, 10)
  if (!Number.isFinite(parsedValue)) return 0

  return Math.max(0, parsedValue)
}

function getWorkoutEditError(exercises: WorkoutSummary['exercises']): string | null {
  if (exercises.length === 0) return 'A workout must contain at least one exercise.'
  if (exercises.some((exercise) => exercise.sets.length === 0)) {
    return 'Each exercise must contain at least one set.'
  }
  if (exercises.some((exercise) => exercise.sets.some((set) => set.reps <= 0))) {
    return 'Each set must contain at least one rep.'
  }
  return null
}

function WorkoutDetailLoadingSkeleton() {
  return (
    <PageSkeleton label="Loading workout..." className="workout-detail-page workout-detail-content">
      <Bone width="4rem" height="1rem" style={{ marginBlock: '0.875rem' }} />
      <div className="workout-detail-session-head">
        <div className="min-w-0">
          <Bone width="11rem" height="0.8rem" style={{ marginBottom: '0.75rem' }} />
          <Bone width="min(17rem, 80%)" height="2.4rem" />
        </div>
        <div className="workout-detail-desktop-actions">
          <Bone width="10rem" height="2.75rem" />
        </div>
      </div>
      <div className="workout-summary-panel workout-detail-session-facts">
        {[0, 1, 2, 3].map((fact) => (
          <div key={fact} style={{ display: 'grid', gap: '0.5rem' }}>
            <Bone width="3rem" height="0.7rem" />
            <Bone width="4rem" height="1.2rem" />
          </div>
        ))}
      </div>
      <div className="workout-exercise-list" style={{ paddingTop: '1.5rem' }}>
        <Bone width="min(14rem, 70%)" height="1.4rem" style={{ marginBottom: '1rem' }} />
        <Bone height="9rem" />
      </div>
    </PageSkeleton>
  )
}

export default function WorkoutDetailPage() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const units = useProfileStore((state) => state.profile?.units ?? 'kg')
  const previewWorkout = readWorkoutPreview(location.state, id, user?.uid)
  const [workoutResultScope, setWorkoutResultScope] = useState(() => ({
    workoutId: id,
    result: readWorkoutResult(location.state, id),
  }))
  const ownsWorkoutResult = workoutResultScope.workoutId === id
  const workoutResult = ownsWorkoutResult ? workoutResultScope.result : null
  if (!ownsWorkoutResult) {
    setWorkoutResultScope({ workoutId: id, result: readWorkoutResult(location.state, id) })
  }
  const [workoutResource, setWorkoutResource] = useState<WorkoutReadState>(() => ({
    uid: user?.uid ?? null,
    workoutId: id,
    status: 'loading',
    workout: previewWorkout,
  }))
  const [readAttempt, setReadAttempt] = useState(0)
  const ownsWorkoutResource = workoutResource.uid === (user?.uid ?? null) && workoutResource.workoutId === id
  const workout = ownsWorkoutResource ? workoutResource.workout : null
  const readStatus = ownsWorkoutResource ? workoutResource.status : 'loading'
  const {
    state: userExercisesState,
    exercises: userExercises,
    retry: retryUserExercises,
  } = useUserExercises(user?.uid ?? null)
  const [transientDeleteOperation, setTransientDeleteOperation] = useState<WorkoutDeleteOperation | null>(null)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const [projectionRetry, setProjectionRetry] = useState<ProjectionRetryState>('idle')
  const [saving, setSaving] = useState(false)
  const editBaseline = useRef<string | null>(null)
  // Each edited set's weight before the edit, by identity: sets have no ids and removing one shifts positions.
  const originalWeights = useRef(new WeakMap<object, number>())
  const confirmedSlip = useRef<string | null>(null)
  const latestSave = useRef(handleSave)
  useEffect(() => { latestSave.current = handleSave })
  const pendingEdit = useRef<{ guard: WorkoutMutationGuard; label: string | null; exercises: WorkoutSummary['exercises'] } | null>(null)
  const deleteGuard = useRef<WorkoutMutationGuard | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [showEditErrors, setShowEditErrors] = useState(false)
  const [showPicker, setShowPicker] = useState(false)
  const [editedLabel, setEditedLabel] = useState('')
  const [editedExercises, setEditedExercises] = useState<WorkoutSummary['exercises']>([])
  // What the editor opened with; leaving with anything else asks first, as the plan editor does.
  const [editOpenedWith, setEditOpenedWith] = useState<string | null>(null)
  const [openExercises, setOpenExercises] = useState<number[]>([])
  const editDirty = isEditing && editOpenedWith !== JSON.stringify({ label: editedLabel, exercises: editedExercises })
  const leaveGuard = useUnsavedChangesGuard(editDirty)
  if (!ownsWorkoutResource) {
    setWorkoutResource({ uid: user?.uid ?? null, workoutId: id, status: 'loading', workout: null })
    setIsEditing(false)
    setShowPicker(false)
    setConfirmDeleteOpen(false)
    setProjectionRetry('idle')
  }
  useEffect(() => {
    if (!workoutResult) return
    // Stamped with this page load, so after a reload the page is the plain history view
    navigate(location.pathname, { replace: true, state: savedWorkoutEntry(workoutResult) })
  }, [location.pathname, navigate, workoutResult])
  const deleteScopeRef = useRef<object | null>(null)
  useEffect(() => {
    deleteScopeRef.current = {}
    editBaseline.current = null; pendingEdit.current = null; deleteGuard.current = null
    return () => { deleteScopeRef.current = null }
  }, [user?.uid, id])
  if (transientDeleteOperation
    && (transientDeleteOperation.uid !== user?.uid || transientDeleteOperation.workoutId !== id)) {
    setTransientDeleteOperation(null)
  }
  const persistedDeleteRecovery = user?.uid ? readWorkoutDeleteRecovery(user.uid) : null
  const persistedDeleteWorkoutId = persistedDeleteRecovery?.workoutId
  const otherDeleteRecoveryId = persistedDeleteWorkoutId !== id ? persistedDeleteWorkoutId : undefined
  const deleteOperation = (transientDeleteOperation?.uid === user?.uid ? transientDeleteOperation : null)
    ?? (
      user && persistedDeleteWorkoutId && persistedDeleteWorkoutId === id
        ? { uid: user.uid, workoutId: persistedDeleteWorkoutId, status: persistedDeleteRecovery.status ?? 'cleanup_pending' as const }
        : null
    )

  useEffect(() => {
    const uid = user?.uid
    if (!id || !uid) return
    let cancelled = false
    const isCurrent = () => !cancelled && useAuthStore.getState().user?.uid === uid

    getWorkout(id)
      .then((nextWorkout) => {
        if (!isCurrent()) return
        setWorkoutResource({ uid, workoutId: id, status: 'ready', workout: nextWorkout })
        if (nextWorkout) useDashboardStore.getState().patchWorkout(uid, id, nextWorkout)
      })
      .catch(() => {
        if (!isCurrent()) return
        setWorkoutResource((current) => ({ ...current, status: 'error' }))
      })

    return () => {
      cancelled = true
    }
  }, [id, user?.uid, readAttempt])

  function retryWorkoutRead() {
    if (readStatus === 'loading') return
    setWorkoutResource((current) => ({ ...current, status: 'loading' }))
    setReadAttempt((attempt) => attempt + 1)
  }

  async function handleStartEditing() {
    if (!workout || saving || pendingEdit.current) return
    const scope = deleteScopeRef.current
    setSaving(true)
    try {
      const state = await readWorkoutMutationState(workout.id)
      if (scope !== deleteScopeRef.current) return
      if (!state.workout || !state.baseline) throw new Error('Workout is no longer available.')
      editBaseline.current = state.baseline
      const edited = cloneExercises(state.workout.exercises)
      originalWeights.current = new WeakMap(edited.flatMap((exercise) => exercise.sets.map((set) => [set, set.weight] as const)))
      confirmedSlip.current = null
      setEditedLabel(state.workout.label ?? '')
      setEditedExercises(edited)
      setEditOpenedWith(JSON.stringify({ label: state.workout.label ?? '', exercises: state.workout.exercises }))
      setShowEditErrors(false)
      setIsEditing(true)
    } catch (error) { if (scope === deleteScopeRef.current) toast.error(error instanceof Error ? error.message : 'Could not open editor.') }
    finally { if (scope === deleteScopeRef.current) setSaving(false) }
  }

  function handleCancelEditing() {
    if (!workout || pendingEdit.current) return
    editBaseline.current = null
    setEditedLabel(workout.label ?? '')
    setEditedExercises(cloneExercises(workout.exercises))
    setShowPicker(false)
    setIsEditing(false)
  }

  function handleAddExercise(exerciseId: string, name: string, source: ExerciseSource) {
    if (pendingEdit.current || saving) return
    setEditedExercises((prev) => [
      ...prev,
      { exerciseId, exerciseSource: source, name, sets: [{ weight: 0, reps: 0 }] },
    ])
    setShowPicker(false)
  }

  function handleRemoveExercise(exerciseIndex: number) {
    if (pendingEdit.current || saving) return
    setEditedExercises((prev) => prev.filter((_, index) => index !== exerciseIndex))
  }

  function handleAddSet(exerciseIndex: number) {
    if (pendingEdit.current || saving) return
    setEditedExercises((prev) => prev.map((exercise, index) =>
      index === exerciseIndex
        ? { ...exercise, sets: [...exercise.sets, { weight: 0, reps: 0 }] }
        : exercise
    ))
  }

  function handleRemoveSet(exerciseIndex: number, setIndex: number) {
    if (pendingEdit.current || saving) return
    setEditedExercises((prev) => prev.map((exercise, index) =>
      index === exerciseIndex
        ? { ...exercise, sets: exercise.sets.filter((_, innerIndex) => innerIndex !== setIndex) }
        : exercise
    ))
  }

  function handleSetChange(exerciseIndex: number, setIndex: number, field: 'weight' | 'reps', value: string) {
    if (pendingEdit.current || saving) return
    const numericValue = parseSetDraftValue(field, value)

    setEditedExercises((current) => current.map((exercise, currentExerciseIndex) => {
      if (currentExerciseIndex !== exerciseIndex) return exercise

      return {
        ...exercise,
        sets: exercise.sets.map((set, currentSetIndex) => {
          if (currentSetIndex !== setIndex) return set
          const next = field === 'weight' ? { ...set, weight: numericValue } : { ...set, reps: numericValue }
          const before = originalWeights.current.get(set)
          if (before !== undefined) originalWeights.current.set(next, before)
          return next
        }),
      }
    }))
  }

  async function handleSave() {
    if (!workout || saving || !editBaseline.current) return
    const scope = deleteScopeRef.current
    const validationError = getWorkoutEditError(editedExercises)
    if (validationError) {
      toast.error(validationError)
      setShowEditErrors(true)
      // Take the user to the first set that blocks saving.
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.workout-detail-set-editor-row input[aria-invalid="true"]')?.focus())
      return
    }
    const slip = pendingEdit.current ? null : editedExercises.flatMap((exercise) => exercise.sets)
      .map((set) => weightSlip(set.weight, originalWeights.current.get(set), units, 'Before')).find((question) => question !== null)
    const question = slip && `${slip.title} ${slip.message}`
    if (question && confirmedSlip.current !== question) {
      // "Save anyway" saves what is on screen when it is tapped, not what was there when the question appeared.
      toast(question, { id: 'save-weight-slip', action: { label: 'Save anyway', onClick: () => { confirmedSlip.current = question; void latestSave.current() } }, cancel: { label: 'Fix', onClick: () => undefined } })
      return
    }
    const nextLabel = pendingEdit.current?.label ?? (editedLabel || null)
    const nextExercises = pendingEdit.current?.exercises ?? cloneExercises(editedExercises)
    const isRetry = pendingEdit.current !== null
    pendingEdit.current ??= { guard: { baseline: editBaseline.current, operationId: crypto.randomUUID() }, label: nextLabel, exercises: nextExercises }

    setSaving(true)
    try {
      const frozen = pendingEdit.current
      let state = isRetry ? await readWorkoutMutationState(workout.id, frozen.guard.operationId) : null
      if (state && (!state.workout || state.operation?.status === 'superseded' || (!state.operation && state.baseline !== frozen.guard.baseline))) throw new ApiRejectedError('Workout changed. Cancel and reopen the editor.')
      const result = state?.operation?.status === 'complete' ? { status: 'materialized' as const } : await updateWorkout(workout.id, { label: frozen.label, exercises: frozen.exercises }, frozen.guard)
      state = await readWorkoutMutationState(workout.id, frozen.guard.operationId)
      if (scope !== deleteScopeRef.current) return
      if (!state.workout || state.operation?.status === 'superseded') throw new ApiRejectedError('Workout changed after saving. Cancel and reopen the editor.')
      pendingEdit.current = null
      editBaseline.current = null
      const saved = { ...workout, ...state.workout }
      setWorkoutResource((current) => current.uid === user?.uid && current.workoutId === id
        ? { ...current, workout: saved }
        : current)
      if (user) useDashboardStore.getState().patchWorkout(user.uid, workout.id, saved)
      setEditedLabel(nextLabel ?? '')
      setEditedExercises(cloneExercises(nextExercises))
      setShowPicker(false)
      setIsEditing(false)
      if (result.status === 'projection_pending') {
        toast.success('Workout saved. Stats will be synced.')
      }
    } catch (err: unknown) {
      if (scope !== deleteScopeRef.current) return
      if (err instanceof ApiRejectedError) pendingEdit.current = null
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[updateWorkout error]', err)
      toast.error(`Save error: ${msg}`)
    } finally {
      if (scope === deleteScopeRef.current) setSaving(false)
    }
  }

  async function runWorkoutDelete(workoutId: string) {
    if (!user) return
    const scope = deleteScopeRef.current
    const isCurrent = () => scope !== null && deleteScopeRef.current === scope
      && useAuthStore.getState().user?.uid === user.uid
    const recoveryStatus = deleteOperation?.workoutId === workoutId
      && (deleteOperation.status === 'cleanup_pending' || deleteOperation.status === 'unknown')
      ? deleteOperation.status
      : 'error'
    setTransientDeleteOperation({ uid: user.uid, workoutId, status: 'pending' })
    try {
      const result = await deleteWorkout(workoutId, deleteGuard.current ?? undefined)
      if (!isCurrent()) return
      if (result.status !== 'deleted') {
        setTransientDeleteOperation({ uid: user.uid, workoutId, status: result.status })
        return
      }
      setTransientDeleteOperation(null)
      useDashboardStore.getState().patchWorkout(user.uid, workoutId, null)
      leaveGuard.allowNextNavigation()
      navigate('/history', { replace: true })
      toast.success('Workout deleted')
    } catch (error) {
      if (!isCurrent()) return
      setTransientDeleteOperation((current) => (
        current?.workoutId === workoutId
          ? { uid: user.uid, workoutId, status: recoveryStatus }
          : current
      ))
      toast.error(error instanceof ApiRejectedError ? error.message : 'Could not delete the workout.')
    }
  }

  function doDelete() {
    if (!workout || persistedDeleteRecovery || deleteOperation?.status === 'pending') return
    void runWorkoutDelete(workout.id)
  }

  function retryWorkoutDelete() {
    if (!deleteOperation || deleteOperation.status === 'pending') return
    void runWorkoutDelete(deleteOperation.workoutId)
  }

  async function handleDelete() {
    if (persistedDeleteRecovery || deleteOperation?.status === 'pending' || pendingEdit.current || saving || !workout) return
    const scope = deleteScopeRef.current
    setSaving(true)
    try {
      const state = await readWorkoutMutationState(workout.id)
      if (scope !== deleteScopeRef.current) return
      if (!state.workout || !state.baseline) throw new Error('Workout is no longer available.')
      deleteGuard.current = { baseline: state.baseline, operationId: crypto.randomUUID() }
      setWorkoutResource(current => ({ ...current, workout: state.workout }))
      setConfirmDeleteOpen(true)
    } catch (error) { if (scope === deleteScopeRef.current) toast.error(error instanceof Error ? error.message : 'Could not check workout.') }
    finally { if (scope === deleteScopeRef.current) setSaving(false) }
  }

  async function handleProjectionRetry() {
    if (!workout || projectionRetry === 'retrying') return
    const scope = deleteScopeRef.current
    setProjectionRetry('retrying')
    try {
      await retryWorkoutMaterialization(workout.id)
      if (scope !== deleteScopeRef.current) return
      const refreshed = await getWorkout(workout.id)
      if (scope !== deleteScopeRef.current) return
      if (!refreshed?.materialized) {
        setProjectionRetry('failed')
        return
      }
      setProjectionRetry('idle')
      setWorkoutResource((current) => current.workout
        ? { ...current, workout: { ...current.workout, materialized: true } }
        : current)
    } catch {
      if (scope === deleteScopeRef.current) setProjectionRetry('failed')
    }
  }

  function handleBack() {
    if (workoutResult) {
      navigate('/dashboard', { replace: true })
      return
    }
    if (location.key !== 'default' && window.history.length > 1) {
      navigate(-1)
      return
    }
    navigate('/history')
  }

  if (!workout && !deleteOperation && readStatus === 'loading') {
    return <WorkoutDetailLoadingSkeleton />
  }

  if (!workout) {
    if (deleteOperation && deleteOperation.workoutId === id) {
      return (
        <div className="flex items-center justify-center">
          <div className="puls-panel rounded-[var(--radius-sm)] p-8 text-center">
            <ActionFeedback
              status={deleteOperation.status === 'pending' ? 'pending' : 'error'}
              message={deleteOperation.status === 'pending'
                ? 'Deleting workout…'
                : deleteOperation.status === 'cleanup_pending'
                  ? 'Workout deleted. Could not refresh stats.'
                  : 'Could not confirm workout deletion. Retry deletion.'}
              onRetry={deleteOperation.status !== 'pending' ? retryWorkoutDelete : undefined}
              className="workout-detail-delete-feedback"
            />
            <button onClick={handleBack} className="mt-4" style={{ color: 'var(--accent)' }}>
              Back
            </button>
          </div>
        </div>
      )
    }

    return (
      <div className="flex items-center justify-center">
        <div className="puls-panel rounded-[var(--radius-sm)] p-8 text-center">
          {readStatus === 'error' ? (
            <ActionFeedback
              status="error"
              message={workoutResult
                ? 'Workout saved, but its summary could not load.'
                : 'Could not load workout.'}
              onRetry={retryWorkoutRead}
              className="mb-4"
            />
          ) : (
            <p className="text-sm mb-4" style={{ color: 'var(--muted)' }}>Workout not found.</p>
          )}
          <button onClick={handleBack} style={{ color: 'var(--accent)' }}>
            {workoutResult ? 'Back to Train' : 'Back'}
          </button>
        </div>
      </div>
    )
  }

  const displayedWorkout: WorkoutSummary = isEditing
    ? { ...workout, label: editedLabel || null, exercises: editedExercises }
    : workout
  const exerciseCatalog = new Map([...exerciseDb, ...userExercises].map((exercise) => [exercise.id, exercise]))
  const progressExercise = !isEditing && workout.materialized ? mainExercise(workout) : null
  const volume = calcVolume(displayedWorkout)
  const totalSets = displayedWorkout.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0)
  const totalReps = displayedWorkout.exercises.reduce((sum, exercise) => (
    sum + exercise.sets.reduce((innerSum, set) => innerSum + set.reps, 0)
  ), 0)
  const focusEntries = Object.entries(displayedWorkout.exercises.reduce<Record<string, number>>((acc, exercise) => {
    const category = exercise.exerciseId ? exerciseCatalog.get(exercise.exerciseId)?.category : null
    if (!category) return acc
    acc[category] = (acc[category] ?? 0) + 1
    return acc
  }, {})).sort((a, b) => b[1] - a[1])
  const topFocus = focusEntries[0]
  const mobileEditGrid = 'grid-cols-[1.75rem_minmax(0,1fr)_minmax(0,1fr)_1.75rem] lg:grid-cols-[1.5rem_1fr_1fr_1fr_1.25rem]'
  const isDeleting = deleteOperation?.status === 'pending'
  const isWorkoutUnavailable = isDeleting || (deleteOperation?.status === 'cleanup_pending' || deleteOperation?.status === 'unknown')
  const deleteFeedbackId = `workout-detail-delete-feedback-${workout.id}`

  const actionButtons = isEditing ? (
    <div className="workout-detail-session-actions">
      <motion.button
        onClick={handleCancelEditing}
        disabled={saving || !!pendingEdit.current}
        className="workout-detail-action workout-detail-action-secondary disabled:opacity-40"
        whileTap={{ scale: 0.97 }}
      >
        Cancel
      </motion.button>
      <motion.button
        onClick={() => void handleSave()}
        disabled={saving}
        className="workout-detail-action workout-detail-action-primary disabled:opacity-40"
        whileTap={{ scale: 0.97 }}
      >
        {saving ? 'Saving...' : pendingEdit.current ? 'Check and retry' : 'Save'}
      </motion.button>
    </div>
  ) : (
    <div className="workout-detail-session-actions">
      <motion.button
        onClick={handleStartEditing}
        disabled={isWorkoutUnavailable || saving}
        className="workout-detail-action workout-detail-action-secondary"
        whileTap={{ scale: 0.97 }}
      >
        Edit workout
      </motion.button>
      <button
        type="button"
        ref={moreButtonRef}
        onClick={() => setMoreOpen(true)}
        disabled={isWorkoutUnavailable || saving || persistedDeleteRecovery !== null}
        aria-describedby={deleteOperation?.status === 'error' || (deleteOperation?.status === 'cleanup_pending' || deleteOperation?.status === 'unknown')
          ? deleteFeedbackId
          : undefined}
        aria-label="More workout actions"
        aria-haspopup="dialog"
        className="workout-detail-more disabled:opacity-40"
      >
        <Ellipsis size={20} aria-hidden="true" />
      </button>
    </div>
  )

  // History, Dashboard and native name a workout the same way; the main category is only a small eyebrow.
  const heroLabel = workoutTitle(displayedWorkout)
  // A labelled session already names its focus; the top muscle only helps an unlabelled one.
  const focusLabel = topFocus && !displayedWorkout.label?.trim() ? EXERCISE_CATEGORY_LABELS[topFocus[0]] : undefined
  const date = new Date(displayedWorkout.startedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  const duration = hasRecordedDuration(displayedWorkout.startedAt, displayedWorkout.finishedAt)
    ? formatDuration(displayedWorkout.startedAt, displayedWorkout.finishedAt) : null
  const origin = (location.state as { from?: string } | null)?.from
  const backLabel = origin === 'exercise' ? 'Exercise' : origin === 'train' ? 'Train' : origin === 'progress' ? 'Progress' : 'History'
  const volumeValue = kgToDisplayWeight(volume, units).toLocaleString('en-US')
  const actions = (
    <div className="workout-detail-desktop-actions" data-editing={isEditing || undefined} role="group" aria-label="Workout actions">
      {actionButtons}
    </div>
  )
  return (
    <>
      <div className="workout-detail-page workout-detail-content" data-recap={isEditing ? undefined : workoutResult ? 'complete' : 'archive'}>
        <div className="recap-bar">
          <motion.button
            onClick={handleBack}
            className="workout-detail-back"
            aria-label={workoutResult ? 'Back to Train' : undefined}
            whileTap={{ scale: 0.97 }}
          >
            {workoutResult ? <BrandMark slip /> : <><ChevronLeft size={17} aria-hidden="true" />{backLabel}</>}
          </motion.button>
          {workoutResult ? <time>{date}</time> : !isEditing && actions}
        </div>

        <header className={isEditing ? 'workout-detail-session-head' : 'recap-hero'}>
          {!isEditing && (workoutResult
            ? <h2 aria-label="Workout saved">Workout complete</h2>
            : <p>{date}{focusLabel && ` · ${focusLabel}`}</p>)}
          <div className="min-w-0">
            <h1>{heroLabel}</h1>
            {isEditing ? (
              <p className="workout-detail-session-kicker">
                {formatDate(displayedWorkout.startedAt)}{focusLabel ? ` · ${focusLabel}` : ''}
              </p>
            ) : duration && <strong>{duration}</strong>}
          </div>
          {isEditing && actions}
        </header>

        {/* A refresh over data already on screen is announced, not inserted above it. */}
        {readStatus === 'loading' && !deleteOperation && <p className="sr-only" role="status">Refreshing workout…</p>}
        {readStatus === 'error' && !deleteOperation && (
          <ActionFeedback
            status="error"
            message="Could not refresh workout. Showing the last available data."
            onRetry={retryWorkoutRead}
            className="mb-4"
          />
        )}

        {(isEditing || deleteOperation || otherDeleteRecoveryId) && <WorkoutDetailMobileActions>
          <motion.div
            className={`workout-detail-mobile-action-panel${deleteOperation || otherDeleteRecoveryId ? ' has-feedback' : ''}`}
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
          >
            {otherDeleteRecoveryId && (
              <p className="mb-3 text-sm" style={{ color: 'var(--muted)' }}>
                The previous workout deletion needs to be retried.{' '}
                <button type="button" onClick={() => navigate(`/workout/${otherDeleteRecoveryId}`)} className="underline" style={{ color: 'var(--accent)' }}>
                  Go to recovery
                </button>
              </p>
            )}
            {deleteOperation && (
              <ActionFeedback
                id={deleteFeedbackId}
                status={deleteOperation.status === 'pending' ? 'pending' : 'error'}
                message={deleteOperation.status === 'pending'
                  ? 'Deleting workout…'
                  : deleteOperation.status === 'cleanup_pending'
                    ? 'Workout deleted. Could not refresh stats.'
                    : deleteOperation.status === 'unknown'
                      ? 'Could not confirm workout deletion. Retry deletion.'
                      : 'Could not delete the workout.'}
                onRetry={deleteOperation.status !== 'pending'
                  ? retryWorkoutDelete
                  : undefined}
                onDismiss={deleteOperation.status === 'error'
                  ? () => setTransientDeleteOperation(null)
                  : undefined}
                className="workout-detail-delete-feedback"
              />
            )}
            {isEditing && (
              <div className={deleteOperation ? 'workout-detail-mobile-action-controls mt-3' : 'workout-detail-mobile-action-controls'}>
                {actionButtons}
              </div>
            )}
          </motion.div>
        </WorkoutDetailMobileActions>}

        <dl className="workout-summary-panel workout-detail-session-facts" aria-label="Workout summary">
          {isEditing && duration && (
            <div>
              <dt>Time</dt>
              <dd>{duration}</dd>
            </div>
          )}
          <div>
            <dt>{pluralize(totalSets, 'Set', 'Sets')}</dt>
            <dd>{totalSets}</dd>
          </div>
          <div>
            <dt aria-label={pluralize(totalReps, 'Rep', 'Reps')}>{pluralize(totalReps, 'Rep', 'Reps')}</dt>
            <dd>{totalReps}</dd>
          </div>
          <div>
            <dt>Volume{!isEditing && <span aria-hidden="true"> · {units}</span>}</dt>
            <dd>{isEditing ? formatCompactVolume(volume, units) : (
              <><span className="sr-only">{volumeValue} {units}</span><span aria-hidden="true">{volumeValue}</span></>
            )}</dd>
          </div>
        </dl>
        {!isEditing && <SetProgress segments={displayedWorkout.exercises.map(({ sets }) => ({ total: sets.length, done: sets.length }))} />}

        {!displayedWorkout.materialized && !isWorkoutUnavailable && (
          <WorkoutProjectionStatus
            state={projectionRetry}
            onRetry={() => void handleProjectionRetry()}
          />
        )}

        {isEditing && (
          <section className="workout-detail-label-editor">
            <label htmlFor="workout-detail-label">Session type</label>
            <select
              id="workout-detail-label"
              value={editedLabel}
              disabled={saving || !!pendingEdit.current}
              onChange={(event) => setEditedLabel(event.target.value)}
            >
              <option value="">No label</option>
              {editedLabel && !WORKOUT_LABELS.some((label) => label === editedLabel) && (
                <option value={editedLabel}>{editedLabel}</option>
              )}
              {WORKOUT_LABELS.map((label) => (
                <option key={label} value={label}>{label}</option>
              ))}
            </select>
          </section>
        )}

        <div className="workout-exercise-list">
          {displayedWorkout.exercises.map((exercise, exerciseIndex) => {
            const exerciseData = exerciseCatalog.get(exercise.exerciseId ?? '') ?? exerciseMap.get(exercise.exerciseId ?? '')
            const categoryLabel = exerciseData?.category
              ? (EXERCISE_CATEGORY_LABELS[exerciseData.category] ?? exerciseData.category)
              : null
            const equipmentLabel = exerciseData?.equipment
              ? getEquipmentLabel(exerciseData.equipment)
              : null
            const exerciseHeadingId = `workout-exercise-${exerciseIndex}`
            const best = savedBest(exercise, units, !!workoutResult)
            const exerciseOpen = openExercises.includes(exerciseIndex)
            const taxonomy = [categoryLabel, equipmentLabel].filter(Boolean).join(' · ')

            return (
              <motion.section
                key={`${exercise.exerciseSource ?? 'global'}-${exercise.exerciseId ?? exercise.name}-${exerciseIndex}`}
                className="workout-exercise-panel"
                aria-labelledby={exerciseHeadingId}
                initial={false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18 }}
              >
                {isEditing ? (
                  <header className="workout-exercise-header">
                    <div className="workout-exercise-title-row">
                      <h2 id={exerciseHeadingId}>{exercise.name}</h2>
                      <button
                        type="button"
                        onClick={() => handleRemoveExercise(exerciseIndex)}
                        className="workout-exercise-remove mobile-touch-target"
                        aria-label={`Remove exercise ${exercise.name}`}
                      >
                        Delete
                      </button>
                    </div>
                    {taxonomy && <p className="workout-exercise-taxonomy">{taxonomy}</p>}
                  </header>
                ) : (
                  <button
                    type="button"
                    className="workout-exercise-row"
                    aria-expanded={exerciseOpen}
                    onClick={() => setOpenExercises(exerciseOpen
                      ? openExercises.filter((index) => index !== exerciseIndex)
                      : [...openExercises, exerciseIndex])}
                  >
                    <span>
                      <strong id={exerciseHeadingId}>{exercise.name}</strong>
                      <small>{exercise.sets.length} {pluralize(exercise.sets.length, 'set', 'sets')}{exerciseOpen && taxonomy ? ` · ${taxonomy}` : !workoutResult && exercise.sets.length > 1 ? ' · Best set' : ''}</small>
                    </span>
                    <span className="workout-exercise-row-value tabular-nums">{best}</span>
                    <ChevronDown size={16} aria-hidden="true" />
                  </button>
                )}

                {user && exercise === progressExercise && countsTowardVolume(exercise.exerciseId, exercise.exerciseSource) && (
                  <WorkoutSteps uid={user.uid} workout={workout} units={units} expanded={exerciseOpen} />
                )}
                <div className="workout-exercise-body">
                  {!isEditing ? exerciseOpen && (
                    <table className="workout-detail-set-table" aria-label={`Sets: ${exercise.name}`}>
                      <thead>
                        <tr>
                          <th scope="col">Set</th>
                          <th scope="col">Weight {units}</th>
                          <th scope="col">Reps</th>
                          <th scope="col">Vol. {units}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {exercise.sets.map((set, setIndex) => (
                          <tr key={setIndex}>
                            <td className="workout-detail-set-index">{setIndex + 1}</td>
                            <td>{kgToDisplayWeight(set.weight, units)}</td>
                            <td>{set.reps}</td>
                            <td>{countsTowardVolume(exercise.exerciseId, exercise.exerciseSource) ? kgToDisplayWeight(set.weight * set.reps, units).toLocaleString('en-US') : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="workout-detail-set-editor">
                      <div className={`workout-detail-set-editor-head grid ${mobileEditGrid} gap-1.5`}>
                        <span>#</span>
                        <span>{units}</span>
                        <span>Reps</span>
                        <span className="hidden lg:block">Vol.</span>
                        <span aria-hidden="true" />
                      </div>

                      {exercise.sets.map((set, setIndex) => (
                        <div
                          key={setIndex}
                          className={`workout-detail-set-editor-row grid ${mobileEditGrid} gap-1.5`}
                        >
                          <span className="workout-detail-set-index">{setIndex + 1}</span>
                          <WeightInput
                            units={units}
                            value={set.weight === 0 ? '' : String(kgToDisplayWeight(set.weight, units))}
                            onValueChange={(value) => handleSetChange(
                              exerciseIndex,
                              setIndex,
                              'weight',
                              displayWeightStringToKg(value, units),
                            )}
                            placeholder="0"
                            onFocus={(event) => event.currentTarget.select()}
                            aria-label={`Weight, ${exercise.name}, set ${setIndex + 1}, ${units}`}
                          />
                          <input
                            type="number"
                            inputMode="numeric"
                            step="1"
                            min="0"
                            value={set.reps === 0 ? '' : set.reps}
                            onChange={(event) => { if (acceptSetInput(event.target.value, set.reps === 0 ? '' : String(set.reps), 'reps', units)) handleSetChange(exerciseIndex, setIndex, 'reps', event.target.value) }}
                            placeholder="0"
                            onFocus={(event) => event.currentTarget.select()}
                            {...selectOnRetap}
                            aria-invalid={showEditErrors && set.reps <= 0 ? true : undefined}
                            aria-label={`Reps, ${exercise.name}, set ${setIndex + 1}`}
                          />
                          <span className="hidden lg:block">
                            {countsTowardVolume(exercise.exerciseId, exercise.exerciseSource) ? kgToDisplayWeight(set.weight * set.reps, units).toLocaleString('en-US') : '—'}
                          </span>
                          {exercise.sets.length > 1 ? (
                            <button
                              type="button"
                              onClick={() => handleRemoveSet(exerciseIndex, setIndex)}
                              className="workout-detail-remove-set mobile-touch-target"
                              aria-label={`Remove set ${setIndex + 1}`}
                            >
                              <X size={14} aria-hidden="true" />
                            </button>
                          ) : (
                            <span aria-hidden="true" />
                          )}
                        </div>
                      ))}

                      <button
                        type="button"
                        onClick={() => handleAddSet(exerciseIndex)}
                        className="workout-detail-add-set"
                      >
                        + Set
                      </button>
                    </div>
                  )}
                </div>
              </motion.section>
            )
          })}
        </div>

        {isEditing && (
          <motion.button
            type="button"
            onClick={() => setShowPicker(true)}
            className="workout-detail-add-exercise"
            whileTap={{ scale: 0.97 }}
          >
            + Add exercise
          </motion.button>
        )}

        {workoutResult && !isEditing && (
          <button type="button" className="planner-primary-action workout-result-done" onClick={handleBack}>
            Done
          </button>
        )}
      </div>
      <ExercisePicker
        open={showPicker}
        onSelect={handleAddExercise}
        onClose={() => setShowPicker(false)}
        userExercisesState={userExercisesState}
        onRetryUserExercises={retryUserExercises}
      />

      <AnimatePresence>
        {moreOpen && (
          <BottomSheet key="workout-more" title={heroLabel} onClose={() => setMoreOpen(false)}>
            <button
              type="button"
              className="bottom-sheet-row"
              data-quiet
              disabled={isWorkoutUnavailable || saving || persistedDeleteRecovery !== null}
              onClick={() => { setMoreOpen(false); void handleDelete() }}
            >
              <span>Delete workout</span>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </BottomSheet>
        )}
      </AnimatePresence>

      {confirmDeleteOpen && (
        <ConfirmDialog
          title="Delete workout?"
          message={`“${heroLabel}” · ${formatDate(displayedWorkout.startedAt)}. This cannot be undone.`}
          confirmLabel="Delete"
          danger
          onConfirm={() => { setConfirmDeleteOpen(false); doDelete() }}
          onCancel={() => { setConfirmDeleteOpen(false); moreButtonRef.current?.focus() }}
        />
      )}

      {leaveGuard.blocked && (
        <ConfirmDialog
          title="Leave this edit?"
          message="Your changes have not been saved to the workout."
          confirmLabel="Discard changes"
          cancelLabel="Keep editing"
          danger
          onConfirm={leaveGuard.proceed}
          onCancel={leaveGuard.reset}
        />
      )}
    </>
  )
}
