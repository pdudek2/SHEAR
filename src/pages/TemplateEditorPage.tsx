import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ChevronLeft, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { PlanText, PlanReview, type DraftExercise, type DraftDay } from '../components/PlanImportReview'
import ExercisePicker from '../components/ExercisePicker'
import ConfirmDialog from '../components/ConfirmDialog'
import CreateExerciseForm from '../components/CreateExerciseForm'
import TemplateSaveDock, { type TemplateSaveState } from '../components/TemplateSaveDock'
import { Bone, PageSkeleton } from '../components/ui'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { useUserExercises } from '../hooks/useUserExercises'
import { useAuthStore } from '../store/authStore'
import { useProfileStore } from '../store/profileStore'
import { displayWeightStringToKg, kgToDisplayWeight } from '../lib/weightUnits'
import type { ExerciseSource } from '../store/workoutStore'
import {
  clearTemplateDraft,
  readTemplateDraft,
} from '../lib/templateDraftStorage'
import { clearLandingPlan } from '../lib/landingPlanStorage'
import {
  createTemplate,
  getTemplate,
  updateTemplate,
  type TemplateDay,
  type TemplateExercise,
  type WorkoutTemplate,
} from '../lib/templateService'
import { pluralize } from '../lib/pluralize'
import { ApiRejectedError } from '../lib/authedApi'
import { newPlanDayId, planDayIndex } from '../shared/planDay'
import { picksForDay, skippedPicksMessage, type ExercisePick } from '../shared/exercisePicks'
import { MAX_SESSION_EXERCISES } from '../shared/workoutLimits'
import { acceptSetInput } from '../shared/setInput'
import { createUserExercise, type UserExerciseInput } from '../lib/userExercisesService'
import { CHECK_HINT, unmatchedHint, type ImportedPlan } from '../shared/planImport'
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

function toPositiveInt(value: string, fallback: number) {
  if (value.trim() === '') return 0
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? Math.max(fallback, parsed) : fallback
}

function toPositiveFloat(value: string, fallback: number) {
  if (value.trim() === '') return 0
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? Math.max(fallback, parsed) : fallback
}

