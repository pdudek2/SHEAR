import { EmptyDay } from '../components/EmptyDay'
import { PlanLift } from '../components/PlanLift'
import BottomSheet from '../components/BottomSheet'
import { dayMinutes, move } from '../shared/coachPreview'
import { dayCounts } from '../shared/planOverview'
import '../plans.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ChevronLeft, Plus, ChevronDown, Pencil, ArrowUpDown, ChevronRight, Copy, Trash2, Check } from 'lucide-react'
import { toast } from 'sonner'
import { PlanText, PlanReview, type DraftExercise, type DraftDay } from '../components/PlanImportReview'
import ExercisePicker from '../components/ExercisePicker'
import ConfirmDialog from '../components/ConfirmDialog'
import CreateExerciseForm from '../components/CreateExerciseForm'
import { startExerciseInput } from '../shared/exerciseDraft'
import TemplateSaveDock, { type TemplateSaveState } from '../components/TemplateSaveDock'
import { Bone, PageSkeleton } from '../components/ui'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { useUserExercises } from '../hooks/useUserExercises'
import { useAuthStore } from '../store/authStore'
import { useProfileStore } from '../store/profileStore'
import type { ExerciseSource } from '../store/workoutStore'
import {
  clearTemplateDraft,
  readTemplateDraft,
} from '../lib/templateDraftStorage'
import { claimLandingPlan, clearLandingPlan } from '../lib/landingPlanStorage'
import {
  createTemplate,
  getTemplate,
  updateTemplate,
  type TemplateExercise,
  type WorkoutTemplate,
} from '../lib/templateService'
import { pluralize } from '../lib/pluralize'
import { ApiRejectedError } from '../lib/authedApi'
import { newPlanDayId, planDayIndex } from '../shared/planDay'
import { picksForDay, skippedPicksMessage, type ExercisePick } from '../shared/exercisePicks'
import { MAX_SESSION_EXERCISES } from '../shared/workoutLimits'
import { createUserExercise, type UserExerciseInput } from '../lib/userExercisesService'
import { type ImportedPlan } from '../shared/planImport'
import type { PlanAddition } from '../components/AddToPlanSheet'

function pastedDays(plan: ImportedPlan): DraftDay[] {
  return plan.days.map((day) => ({
    _id: crypto.randomUUID(),
    id: newPlanDayId(),
    name: day.name,
    exercises: day.rows.map((row) => ({
      _id: crypto.randomUUID(),
      exerciseId: row.exercise?.exerciseId ?? '',
      exerciseSource: row.exercise?.exerciseSource ?? 'global',
      name: row.name,
      sets: row.sets,
      targetReps: row.targetReps,
      targetWeight: row.targetWeight,
      detail: row.detail,
      check: row.check,
      ...(row.unmatched ? { unmatched: row.unmatched } : {}),
    })),
  }))
}

function emptyDay(): DraftDay {
  return {
    _id: crypto.randomUUID(),
    id: newPlanDayId(),
    // Left empty: "Day N" stays a placeholder, so typing a name does not end up as "Day 1 - Push"
    name: '',
    exercises: [],
  }
}

function serializeDraftState(name: string, days: Array<{ id?: string; name: string; exercises: DraftExercise[] }>) {
  return JSON.stringify({
    name,
    days: days.map((day) => ({
      id: day.id, name: day.name,
      exercises: day.exercises.map((exercise) => ({
        exerciseId: exercise.exerciseId,
        exerciseSource: exercise.exerciseSource,
        name: exercise.name,
        sets: exercise.sets,
        targetReps: exercise.targetReps,
        targetWeight: exercise.targetWeight,
        unmatched: Boolean(exercise.unmatched),
      })),
    })),
  })
}

function normalizeTemplateExercise(exercise: DraftExercise): TemplateExercise {
  return {
    exerciseId: exercise.exerciseId,
    exerciseSource: exercise.exerciseSource,
    name: exercise.name,
    sets: Math.max(1, Math.trunc(exercise.sets) || 1),
    targetReps: Math.max(0, Math.trunc(exercise.targetReps) || 0),
    targetWeight: Math.max(0, Number.isFinite(exercise.targetWeight) ? exercise.targetWeight : 0),
  }
}

