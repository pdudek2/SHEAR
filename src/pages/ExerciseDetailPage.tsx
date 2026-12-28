import { useLayoutEffect, useEffect, useMemo, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { useNavigate, useParams } from 'react-router-dom'
import { similarExercises } from '../shared/library'
import { ArrowLeft, ChevronRight, Pencil, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { LiftDetail } from '../components/LiftResults'
import { ResultPicker } from '../components/ResultPicker'
import { periods } from '../shared/workoutHistory'
import { catalogueHistory, catalogueLift, initialView, measureSet } from '../shared/results'
import { CATALOGUE_SESSION_LIMIT } from '../shared/progress'
import { isAssistedExercise } from '../shared/assistance'
import { pluralize } from '../lib/pluralize'
import '../plans.css'
import { AddToPlanSheet } from '../components/AddToPlanSheet'
import ConfirmDialog from '../components/ConfirmDialog'
import CreateExerciseForm from '../components/CreateExerciseForm'
import { deleteUserExercise, updateUserExercise, type UserExerciseInput } from '../lib/userExercisesService'
import { exercises as globalExercises } from '../data/exercises'
import {
  readExerciseSessions,
  readExerciseRecord,
  type ExerciseSession,
  type ExerciseRecord,
} from '../lib/exerciseDetailService'
import {
  EXERCISE_CATEGORY_LABELS,
  getEquipmentLabel,
  getMuscleLabel,
} from '../lib/exerciseLabels'
import { useAuthStore } from '../store/authStore'
import { useUserExercises } from '../hooks/useUserExercises'
import { ActionFeedback } from '../components/ActionFeedback'
import { Bone, Button, PageSkeleton } from '../components/ui'
import { useProfileStore } from '../store/profileStore'

type HistoryPart<T> = { data: T | undefined; issue: 'cached' | 'failed' | null }

function historyPart<T>(result: PromiseSettledResult<{ data: T; fromCache: boolean }>, previous?: T): HistoryPart<T> {
  if (result.status === 'rejected') return { data: previous, issue: 'failed' }
  if (result.value.fromCache) return { data: previous ?? result.value.data, issue: 'cached' }
  return { data: result.value.data, issue: null }
}

function ExerciseDetailBodySkeleton() {
  return (
    <PageSkeleton label="Loading exercise..." className="lift-detail-loading">
      <Bone width="min(14rem, 55%)" height="1.25rem" />
      <Bone height="14rem" style={{ borderRadius: 'var(--radius-xl)' }} />
    </PageSkeleton>
  )
}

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
  return <ExerciseDetail source={source} id={id} />
}

type ExerciseDetailProps = { source?: string; id?: string; onBack?: () => void }

// The plan editor's picker shows it inside its sheet, under the sheet's own Back.
export function ExerciseDetail(props: ExerciseDetailProps) {
  const uid = useAuthStore().user?.uid
  const scope = JSON.stringify([uid, props.source, props.id])
  return <ExerciseDetailContent key={scope} {...props} uid={uid} />
}

function ExerciseDetailContent({ source, id, onBack, uid }: ExerciseDetailProps & { uid?: string }) {
  const embedded = Boolean(onBack)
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
    exerciseSource === 'user' ? uid ?? null : null,
  )

  const [history, setHistory] = useState<{
    sessions: HistoryPart<ExerciseSession[]>
    record: HistoryPart<ExerciseRecord | null>
  }>()
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [addingToPlan, setAddingToPlan] = useState(false)

  useEffect(() => {
    if (!loading || !uid || !id || !exerciseSource) return
    if (exerciseSource === 'global' && !globalExercise) return

    let cancelled = false
    void Promise.allSettled([
      readExerciseSessions(uid, id, exerciseSource, CATALOGUE_SESSION_LIMIT),
      readExerciseRecord(uid, id, exerciseSource),
    ]).then(([sessions, record]) => {
      if (cancelled) return
      setHistory(previous => ({
        sessions: historyPart(sessions, previous?.sessions.data?.length ? previous.sessions.data : undefined),
        record: historyPart(record, previous?.record.data),
      }))
      setLoading(false)
    })

    return () => {
      cancelled = true
    }
  }, [uid, id, exerciseSource, globalExercise, loading])

  const sessions = history?.sessions.data ?? []
  const record = history?.record.data ?? null
  const sessionsIssue = history?.sessions.issue
  const recordIssue = history?.record.issue
  const historyIssue = sessionsIssue || recordIssue
  const hasHistory = sessions.length > 0 || record !== null
  const initialLoading = loading && !hasHistory
  const saved = !embedded && window.history.state?.usr?.lift
  const restored = saved?.uid === uid && saved?.source === source && saved?.id === id ? saved : null
  const [rangeDays, setRange] = useState<number>(() => restored?.days ?? 90)
  const [view, setView] = useState<typeof initialView>(() => restored?.view ?? initialView)
  const today = window.history.state?.usr?.from === 'train'
  useLayoutEffect(() => {
    if (!initialLoading && restored?.top) window.scrollTo(0,restored.top)
  }, [initialLoading,restored?.top])
  const goBack = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/exercises'))

  const userExercise = exerciseSource === 'user' && userCatalog.state.status === 'success'
    ? userCatalog.exercises.find((exercise) => exercise.id === id) ?? null
    : null
  const exercise = exerciseSource === 'user' ? userExercise : globalExercise
  const invalidRoute = !id || !exerciseSource
  const globalMetadataMissing = exerciseSource === 'global' && !globalExercise
  const skipHistoryLoad = invalidRoute || globalMetadataMissing
  const userCatalogLoading = exerciseSource === 'user' && userCatalog.state.status === 'loading'
  const metadataError = exerciseSource === 'user' && userCatalog.state.status === 'error'
  const metadataConfirmedMissing = globalMetadataMissing || (
    exerciseSource === 'user'
    && userCatalog.state.status === 'success'
    && !userExercise
  )

  function retry() {
    if (historyIssue) setLoading(true)
    if (metadataError) userCatalog.retry()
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
  const subtitle = [...taxonomy, ...muscleLabels].join(' · ')

  const back = <button aria-label="Back" onClick={goBack}><ArrowLeft size={20}/> {today ? 'Today' : 'Library'}</button>
  const detailClass = embedded ? 'lib-detail lib-embedded' : 'lib-detail'
  const pending = (!skipHistoryLoad && initialLoading) || (userCatalogLoading && !hasHistory)
  if (pending || (!skipHistoryLoad && !hasHistory && historyIssue)) {
    return (
      <div className={detailClass}>
        {!embedded && <header className="pe-line">{back}</header>}
        {pending ? (
          exercise ? (
            <div className="lift-detail">
              <h1>{exercise.name}</h1>
              <p>{subtitle}</p>
              <ExerciseDetailBodySkeleton />
            </div>
          ) : <ExerciseDetailLoadingSkeleton />
        ) : (
          <div className="surface-panel mx-auto max-w-lg rounded-[var(--radius-xl)] p-6 text-center">
            <p className="text-lg font-semibold text-white">Could not load exercise</p>
            <p className="mt-2 text-sm leading-6" style={{ color: 'var(--muted)' }}>
              History data did not load. Check your connection and try again.
            </p>
            <Button type="button" className="mt-5 min-w-[12rem]" onClick={retry}>
              Try again
            </Button>
          </div>
        )}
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

  const issues: string[] = []
  if (sessionsIssue === 'cached') issues.push(recordIssue === 'cached'
    ? 'Showing sessions and the record saved on this device. Some sessions may be missing.'
    : 'Showing sessions saved on this device. Some may be missing.')
  else if (recordIssue === 'cached') issues.push('Showing the record saved on this device.')
  if (sessionsIssue === 'failed') issues.push(sessions.length ? 'Could not refresh sessions.' : 'Could not load sessions.')
  if (recordIssue === 'failed') issues.push(record ? 'Could not refresh your record.' : 'Could not load your record.')
  if (metadataError) issues.push(historyIssue
    ? 'Could not load this exercise name and category.'
    : 'Could not load this exercise name and category. History and records are still available.')

  let historyLine = null
  if (record && recordIssue) {
    historyLine = `Last saved · ${record.totalSessions} ${pluralize(record.totalSessions, 'session', 'sessions')}`
    if (!isAssistedExercise(id, exerciseSource)) {
      historyLine += ' · best ' + measureSet({ weight: record.maxWeight, reps: record.maxReps }, units, false)
    }
  } else if (record || (!historyIssue && sessions.length > 0)) {
    historyLine = catalogueHistory(id!, exerciseSource!, sessionsIssue ? [] : sessions, record, units)
  }
  const name = exercise?.name || record?.exerciseName.trim() || sessions.find(s => s.exerciseName)?.exerciseName || id!
  const row = catalogueLift(id!, exerciseSource!, name, exercise, sessions, rangeDays, historyIssue ? null : record)
  const related = !embedded && !hasHistory && exercise ? similarExercises(exercise, exerciseSource!) : []
  const range = <ResultPicker title="Date range" options={periods} value={String(rangeDays)} onChange={value => {
    setRange(Number(value)); setView(current => ({ ...current,open:null }))
  }}/>
  return (
    <div className={detailClass}>
      {!embedded && <header className="pe-line">
        {back}
        {userExercise && <button aria-label="Edit exercise" onClick={() => setEditing(true)}><Pencil size={16}/> Edit</button>}
      </header>}
      {issues.length > 0 && <ActionFeedback className={embedded ? undefined : 'mx-5'}
        status={loading ? 'pending' : 'error'} message={loading ? 'Refreshing history…' : issues.join(' ')} onRetry={retry}/>}
      {row ? <LiftDetail row={row} range={range} units={units} view={view} update={patch => setView(current => ({ ...current,...patch }))}
        workout={embedded ? undefined : workoutId => {
          const state = window.history.state
          window.history.replaceState({ ...state, usr: { ...state?.usr, lift: { uid,source,id,days: rangeDays,view,top:window.scrollY } } }, '')
          navigate('/workout/' + workoutId, { state: { from: 'exercise' } })
        }}/> : <div className="lift-detail">
          <h1>{name}</h1><p>{subtitle}</p>
          {sessions.length > 0 && range}
          {sessionsIssue && sessions.length > 0 && <h2 className="lib-empty">Saved sessions fall outside this period</h2>}
          {!sessionsIssue && <h2 className="lib-empty">{sessions.length ? 'No sessions in this period' : record ? 'No sessions available' : 'No history yet'}</h2>}
          {related.length > 0 && <>
            <h2 className="lib-empty">Similar exercises</h2>
            {related.map(item => <article className="lib-item" key={item.id}>
              <button onClick={() => navigate('/exercises/global/' + item.id, { replace:true, state:window.history.state?.usr })}>
                <span><strong>{item.name}</strong><small>{EXERCISE_CATEGORY_LABELS[item.category]} · {getEquipmentLabel(item.equipment)}</small></span><ChevronRight size={16}/>
              </button>
            </article>)}
          </> }
        </div>}
      {historyLine && <p className="lib-record">{historyLine}</p>}
      {!embedded && exercise && <footer><button className="today-primary" onClick={() => setAddingToPlan(true)}><Plus size={19}/> Add to plan</button></footer>}

      <AnimatePresence>
        {addingToPlan && uid && exercise && exerciseSource && (
          <AddToPlanSheet uid={uid} exercise={{ exerciseId: exercise.id, name: exercise.name, source: exerciseSource }} onClose={() => setAddingToPlan(false)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {editing && userExercise && (
          <CreateExerciseForm
            mode="edit"
            initialValue={{ name: userExercise.name, category: userExercise.category, equipment: userExercise.equipment, muscles: userExercise.muscles }}
            onSubmit={async (input: UserExerciseInput) => {
              if (!uid) return
              await updateUserExercise(userExercise.id, input)
              userCatalog.updateExercises(uid, (current) => current.map((item) => (item.id === userExercise.id ? { ...item, ...input } : item)))
              setEditing(false)
              toast.success('Exercise updated!')
            }}
            onDelete={() => { setEditing(false); setConfirmDelete(true) }}
            onClose={() => setEditing(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {confirmDelete && userExercise && (
          <ConfirmDialog
            message={`Delete exercise "${userExercise.name}"? It will no longer be available in your exercise library.`}
            confirmLabel="Delete"
            danger
            onConfirm={() => {
              setConfirmDelete(false)
              void deleteUserExercise(userExercise.id).then(() => {
                if (uid) userCatalog.updateExercises(uid, (current) => current.filter((item) => item.id !== userExercise.id))
                toast.success('Exercise deleted!')
                navigate('/exercises', { replace: true })
              }, () => toast.error('Could not delete exercise.'))
            }}
            onCancel={() => setConfirmDelete(false)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