function serializeDraftState(name: string, days: Array<{ name: string; exercises: DraftExercise[] }>) {
  return JSON.stringify({
    name,
    days: days.map((day) => ({
      name: day.name,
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

function defaultSerializableDays(): TemplateDay[] {
  return [{ name: '', exercises: [] }]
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

export default function TemplateEditorPage() {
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
  const saveAttempt = useRef<{ payload: string; operationId: string } | null>(null)
  const [name, setName] = useState(() => pasted?.name ?? initialDraft?.name ?? '')
  const [days, setDays] = useState<DraftDay[]>(() => (
    pasted ? pastedDays(pasted) : initialDraft?.days.length
      ? initialDraft.days.map((day) => ({ ...day, _id: crypto.randomUUID() }))
      : [emptyDay()]
  ))
  const [selectedDayId, setSelectedDayId] = useState(() => days[0]._id)
  const [pickerDayIndex, setPickerDayIndex] = useState<number | null>(null)
  // The pasted row being resolved through the picker or the create form.
  const [resolving, setResolving] = useState<{ dayIndex: number; rowId: string; mode: 'choose' | 'create' } | null>(null)
  const {
    state: userExercisesState,
    retry: retryUserExercises,
    updateExercises,
  } = useUserExercises(user?.uid ?? null)
  const [savedSnapshot, setSavedSnapshot] = useState(() => serializeDraftState(
    '',
    defaultSerializableDays(),
  ))

  useEffect(() => {
    if (!isEdit || !id) return

    let cancelled = false

    getTemplate(id)
      .then((nextTemplate) => {
        if (cancelled) return
        if (!nextTemplate) {
          toast.error('Plan not found.')
          navigate('/templates', { replace: true })
          return
        }

        setTemplate(nextTemplate)
        setEditBaseline(nextTemplate.editBaseline)
        setName(nextTemplate.name)
        const loadedDays = nextTemplate.days.length
          ? nextTemplate.days.map((day) => ({ ...day, _id: crypto.randomUUID() }))
          : [emptyDay()]

        let shownDays = loadedDays
        let selected = loadedDays[0]
        if (addition) {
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

        setDays(shownDays)
        setSelectedDayId(selected._id)
        setSavedSnapshot(serializeDraftState(nextTemplate.name, loadedDays))
      })
      .catch(() => {
        if (!cancelled) {
          toast.error('Could not load the plan.')
          navigate('/templates', { replace: true })
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [id, isEdit, navigate, addition])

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
  const totalSets = days.reduce((sum, day) => sum + day.exercises.reduce((daySum, exercise) => daySum + exercise.sets, 0), 0)
  const selectedDayIndex = Math.max(0, days.findIndex((day) => day._id === selectedDayId))
  const selectedDay = days[selectedDayIndex]
  const currentSnapshot = useMemo(() => serializeDraftState(name, days), [name, days])
  const hasUnsavedChanges = !loading && (currentSnapshot !== savedSnapshot || planText !== reviewedText)
  const needsName = totalExercises > 0 && name.trim().length < 2
  const openRows = days.reduce((sum, day) => sum + day.exercises.filter((exercise) => exercise.unmatched).length, 0)
  const canSubmit = name.trim().length >= 2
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

  function addDay() {
    const nextDay = emptyDay()
    setDays((prev) => [...prev, nextDay])
    setSelectedDayId(nextDay._id)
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
        if (exercise._id !== rowId || !exercise.unmatched) return exercise
        const { unmatched, ...rest } = exercise
        return { ...rest, exerciseId, exerciseSource: source, name: exerciseName, detail: planText === null ? unmatched.line : null }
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
    if (!user || saving || saveState === 'persisted-clean') return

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
        toast.success('Plan updated')
      } else {
        await createTemplate(user.uid, payload, operationId)
        clearTemplateDraft()
        clearLandingPlan()
        toast.success('Plan saved')
      }
      setSavedSnapshot(serializeDraftState(payload.name, payload.days))
      leaveGuard.reset()
      leaveGuard.allowNextNavigation()
      // Back must not reopen a pasted plan from its router state and save it again.
      navigate(returnTo ?? '/templates', { replace: Boolean(pasted || returnTo) })
    } catch (error) {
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
      <section className="planner-header template-editor-header">
        <button
          type="button"
          onClick={handleBackToTemplates}
          className="template-editor-back"
        >
          <ChevronLeft size={16} aria-hidden="true" />
          {returnTo ? 'Train' : 'Plans'}
        </button>

        <div className="template-editor-heading">
          <h1>{isEdit ? 'Edit plan' : 'New plan'}</h1>
          <p className="template-editor-summary tabular-nums">
            {days.length} {pluralize(days.length, 'day', 'days')} · {totalExercises} {pluralize(totalExercises, 'exercise', 'exercises')} · {totalSets} {pluralize(totalSets, 'set', 'sets')}
          </p>
        </div>
      </section>

      <form onSubmit={handleSubmit} className="template-editor-form">
        <div className="template-editor-layout">
          <div className="template-editor-main">
            <section className="template-name-panel">
              <label htmlFor="template-name" className="planner-kicker">Name</label>
              <input
                id="template-name"
                aria-describedby={needsName ? 'template-name-hint' : undefined}
                type="text"
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="E.g. Upper / Lower 4 days"
                className="template-text-input w-full px-4 py-3 text-sm outline-none text-white"
              />
              {needsName && (
                <p id="template-name-hint" className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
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

            <div className="template-day-selector">
              {days.length > 1 && <div
                className="planner-template-days"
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
                    onClick={() => setSelectedDayId(day._id)}
                    onKeyDown={(event) => handleDayTabKeyDown(event, dayIndex)}
                    className="planner-day-chip"
                  >
                    <span>{dayDisplayName}</span>
                    <small>
                      {dayOpen > 0 ? `${dayOpen} to choose` : <>{day.exercises.length} ex. · {targetSets}{' '}{pluralize(targetSets, 'set', 'sets')}</>}
                    </small>
                  </button>
                )
                })}
              </div>}

              <motion.button
                type="button"
                onClick={addDay}
                className="planner-secondary-action template-selector-add-day mobile-touch-target"
                whileTap={{ scale: 0.97 }}
              >
                <Plus size={15} />
                Add day
              </motion.button>
            </div>

            {selectedDay && (
              <section
                key={selectedDay._id}
                id={`template-day-panel-${selectedDay._id}`}
                role={days.length > 1 ? 'tabpanel' : undefined}
                aria-labelledby={days.length > 1 ? `template-day-tab-${selectedDay._id}` : undefined}
                className="template-day-editor"
              >
                {(days.length > 1 || selectedDay.name.trim().length > 80) && <div className="template-day-editor-head">
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor={`template-day-name-${selectedDay._id}`}
                      className="planner-kicker"
                    >
                      Day name <span className="sr-only">{selectedDayIndex + 1}</span>
                    </label>
                    <input
                      id={`template-day-name-${selectedDay._id}`}
                      type="text"
                      maxLength={80}
                      placeholder={`Day ${selectedDayIndex + 1}`}
                      value={selectedDay.name}
                      onChange={(event) => updateDay(selectedDayIndex, {
                        ...selectedDay,
                        name: event.target.value,
                      })}
                      className="template-text-input w-full px-4 py-3 text-sm outline-none text-white"
                    />
                  </div>

                  {days.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeDay(selectedDayIndex)}
                      className="template-day-remove"
                    >
                      <Trash2 size={13} />
                      Remove day
                    </button>
                  )}
                </div>}

                <div className="template-exercise-list">
                  {selectedDay.exercises.length > 0 && (
                    <div className="template-exercise-columns" aria-hidden="true">
                      <span>Exercise</span>
                      <div>
                        <span>Sets</span>
                        <span>Reps</span>
                        <span>Weight ({units})</span>
                      </div>
                    </div>
                  )}
                  {selectedDay.exercises.map((exercise, exerciseIndex) => (
                    <div
                      key={exercise._id ?? `${selectedDay._id}-${exercise.exerciseSource}-${exercise.exerciseId}`}
                      id={exercise._id && `template-row-${exercise._id}`}
                      className="template-exercise-row"
                      data-unmatched={exercise.unmatched ? '' : undefined}
                    >
                      <div className="template-exercise-row-head">
                        <div className="min-w-0">
                          <div className="template-exercise-identity">
                            <p>{exercise.name}</p>
                            {exercise.exerciseSource === 'user' && !exercise.unmatched && (
                              <span className="template-exercise-source">mine</span>
                            )}
                          </div>
                          {exercise.unmatched ? (
                            <p className="template-exercise-detail">
                              <strong>{unmatchedHint[exercise.unmatched.reason]}</strong> {exercise.unmatched.line}
                            </p>
                          ) : exercise.check ? (
                            <p className="template-exercise-detail">
                              <strong>{CHECK_HINT}</strong> {exercise.check}
                            </p>
                          ) : exercise.detail ? (
                            <p className="template-exercise-detail">{exercise.detail}</p>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          onClick={() => removeExercise(selectedDayIndex, exerciseIndex)}
                          aria-label={`Remove exercise ${exercise.name} from day ${selectedDay.name.trim() || `Day ${selectedDayIndex + 1}`}`}
                          className="planner-icon-action planner-icon-action--danger"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </div>

                      <div className="template-exercise-inputs">
                        <label>
                          <span className="template-input-label">Sets — {exercise.name}</span>
                          <input
                            type="number"
                            aria-label={`Sets — ${exercise.name}`}
                            inputMode="numeric"
                            min={1}
                            value={exercise.sets === 0 ? '' : exercise.sets}
                            onChange={(event) => updateExercise(selectedDayIndex, exerciseIndex, (current) => ({
                              ...current,
                              sets: toPositiveInt(event.target.value, 1),
                            }))}
                            className="template-number-input px-3 py-2.5 text-sm text-white outline-none"
                          />
                          <span className="template-input-unit" aria-hidden="true">sets</span>
                        </label>

                        <label>
                          <span className="template-input-label">Target reps — {exercise.name}</span>
                          <input
                            type="number"
                            aria-label={`Target reps — ${exercise.name}`}
                            inputMode="numeric"
                            min={0}
                            value={exercise.targetReps === 0 ? '' : exercise.targetReps}
                            onChange={(event) => acceptSetInput(event.target.value, exercise.targetReps === 0 ? '' : String(exercise.targetReps), 'reps', units)
                              && updateExercise(selectedDayIndex, exerciseIndex, (current) => ({
                                ...current,
                                targetReps: toPositiveInt(event.target.value, 0),
                              }))}
                            className="template-number-input px-3 py-2.5 text-sm text-white outline-none"
                          />
                          <span className="template-input-unit" aria-hidden="true">reps</span>
                        </label>

                        <label>
                          <span className="template-input-label">Starting weight ({units}) — {exercise.name}</span>
                          <input
                            type="number"
                            aria-label={`Starting weight (${units}) — ${exercise.name}`}
                            inputMode="decimal"
                            min={0}
                            step={units === 'lbs' ? '0.1' : '0.5'}
                            placeholder="—"
                            value={exercise.targetWeight === 0 ? '' : kgToDisplayWeight(exercise.targetWeight, units)}
                            onChange={(event) => acceptSetInput(event.target.value, exercise.targetWeight === 0 ? '' : String(kgToDisplayWeight(exercise.targetWeight, units)), 'weight', units)
                              && updateExercise(selectedDayIndex, exerciseIndex, (current) => ({
                                ...current,
                                targetWeight: toPositiveFloat(displayWeightStringToKg(event.target.value, units), 0),
                              }))}
                            className="template-number-input px-3 py-2.5 text-sm text-white outline-none"
                          />
                          <span className="template-input-unit" aria-hidden="true">{units}</span>
                        </label>
                      </div>

                      {exercise.unmatched && exercise._id && (
                        <div className="template-exercise-resolve">
                          <button type="button" className="planner-secondary-action" aria-label={`Choose exercise for ${exercise.name}`} onClick={() => setResolving({ dayIndex: selectedDayIndex, rowId: exercise._id!, mode: 'choose' })}>
                            Choose exercise
                          </button>
                          {exercise.unmatched.reason !== 'duplicate' && (
                            <button type="button" className="template-exercise-create" onClick={() => setResolving({ dayIndex: selectedDayIndex, rowId: exercise._id!, mode: 'create' })}>
                              Create “{exercise.name}”
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}

                </div>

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

            <div className="template-editor-bottom-actions">
              {openRows > 0 && (
                <p className="template-editor-save-hint">Choose {openRows} {pluralize(openRows, 'exercise', 'exercises')} to save</p>
              )}
              {saveState !== 'persisted-clean' && (
                <motion.button
                  type="submit"
                  disabled={!canSubmit || saveState === 'saving' || saveState === 'error'}
                  aria-label={saveState === 'saving'
                    ? 'Saving… in the form'
                    : 'Save plan in form'}
                  className="planner-primary-action template-editor-desktop-save disabled:opacity-60"
                  whileTap={{ scale: 0.97 }}
                >
                  {saveState === 'saving'
                    ? 'Saving…'
                    : 'Save plan'}
                </motion.button>
              )}
            </div>
          </div>

        </div>

        <TemplateSaveDock
          state={saveState}
          canSubmit={canSubmit}
          hint={openRows > 0 ? `Choose ${openRows} ${pluralize(openRows, 'exercise', 'exercises')} to save` : undefined}
          errorMessage={saveError ?? undefined}
          onRetry={() => { void saveTemplate() }}
          onDismissError={() => setSaveError(null)}
        />
      </form>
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
        title={planText !== null ? 'Which exercise?' : resolvingRow ? `Choose for “${resolvingRow.name}”` : undefined}
        suggestions={resolvingRow?.unmatched?.suggestions}
        userExercisesState={userExercisesState}
        onRetryUserExercises={retryUserExercises}
        onClose={() => setResolving(null)}
        onSelect={(exerciseId, exerciseName, source) => { if (resolving) resolveRow(resolving.dayIndex, resolving.rowId, exerciseId, exerciseName, source) }}
      />

      {resolving?.mode === 'create' && resolvingRow && (
        <CreateExerciseForm
          mode="create"
          initialValue={{ name: resolvingRow.name, category: 'chest', equipment: 'barbell', muscles: [] }}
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