function TemplateEditorLoadingSkeleton({ title }: { title: string }) {
  return (
    <PageSkeleton label="Loading editor...">
      <section className="planner-header template-editor-header">
        <span className="template-editor-back">
          <ChevronLeft size={16} aria-hidden="true" />
          Plans
        </span>
        <div className="template-editor-heading">
          <h1>{title}</h1>
        </div>
      </section>
      <div className="template-editor-form">
        <div className="template-editor-layout">
          <div className="template-editor-main" style={{ display: 'grid', gap: '0.75rem' }}>
            <Bone width="3rem" height="0.75rem" />
            <Bone height="2.75rem" />
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
              <Bone width="7rem" height="2.9rem" />
              <Bone width="7rem" height="2.9rem" />
            </div>
            <Bone width="5rem" height="0.75rem" style={{ marginTop: '0.75rem' }} />
            <Bone height="2.75rem" style={{ maxWidth: '22rem' }} />
            {[0, 1].map((row) => (
              <Bone key={row} height="4.5rem" style={{ marginTop: '0.5rem' }} />
            ))}
          </div>
        </div>
      </div>
    </PageSkeleton>
  )
}

// The browser keeps router state across sign-out and reload, so a pasted plan opens only for the account that pasted it.
export default function TemplateEditorPage() {
  const { user } = useAuthStore()
  const { pathname, search, state } = useLocation()
  if ((state?.pasted || state?.planText) && (!user || state.ownerUid !== user.uid)) {
    return <Navigate to={{ pathname, search }} replace state={null} />
  }
  return <TemplateEditor key={user?.uid} />
}

