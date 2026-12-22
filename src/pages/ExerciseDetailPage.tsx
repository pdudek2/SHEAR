import { useLayoutEffect, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { estimatedOneRepMax } from '../shared/workoutDisplay'
import { similarExercises } from '../shared/library'
import { ArrowLeft, ChevronRight, Pencil, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { LiftDetail } from '../components/LiftResults'
import { ResultPicker } from '../components/ResultPicker'
import { periods } from '../shared/workoutHistory'
import { catalogueLift, initialView } from '../shared/results'
import '../plans.css'
import { AddToPlanSheet } from '../components/AddToPlanSheet'
import ConfirmDialog from '../components/ConfirmDialog'
import CreateExerciseForm from '../components/CreateExerciseForm'
import { deleteUserExercise, updateUserExercise, type UserExerciseInput } from '../lib/userExercisesService'
import { exercises as globalExercises } from '../data/exercises'
import {
  getExerciseSessions,
  getExerciseRecord,
  type ExerciseSession,
  type ExerciseRecord,
} from '../lib/exerciseDetailService'
import {
  EXERCISE_CATEGORY_LABELS,
  getEquipmentLabel,
  getMuscleLabel,
} from '../lib/exerciseLabels'
import { pluralize } from '../lib/pluralize'
import { useAuthStore } from '../store/authStore'
import { useUserExercises } from '../hooks/useUserExercises'
import { ActionFeedback } from '../components/ActionFeedback'
import { Bone, Button, PageSkeleton } from '../components/ui'
import { useProfileStore } from '../store/profileStore'
import { kgToDisplayWeight } from '../lib/weightUnits'

function ExerciseDetailLoadingSkeleton() {
  return (
    <PageSkeleton label="Loading exercise..." className="exercise-detail-page">
      <section className="hero-editorial">
        <div className="flex flex-col gap-5">
          <div style={{ display: 'grid', gap: '0.55rem' }}>
            <Bone width="7rem" height="0.75rem" />
            <Bone width="12rem" height="0.75rem" />
          </div>
          <Bone width="min(18rem, 80%)" height="2.8rem" />
        </div>
        <Bone width="min(22rem, 90%)" height="0.95rem" style={{ marginTop: '1.5rem' }} />
      </section>
      <div className="space-y-5">
        <Bone height="15rem" style={{ borderRadius: 'var(--radius-xl)' }} />
      </div>
    </PageSkeleton>
  )
}

export default function ExerciseDetailPage() {
  const { source, id } = useParams<{ source: string; id: string }>()
  return <ExerciseDetail key={source + ":" + id} source={source} id={id} />
}

// The plan editor's picker shows it inside its sheet, under the sheet's own Back.
export function ExerciseDetail({ source, id, onBack }: { source?: string; id?: string; onBack?: () => void }) {
  const embedded = Boolean(onBack)
  const { user } = useAuthStore()
  const units = useProfileStore((state) => state.profile?.units ?? 'kg')
  const navigate = useNavigate()
  const exerciseSource = source === 'global' || source === 'user' ? source : null

  const globalExercise = useMemo(
    () => (exerciseSource === 'global' && id
      ? globalExercises.find((ex) => ex.id === id) ?? null
      : null),
    [exerciseSource, id],
  )
  const userCatalog = useUserExercises(
    exerciseSource === 'user' ? user?.uid ?? null : null,
  )

  const [sessions, setSessions] = useState<ExerciseSession[]>([])
  const [record, setRecord] = useState<ExerciseRecord | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [addingToPlan, setAddingToPlan] = useState(false)

  useEffect(() => {
    if (!user || !id || !exerciseSource) return
    if (exerciseSource === 'global' && !globalExercise) return

    const currentUser = user
    const exerciseId = id
    const currentSource = exerciseSource

    let cancelled = false

    async function loadExerciseDetail() {
      try {
        const [sess, rec] = await Promise.all([
          getExerciseSessions(currentUser.uid, exerciseId, currentSource, 300),
          getExerciseRecord(currentUser.uid, exerciseId, currentSource),
        ])

        if (!cancelled) {
          setSessions(sess)
          setRecord(rec)
          setLoadError(false)
        }
      } catch (error) {
        console.error('[ExerciseDetailPage] load failed', error)
        if (!cancelled) {
          setSessions([])
          setRecord(null)
          setLoadError(true)
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    void loadExerciseDetail()

    return () => {
      cancelled = true
    }
  }, [user, id, exerciseSource, globalExercise, loadAttempt])

  const restored = !embedded && window.history.state?.usr?.lift
  const [rangeDays, setRange] = useState<number>(() => restored?.days ?? 90)
  const [view, setView] = useState<typeof initialView>(() => restored?.view ?? initialView)
  const today = window.history.state?.usr?.from === 'train'
  useLayoutEffect(() => {
    if (!loading && restored?.top) window.scrollTo(0,restored.top)
  }, [loading,restored?.top])
  const goBack = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/exercises'))

  const userExercise = exerciseSource === 'user' && userCatalog.state.status === 'success'
    ? userCatalog.exercises.find((exercise) => exercise.id === id) ?? null
    : null
  const exercise = exerciseSource === 'user' ? userExercise : globalExercise
  const hasHistory = sessions.length > 0 || record !== null
  const invalidRoute = !id || !exerciseSource
  const globalMetadataMissing = exerciseSource === 'global' && !globalExercise
  const skipHistoryLoad = invalidRoute || globalMetadataMissing
  const userCatalogLoading = exerciseSource === 'user' && userCatalog.state.status === 'loading'
  const metadataConfirmedMissing = globalMetadataMissing || (
    exerciseSource === 'user'
    && userCatalog.state.status === 'success'
    && !userExercise
  )

  if ((!skipHistoryLoad && loading) || userCatalogLoading) {
    return <ExerciseDetailLoadingSkeleton />
  }

  if (!skipHistoryLoad && loadError) {
    return (
      <div className="mx-auto max-w-lg">
        <div className="surface-panel rounded-[var(--radius-xl)] p-6 text-center">
          <p className="text-lg font-semibold text-white">Could not load exercise</p>
          <p className="mt-2 text-sm leading-6" style={{ color: 'var(--muted)' }}>
            History data did not load. Check your connection and try again.
          </p>
          <Button
            type="button"
            className="mt-5 min-w-[12rem]"
            onClick={() => {
              setLoading(true)
              setLoadError(false)
              setLoadAttempt((value) => value + 1)
            }}
          >
            Try again
          </Button>
        </div>
      </div>
    )
  }

  if (invalidRoute || (metadataConfirmedMissing && !hasHistory)) {
    return (
      <div className="mx-auto max-w-lg">
        <div className="surface-panel rounded-[var(--radius-xl)] p-6 text-center sm:p-8">
          <p className="eyebrow">Exercise library</p>
          <h1 className="section-title mt-2">Exercise not found</h1>
          <p className="mx-auto mt-3 max-w-sm text-sm leading-6" style={{ color: 'var(--muted)' }}>
            This link is outdated or the exercise has been deleted.
          </p>
          <Button type="button" className="mt-5 min-w-[12rem]" onClick={() => (onBack ? onBack() : navigate('/exercises'))}>
            Back to library
          </Button>
        </div>
      </div>
    )
  }

  const categoryLabel = exercise?.category
    ? EXERCISE_CATEGORY_LABELS[exercise.category] ?? exercise.category
    : null
  const taxonomy = Array.from(new Set([
    categoryLabel,
    exercise?.equipment ? getEquipmentLabel(exercise.equipment) : null,
    exerciseSource === 'user' ? 'Custom' : null,
  ].filter((label): label is string => Boolean(label))))
  const muscleLabels = Array.from(new Set(
    (exercise?.muscles ?? [])
      .map(getMuscleLabel)
      .filter((label) => label !== categoryLabel),
  ))
  const allTimeSessions = Math.max(record?.totalSessions ?? 0, sessions.length)
  const historyLine = [
    `${allTimeSessions} ${pluralize(allTimeSessions, 'session', 'sessions')} total`,
    record && record.maxWeight <= 0 ? `best ${record.maxReps} reps` : null,
    record && record.maxWeight > 0 ? `best ${kgToDisplayWeight(record.maxWeight, units)} ${units} × ${record.maxReps}` : null,
    record && record.maxWeight > 0 ? `est. max ${kgToDisplayWeight(estimatedOneRepMax(record.maxWeight, record.maxReps), units)} ${units}` : null,
  ].filter(Boolean).join(' · ')

  const name = exercise?.name ?? record?.exerciseName ?? id!
  const row = catalogueLift(id!, exerciseSource!, name, exercise, sessions, rangeDays)
  const related = !embedded && !hasHistory && exercise ? similarExercises(exercise, exerciseSource!) : []
  const range = <ResultPicker title="Date range" options={periods} value={String(rangeDays)} onChange={value => {
    setRange(Number(value)); setView(current => ({ ...current,open:null }))
  }}/>
  return (
    <div className={embedded ? 'lib-detail lib-embedded' : 'lib-detail'}>
      {!embedded && <header className="pe-line">
        <button aria-label="Back" onClick={goBack}><ArrowLeft size={20}/> {today ? 'Today' : 'Library'}</button>
        {userExercise && <button aria-label="Edit exercise" onClick={() => setEditing(true)}><Pencil size={16}/> Edit</button>}
      </header>}
      {exerciseSource === 'user' && userCatalog.state.status === 'error' && <ActionFeedback
        status="error" message="Could not load this exercise name and category. History and records are still available." onRetry={userCatalog.retry}/>}
      {row ? <LiftDetail row={row} range={range} units={units} view={view} update={patch => setView(current => ({ ...current,...patch }))}
        workout={embedded ? undefined : workoutId => {
          const state = window.history.state
          window.history.replaceState({ ...state, usr: { ...state?.usr, lift: { days: rangeDays,view,top:window.scrollY } } }, '')
          navigate('/workout/' + workoutId, { state: { from: 'exercise' } })
        }}/> : <div className="lift-detail">
          <h1>{name}</h1><p>{[...taxonomy,...muscleLabels].join(' · ')}</p>
          {sessions.length > 0 && range}
          <h2 className="lib-empty">{sessions.length ? 'No sessions in this period' : record ? 'No sessions available' : 'No history yet'}</h2>
          {related.length > 0 && <>
            <h2 className="lib-empty">Similar exercises</h2>
            {related.map(item => <article className="lib-item" key={item.id}>
              <button onClick={() => navigate('/exercises/global/' + item.id, { replace:true, state:window.history.state?.usr })}>
                <span><strong>{item.name}</strong><small>{EXERCISE_CATEGORY_LABELS[item.category]} · {getEquipmentLabel(item.equipment)}</small></span><ChevronRight size={16}/>
              </button>
            </article>)}
          </> }
        </div>}
      {hasHistory && <p className="lib-record">{historyLine}</p>}
      {!embedded && exercise && <footer><button className="today-primary" onClick={() => setAddingToPlan(true)}><Plus size={19}/> Add to plan</button></footer>}

      {addingToPlan && user && exercise && exerciseSource && (
        <AddToPlanSheet uid={user.uid} exercise={{ exerciseId: exercise.id, name: exercise.name, source: exerciseSource }} onClose={() => setAddingToPlan(false)} />
      )}

      {editing && userExercise && (
        <CreateExerciseForm
          mode="edit"
          initialValue={{ name: userExercise.name, category: userExercise.category, equipment: userExercise.equipment, muscles: userExercise.muscles }}
          onSubmit={async (input: UserExerciseInput) => {
            if (!user) return
            await updateUserExercise(userExercise.id, input)
            userCatalog.updateExercises(user.uid, (current) => current.map((item) => (item.id === userExercise.id ? { ...item, ...input } : item)))
            setEditing(false)
            toast.success('Exercise updated!')
          }}
          onDelete={() => { setEditing(false); setConfirmDelete(true) }}
          onClose={() => setEditing(false)}
        />
      )}

      {confirmDelete && userExercise && (
        <ConfirmDialog
          message={`Delete exercise "${userExercise.name}"? It will no longer be available in your exercise library.`}
          confirmLabel="Delete"
          danger
          onConfirm={() => {
            setConfirmDelete(false)
            void deleteUserExercise(userExercise.id).then(() => {
              if (user) userCatalog.updateExercises(user.uid, (current) => current.filter((item) => item.id !== userExercise.id))
              toast.success('Exercise deleted!')
              navigate('/exercises', { replace: true })
            }, () => toast.error('Could not delete exercise.'))
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </div>
  )
}