function TemplateEditor() {
  const { user } = useAuthStore()
  const { profile } = useProfileStore()
  const units = profile?.units ?? 'kg'
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const [pasted, setPasted] = useState(() => (!id ? (location.state as { pasted?: ImportedPlan } | null)?.pasted ?? null : null))
  // A plan started from Train goes back to Train, where its first day is ready to start.
  const [returnTo] = useState(() => (!id && (location.state as { returnTo?: unknown } | null)?.returnTo === '/dashboard' ? '/dashboard' : null))
  const [reviewedText, setReviewedText] = useState<string | null>(() =>
    !id && typeof location.state?.planText === 'string' ? location.state.planText : null)
  const [planText, setPlanText] = useState(reviewedText)
  const [editingText, setEditingText] = useState(!pasted)
  const [addition] = useState(() => (id ? (location.state as { addExercise?: PlanAddition } | null)?.addExercise ?? null : null))
  const [addedRowId, setAddedRowId] = useState<string | null>(null)
  const [initialDraft] = useState(() => (
    !id && searchParams.get('draft') === 'ai' ? readTemplateDraft() : null
  ))

  const isEdit = Boolean(id)
  const [loading, setLoading] = useState(isEdit)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [template, setTemplate] = useState<WorkoutTemplate | null>(null)
  const [editBaseline, setEditBaseline] = useState<string | null>(null)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const saveAttempt = useRef<{ payload: string; operationId: string } | null>(null)
  const [name, setName] = useState(() => pasted?.name ?? initialDraft?.name ?? '')
  const [days, setDays] = useState<DraftDay[]>(() => (
    pasted ? pastedDays(pasted) : initialDraft?.days.length
      ? initialDraft.days.map((day) => ({ ...day, _id: crypto.randomUUID(), exercises: day.exercises.map(r => ({ ...r, _id: crypto.randomUUID() })) }))
      : [emptyDay()]
  ))
  const [selectedDayId, setSelectedDayId] = useState(() => days[0]._id)
  const [panel, panelTo] = useState<'day' | 'new' | 'copy' | 'rename' | 'move' | 'delete' | number | null>(null)
  const [dayName, setDayName] = useState('')
  const dayNameRef = useRef<HTMLInputElement>(null)
  const [expanded, expand] = useState<string>()
  const [customName, setCustomName] = useState<string | null>(null)
  const [pickerDayIndex, setPickerDayIndex] = useState<number | null>(null)
  // The pasted row being resolved through the picker or the create form.
  const [resolving, setResolving] = useState<{ dayIndex: number; rowId: string; mode: 'choose' | 'create' } | null>(null)
  const {
    state: userExercisesState,
    retry: retryUserExercises,
    updateExercises,
  } = useUserExercises(user?.uid ?? null)
  const [savedSnapshot, setSavedSnapshot] = useState(() => serializeDraftState('', pasted || initialDraft ? [] : days))
  const [conflict, setConflict] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!isEdit || !id) return

    let cancelled = false

    getTemplate(id, reload > 0)
      .then((nextTemplate) => {
        if (cancelled) return
        if (!nextTemplate) {
          if (reload) { setSaveError('Plan not found.'); return }
          toast.error('Plan not found.')
          navigate('/templates', { replace: true })
          return
        }

        setTemplate(nextTemplate)
        setEditBaseline(nextTemplate.editBaseline)
        setName(nextTemplate.name)
        const loadedDays = nextTemplate.days.length
          ? nextTemplate.days.map((day) => ({ ...day, _id: crypto.randomUUID(), exercises: day.exercises.map(r => ({ ...r, _id: crypto.randomUUID() })) }))
          : [emptyDay()]

        let shownDays = loadedDays
        let selected = loadedDays[0]
        if (addition && !reload) {
          // Cleared without a navigation, which the leave guard would block; reload or Back→Forward then add nothing.
          window.history.replaceState({ ...window.history.state, usr: null }, '')
          const dayIndex = planDayIndex(nextTemplate, addition.dayId)
          const day = loadedDays[dayIndex]
          if (!day) {
            toast.error('That day is no longer in this plan.')
          } else {
            const result = picksForDay(day.exercises, [{ exerciseId: addition.exerciseId, name: addition.name, source: addition.source }], MAX_SESSION_EXERCISES)
            const skipped = skippedPicksMessage(result, MAX_SESSION_EXERCISES)
            if (skipped) toast.message(skipped)
            const added = result.added.map(({ exerciseId, name, source }) => ({ _id: crypto.randomUUID(), exerciseId, exerciseSource: source, name, sets: 4, targetReps: 8, targetWeight: 0 }))
            shownDays = loadedDays.map((item) => (item === day ? { ...item, exercises: [...item.exercises, ...added] } : item))
            selected = day
            setAddedRowId(added[0]?._id ?? null)
          }
        }

        if (reload) {
          setConflict(false)
          setSaveError(null)
          saveAttempt.current = null
          expand(undefined)
        }
        setDays(shownDays)
        setSelectedDayId(selected._id)
        setSavedSnapshot(serializeDraftState(nextTemplate.name, loadedDays))
      })
      .catch(() => {
        if (!cancelled) {
          if (reload) { setSaveError('Could not reload the plan.'); return }
          toast.error('Could not load the plan.')
          navigate('/templates', { replace: true })
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
          if (reload) setSaving(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [id, isEdit, navigate, addition, reload])

  useEffect(() => {
    if (isEdit || searchParams.get('draft') !== 'ai') return

    if (!initialDraft) {
      toast.message('AI draft not found. You can build a plan manually.')
      return
    }

    toast.success('AI-generated draft loaded.')
  }, [initialDraft, isEdit, searchParams])

  const totalExercises = useMemo(
    () => days.reduce((sum, day) => sum + day.exercises.length, 0),
    [days],
  )
  const selectedDayIndex = Math.max(0, days.findIndex((day) => day._id === selectedDayId))
  const selectedDay = days[selectedDayIndex]
  const currentSnapshot = useMemo(() => serializeDraftState(name, days), [name, days])
  const hasUnsavedChanges = !loading && (currentSnapshot !== savedSnapshot || planText !== reviewedText)
  const needsName = totalExercises > 0 && name.trim().length < 2
  const openRows = days.reduce((sum, day) => sum + day.exercises.filter((exercise) => exercise.unmatched).length, 0)
  const invalid = days.flatMap(d => d.exercises).find(row => !Number.isInteger(row.sets) || row.sets < 1 || row.sets > 20 ||
    !Number.isInteger(row.targetReps) || row.targetReps < 0 || row.targetReps > 1000 || row.targetWeight < 0 || row.targetWeight > 2000)
  const canSubmit = !invalid && name.trim().length >= 2
    && days.some((day) => day.exercises.length > 0)
    && openRows === 0
  const resolvingRow = resolving ? days[resolving.dayIndex]?.exercises.find((exercise) => exercise._id === resolving.rowId) : undefined
  const saveState: TemplateSaveState = saving
    ? 'saving'
    : saveError
      ? 'error'
      : hasUnsavedChanges
        ? 'dirty'
        : template
          ? 'persisted-clean'
          : 'new-pristine'
  const leaveGuard = useUnsavedChangesGuard(hasUnsavedChanges || saving)

  useEffect(() => {
    document.getElementById(`template-day-tab-${selectedDayId}`)?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
    })
  }, [selectedDayId])

  useEffect(() => {
    if (!loading && addedRowId) document.getElementById(`template-row-${addedRowId}`)?.scrollIntoView?.({ block: 'center' })
  }, [loading, addedRowId])

  function handleBackToTemplates() {
    navigate(returnTo ?? '/templates', { replace: Boolean(returnTo) })
  }

  function updateDay(index: number, nextDay: DraftDay) {
    setDays((prev) => prev.map((day, dayIndex) => (dayIndex === index ? nextDay : day)))
  }

  function duplicateDay() {
    if (days.length >= 14) return
    const copy = { ...emptyDay(), name: dayName.trim(),
      exercises: selectedDay.exercises.map(row => ({ ...row, _id: crypto.randomUUID() })) }
    const next = [...days]
    next.splice(selectedDayIndex + 1, 0, copy)
    setDays(next)
    setSelectedDayId(copy._id)
    panelTo(null)
  }

  function addDay() {
    if (days.length >= 14) return
    const nextDay = { ...emptyDay(), name: dayName.trim() }
    setDays((prev) => [...prev, nextDay])
    setSelectedDayId(nextDay._id)
    panelTo(null)
  }

  function removeDay(index: number) {
    if (days.length === 1) return
    const nextDays = days
      .filter((_, dayIndex) => dayIndex !== index)
      .map((day, dayIndex) => ({
        ...day,
        name: day.name.trim() || `Day ${dayIndex + 1}`,
      }))

    setDays(nextDays)
    if (days[index]?._id === selectedDayId) {
      setSelectedDayId(nextDays[Math.min(index, nextDays.length - 1)]._id)
    }
  }

  function handleDayTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    dayIndex: number,
  ) {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') nextIndex = (dayIndex + 1) % days.length
    if (event.key === 'ArrowLeft') nextIndex = (dayIndex - 1 + days.length) % days.length
    if (event.key === 'Home') nextIndex = 0
    if (event.key === 'End') nextIndex = days.length - 1
    if (nextIndex === null) return

    event.preventDefault()
    const nextDay = days[nextIndex]
    setSelectedDayId(nextDay._id)
    document.getElementById(`template-day-tab-${nextDay._id}`)?.focus()
  }

  function addExercisesToDay(dayIndex: number, picks: ExercisePick[]) {
    // Checked before the update: a state updater may run twice and must not show the toast itself.
    const result = picksForDay(days[dayIndex]?.exercises ?? [], picks, MAX_SESSION_EXERCISES)
    const { added } = result
    const skipped = skippedPicksMessage(result, MAX_SESSION_EXERCISES)
    if (skipped) toast.message(skipped)
    const rows = added.map(({ exerciseId, name, source }) => ({ _id: crypto.randomUUID(), exerciseId, exerciseSource: source, name, sets: 4, targetReps: 8, targetWeight: 0 }))
    if (rows.length) {
      setDays((prev) => prev.map((day, index) => index !== dayIndex ? day : { ...day, exercises: [...day.exercises, ...rows] }))
      setAddedRowId(rows[0]!._id)
    }
    setPickerDayIndex(null)
  }

  function resolveRow(dayIndex: number, rowId: string, exerciseId: string, exerciseName: string, source: ExerciseSource) {
    if (days[dayIndex]?.exercises.some((exercise) => exercise._id !== rowId && exercise.exerciseId === exerciseId && exercise.exerciseSource === source)) {
      toast.message('This exercise is already in this day.')
      return false
    }
    setDays((prev) => prev.map((day, index) => (index !== dayIndex ? day : {
      ...day,
      exercises: day.exercises.map((exercise) => {
        if (exercise._id !== rowId) return exercise
        if (!exercise.unmatched) {
          if (exercise.exerciseId === exerciseId && exercise.exerciseSource === source) return exercise
          return { ...exercise, exerciseId, exerciseSource: source, name: exerciseName, targetWeight: 0, check: null, detail: null }
        }
        const { unmatched, ...rest } = exercise
        return { ...rest, exerciseId, exerciseSource: source, name: exerciseName, detail: planText === null ? unmatched?.line ?? null : null }
      }),
    })))
    setResolving(null)
    return true
  }

  async function createForRow(input: UserExerciseInput) {
    if (!user || !resolving) return
    const operationUid = user.uid
    const target = resolving
    const created = await createUserExercise(operationUid, input)
    if (useAuthStore.getState().user?.uid !== operationUid) return
    updateExercises(operationUid, (current) => [created, ...current])
    resolveRow(target.dayIndex, target.rowId, created.id, created.name, 'user')
  }

  async function createFromPicker(input: UserExerciseInput) {
    const operationUid = user?.uid
    if (!operationUid) throw new Error('Sign in again to add the exercise.')
    const created = await createUserExercise(operationUid, input)
    if (useAuthStore.getState().user?.uid !== operationUid) throw new Error('Sign in again to add the exercise.')
    updateExercises(operationUid, (current) => [created, ...current])
    return created
  }

  function updateExercise(dayIndex: number, exerciseIndex: number, updater: (exercise: DraftExercise) => DraftExercise) {
    setDays((prev) => prev.map((day, index) => {
      if (index !== dayIndex) return day
      return {
        ...day,
        exercises: day.exercises.map((exercise, currentExerciseIndex) => (
          currentExerciseIndex === exerciseIndex ? { ...updater(exercise), check: null } : exercise
        )),
      }
    }))
  }

  function removeExercise(dayIndex: number, exerciseIndex: number) {
    setDays((prev) => prev.map((day, index) => {
      if (index !== dayIndex) return day
      return {
        ...day,
        exercises: day.exercises.filter((_, currentExerciseIndex) => currentExerciseIndex !== exerciseIndex),
      }
    }))
  }

  async function saveTemplate() {
    if (!user || invalid || saving || conflict || saveState === 'persisted-clean') return

    const trimmedName = name.trim()
    if (trimmedName.length < 2) {
      toast.error('Plan name must contain at least 2 characters.')
      return
    }
    // A pasted plan or a draft can bring names longer than the fields let anyone type, and the server refuses them.
    if (trimmedName.length > 120) {
      toast.error('Shorten the plan name to 120 characters.')
      return
    }
    const longDay = days.findIndex((day) => day.name.trim().length > 80)
    if (longDay >= 0) {
      toast.error(`Shorten the name of day ${longDay + 1} to 80 characters.`)
      return
    }

    if (days.every((day) => day.exercises.length === 0)) {
      toast.error('Add at least one exercise to the plan.')
      return
    }

    if (openRows > 0) {
      toast.error('Choose an exercise for every pasted line first.')
      return
    }

    setSaveError(null)
    setSaving(true)

    const payload = {
      name: trimmedName,
      days: days.map((day, index) => ({
        ...(day.id ? { id: day.id } : {}),
        name: day.name.trim() || `Day ${index + 1}`,
        exercises: day.exercises.map(normalizeTemplateExercise),
      })),
    }

    // Retrying the same content reuses the operation, so a save whose response was lost is not applied twice.
    const payloadKey = JSON.stringify(payload)
    if (saveAttempt.current?.payload !== payloadKey) {
      saveAttempt.current = { payload: payloadKey, operationId: crypto.randomUUID() }
    }
    const { operationId } = saveAttempt.current

    try {
      if (isEdit && id) {
        await updateTemplate(id, payload, editBaseline ? { operationId, baseline: editBaseline } : undefined)
        if (!mounted.current) return
        toast.success('Plan updated')
      } else {
        claimLandingPlan(user.uid)
        await createTemplate(user.uid, payload, operationId)
        clearLandingPlan(user.uid)
        // Leaving is blocked while saving, so an unmounted editor means the account changed.
        if (!mounted.current) return
        clearTemplateDraft()
        toast.success('Plan saved')
      }
      setSavedSnapshot(serializeDraftState(payload.name, payload.days))
      leaveGuard.reset()
      leaveGuard.allowNextNavigation()
      // Back must not reopen a pasted plan from its router state and save it again.
      navigate(returnTo ?? '/templates', { replace: Boolean(pasted || returnTo) })
    } catch (error) {
      setConflict(isEdit && error instanceof ApiRejectedError && error.status === 409)
      setSaveError(error instanceof ApiRejectedError ? error.message : 'Could not save the plan.')
      setSaving(false)
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void saveTemplate()
  }

  if (loading) {
    return <TemplateEditorLoadingSkeleton title={isEdit ? 'Edit plan' : 'New plan'} />
  }

  const items = selectedDay.exercises
  const title = selectedDay.name.trim() || 'Day ' + (selectedDayIndex+1)
  const moveIndex = typeof panel === 'number' ? panel : selectedDayIndex
  const summary = dayCounts(items.length, items.reduce((total,row) => total + row.sets,0))
  const minutes = dayMinutes(items, userExercisesState.status === 'success' ? userExercisesState.data : [])
  return (
    <>
      {planText !== null ? (
        editingText || !pasted ? <PlanText backLabel={returnTo ? 'Today' : 'Plans'} text={planText} setText={setPlanText}
          onRetry={userExercisesState.status === 'error' ? retryUserExercises : undefined} units={units}
          exercises={userExercisesState.status === 'success' ? userExercisesState.data : []}
          loading={userExercisesState.status === 'loading'} onBack={handleBackToTemplates}
          onReview={(text, plan) => {
            if (text !== reviewedText || !pasted) {
              const nextDays = pastedDays(plan)
              setReviewedText(text)
              setPasted(plan)
              setName(plan.name)
              setDays(nextDays)
              setSelectedDayId(nextDays[0]!._id)
              setSaveError(null)
            }
            setEditingText(false)
          }} />
          : <PlanReview days={days} selected={selectedDayIndex} units={units} name={name} skipped={pasted.skipped}
            onBack={() => setEditingText(true)} onDay={index => setSelectedDayId(days[index]!._id)}
            onMatch={(index, row) => {
              setSelectedDayId(days[index]!._id)
              setResolving({ dayIndex: index, rowId: row._id!, mode: 'choose' })
            }}
            onRename={(title, day) => {
              setName(title)
              updateDay(selectedDayIndex, { ...days[selectedDayIndex]!, name: day })
            }}
            onEdit={(index, exercise) => updateExercise(selectedDayIndex, index, () => exercise)}
            onRemove={index => removeExercise(selectedDayIndex, index)}
            onSave={() => void saveTemplate()} saving={saving} error={saveError} />
      ) : <>
      <form className="pe" onSubmit={handleSubmit}>
        <section className="pe-header">
          <h1 className="sr-only">{isEdit ? 'Edit plan' : 'New plan'}</h1>
          <button type="button" onClick={handleBackToTemplates}><ChevronLeft size={18}/>{returnTo ? 'Train' : 'Plans'}</button>
        <TemplateSaveDock
          state={saveState}
          canSubmit={canSubmit}
          hint={openRows > 0 ? `Choose ${openRows} ${pluralize(openRows, 'exercise', 'exercises')} to save` : undefined}
          errorMessage={saveError ?? undefined}
          onReload={conflict ? () => setConfirmReload(true) : undefined}
          onRetry={() => { void saveTemplate() }}
          onDismissError={() => setSaveError(null)}
        />
        </section>
        {invalid && <p role="alert">Check numbers for {invalid.name}.</p>}
        <fieldset disabled={saving}>
          <section className="pe-art">
            <label htmlFor="template-name" className="sr-only">Name</label>
              <input
                id="template-name"
                aria-describedby={needsName ? 'template-name-hint' : undefined}
                type="text"
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Name your plan"
                className="pe-title"
              /><Pencil size={14}/>
              {needsName && (
                <p id="template-name-hint" className="sr-only">
                  Enter a plan name (at least 2 characters) to save it.
                </p>
              )}
            </section>

            {pasted && pasted.skipped.length > 0 && (
              <section className="template-paste-skipped" aria-label="Lines not added">
                <p>{pasted.skipped.length} {pluralize(pasted.skipped.length, 'line was', 'lines were')} not added</p>
                <ul>
                  {pasted.skipped.map((item, index) => (
                    <li key={index}><span>{item.line}</span><small>{item.reason}</small></li>
                  ))}
                </ul>
              </section>
            )}

            <div className="pe-tabs">
              {days.length > 1 && <div
                className="pe-strip"
                role="tablist"
                aria-label="Plan days"
                aria-orientation="horizontal"
              >
                {days.map((day, dayIndex) => {
                const dayDisplayName = day.name.trim() || `Day ${dayIndex + 1}`
                const targetSets = day.exercises.reduce((sum, exercise) => sum + exercise.sets, 0)
                const dayOpen = day.exercises.filter((exercise) => exercise.unmatched).length
                const selected = day._id === selectedDayId

                return (
                  <button
                    key={day._id}
                    id={`template-day-tab-${day._id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`template-day-panel-${day._id}`}
                    aria-label={`Day ${dayIndex + 1}: ${dayDisplayName}, ${day.exercises.length} ${pluralize(day.exercises.length, 'exercise', 'exercises')}, ${targetSets} ${pluralize(targetSets, 'target set', 'target sets')}`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => selected ? panelTo('day') : setSelectedDayId(day._id)}
                    onKeyDown={(event) => handleDayTabKeyDown(event, dayIndex)}
                    className="pe-tab"
                  >
                    <span>{dayDisplayName}</span>{selected && <ChevronDown size={14}/>}
                    <small className="sr-only">
                      {dayOpen > 0 ? `${dayOpen} to choose` : <>{day.exercises.length} ex. · {targetSets}{' '}{pluralize(targetSets, 'set', 'sets')}</>}
                    </small>
                  </button>
                )
                })}
              </div>}

              {days.length === 1 && <button className="pe-tab" type="button" onClick={() => panelTo('day')} aria-label="Day options">{items.length ? 'Day options' : 'Day 1'} <ChevronDown size={14}/></button>}
              <motion.button
                type="button"
                disabled={days.length >= 14}
                onClick={() => { setDayName(''); panelTo('new') }}
                className="pe-plus"
                whileTap={{ scale: 0.97 }}
              >
                <Plus size={15} />
                {days.length >= 14 ? '14 days max' : 'Add day'}
              </motion.button>
            </div>

            {selectedDay && (
              <section
                key={selectedDay._id}
                id={`template-day-panel-${selectedDay._id}`}
                role={days.length > 1 ? 'tabpanel' : undefined}
                aria-labelledby={days.length > 1 ? `template-day-tab-${selectedDay._id}` : undefined}
                className="pe-day"
              >
                {!items.length ? <EmptyDay key={selectedDay._id} custom={userExercisesState.status === 'success' ? userExercisesState.data : []}
                  ready={userExercisesState.status === 'success'} retry={userExercisesState.status === 'error' ? retryUserExercises : undefined}
                  create={setCustomName} add={pick => addExercisesToDay(selectedDayIndex,[pick])}/> : <div className="pe-line pe-stats"><span>{summary}</span><span>{minutes} min</span></div>}
                {items.map((exercise,i) => <PlanLift key={exercise._id} row={exercise} uid={user?.uid} units={units}
                  expanded={expanded === exercise._id || !!exercise.unmatched} day={title} toggle={() => expand(expanded === exercise._id ? undefined : exercise._id)}
                  update={next => updateExercise(selectedDayIndex,i,() => next)}
                  remove={() => removeExercise(selectedDayIndex,i)} move={() => panelTo(i)} canMove={items.length > 1}
                  replace={() => setResolving({ dayIndex: selectedDayIndex, rowId: exercise._id!, mode: 'choose' })}
                  create={() => setResolving({ dayIndex: selectedDayIndex, rowId: exercise._id!, mode: 'create' })}/>)}
                <div className="template-day-actions">
                  <motion.button
                    type="button"
                    onClick={() => setPickerDayIndex(selectedDayIndex)}
                    disabled={selectedDay.exercises.length >= MAX_SESSION_EXERCISES}
                    className={`${selectedDay.exercises.length === 0 ? 'planner-primary-action' : 'planner-secondary-action'} template-day-add-exercise disabled:opacity-50`}
                    whileTap={{ scale: 0.97 }}
                  >
                    <Plus size={15} />
                    Add exercise
                  </motion.button>
                </div>
              </section>
            )}

        </fieldset>
      </form>
      {(panel === 'new' || panel === 'copy' || panel === 'rename') && <BottomSheet
        initialFocusRef={dayNameRef} title={panel === 'rename' ? 'Rename day' : panel === 'copy' ? 'Duplicate ' + title : 'New day'} onClose={() => panelTo(null)}>
        <form className="pe-line pe-create" onSubmit={e => {
          e.preventDefault()
          if (panel === 'copy') duplicateDay()
          else if (panel === 'new') addDay()
          else {
            updateDay(selectedDayIndex,{ ...selectedDay, name:dayName.trim() })
            panelTo(null)
          }
        }}>
          <input aria-label={panel === 'rename' ? 'Day name ' + (selectedDayIndex+1) : 'Day name'} ref={dayNameRef} onFocus={e => e.target.select()} maxLength={80}
            value={dayName} placeholder={'Day ' + (panel === 'rename' ? selectedDayIndex+1 : days.length+1)} onChange={event => setDayName(event.target.value)}/>
          <button className="today-primary">{panel === 'rename' ? 'Done' : panel === 'new' ? 'Add day' : 'Duplicate'}</button>
        </form>
      </BottomSheet>}
      {panel === 'day' && <BottomSheet title={days.length === 1 ? 'Day options' : 'Day ' + (selectedDayIndex+1) + ' of ' + days.length} onClose={() => panelTo(null)}>
        {(days.length > 1 || selectedDay.name.length > 80) && <button className="pe-rename" aria-label="Rename day" onClick={() => { setDayName(selectedDay.name); panelTo('rename') }}>
          {title}<Pencil size={15}/>
        </button>}
        {days.length > 1 && <button className="pe-option" onClick={() => panelTo('move')}><ArrowUpDown size={18}/>Move<ChevronRight size={16}/></button>}
        <button className="pe-option" disabled={days.length >= 14} onClick={() => { setDayName(title.slice(0,75) + ' copy'); panelTo('copy') }}>
          <Copy size={18}/>Duplicate<ChevronRight size={16}/>
        </button>
        {days.length > 1 && <button className="pe-option" onClick={() => panelTo('delete')}><Trash2 size={18}/>Remove day</button>}
      </BottomSheet>}
      {panel === 'delete' && <ConfirmDialog title="Remove day?" message={title} confirmLabel="Remove" cancelLabel="Cancel" danger
        onConfirm={() => { removeDay(selectedDayIndex); panelTo(null) }} onCancel={() => panelTo('day')}/>}
      {(panel === 'move' || typeof panel === 'number') && <BottomSheet title={panel === 'move' ? 'Move day' : 'Move exercise'} onClose={() => panelTo(null)}>
        <h3 className="pe-moving">{panel === 'move' ? title : items[panel]?.name}</h3>
        {(panel === 'move' ? days : items).map((item,i) => <div key={item._id}>
          {i === 0 && moveIndex > 0 && <p className="pe-position">Place before</p>}
          {i === moveIndex + 1 && <p className="pe-position">Place after</p>}
          <button className="pe-option" disabled={i === moveIndex} aria-label={(i+1) + ' · ' + (item.name || 'Day ' + (i+1))} onClick={() => {
            if (panel === 'move') setDays(move(days,selectedDayIndex,i))
            else updateDay(selectedDayIndex,{ ...selectedDay, exercises: move(items,panel,i) })
            panelTo(null)
          }}>
            <small>{i+1}</small>{i === moveIndex ? <>Current position<Check size={18}/></> : item.name || 'Day ' + (i+1)}
          </button>
        </div>)}
      </BottomSheet>}
      </>}

      <ExercisePicker
        open={resolving?.mode === 'choose' && Boolean(resolvingRow)}
        matchLine={planText !== null ? resolvingRow?.unmatched?.line : undefined}
        matchActions={planText !== null && resolving && resolvingRow && (
          <div className="match-actions">
            {resolvingRow.unmatched?.reason !== 'duplicate' && (
              <button type="button" onClick={() => setResolving({ ...resolving, mode: 'create' })}>Create “{resolvingRow.name}”</button>
            )}
            <button type="button" onClick={() => {
              const index = days[resolving.dayIndex]!.exercises.indexOf(resolvingRow)
              removeExercise(resolving.dayIndex, index)
              setResolving(null)
            }}>Remove line</button>
          </div>
        )}
        title={resolvingRow && !resolvingRow.unmatched ? 'Replace exercise' : planText !== null ? 'Which exercise?' : resolvingRow ? `Choose for “${resolvingRow.name}”` : undefined}
        suggestions={resolvingRow?.unmatched?.suggestions}
        userExercisesState={userExercisesState}
        onRetryUserExercises={retryUserExercises}
        onClose={() => setResolving(null)}
        onCreate={resolvingRow?.unmatched ? undefined : createFromPicker}
        onSelect={(exerciseId, exerciseName, source) => { if (resolving) resolveRow(resolving.dayIndex, resolving.rowId, exerciseId, exerciseName, source) }}
      />

      {customName !== null && <CreateExerciseForm mode="create"
        initialValue={startExerciseInput(customName)}
        onClose={() => setCustomName(null)} onSubmit={async input => {
          const created = await createFromPicker(input)
          addExercisesToDay(selectedDayIndex,[{ exerciseId:created.id, name:created.name, source:'user' }])
          setCustomName(null)
        }}/>}
      {resolving?.mode === 'create' && resolvingRow && (
        <CreateExerciseForm
          mode="create"
          initialValue={startExerciseInput(resolvingRow.name)}
          onSubmit={createForRow}
          onClose={() => setResolving(null)}
        />
      )}

      <ExercisePicker
        open={pickerDayIndex !== null}
        userExercisesState={userExercisesState}
        onRetryUserExercises={retryUserExercises}
        onClose={() => setPickerDayIndex(null)}
        onSelect={() => undefined}
        onSelectMany={(picks) => { if (pickerDayIndex !== null) addExercisesToDay(pickerDayIndex, picks) }}
        onCreate={createFromPicker}
      />

      {confirmReload && <ConfirmDialog title="Reload plan?" message="Your unsaved changes will be lost."
        confirmLabel="Reload" cancelLabel="Cancel" danger onCancel={() => setConfirmReload(false)}
        onConfirm={() => { setConfirmReload(false); setSaving(true); setReload(n => n+1) }}/>}
      {leaveGuard.blocked && (
        <ConfirmDialog
          title={saving ? 'Saving in progress' : 'Leave editor?'}
          message={saving
            ? 'Wait for saving to finish. You can then continue or retry saving.'
            : 'You have unsaved plan changes. Leaving now will discard them.'}
          confirmLabel={saving ? 'Saving…' : 'Leave without saving'}
          cancelLabel="Stay"
          danger={!saving}
          confirmDisabled={saving}
          onConfirm={leaveGuard.proceed}
          onCancel={leaveGuard.reset}
        />
      )}
    </>
  )
}
