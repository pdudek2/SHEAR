import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { estimatedOneRepMax } from '../shared/workoutDisplay'
import { motion } from 'framer-motion'
import { ChevronDown, ChevronLeft, Pencil, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { ExerciseTrendChart } from '../components/ExerciseTrendChart'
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
  EXERCISE_CATEGORY_COLORS,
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
import { formatCompactVolume, kgToDisplayWeight } from '../lib/weightUnits'

function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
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

// The plan editor's picker shows it inside its sheet, where Back returns to the list.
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

  const recentSessions = sessions.slice(0, 10)
  const goBack = () => {
    if (onBack) onBack()
    else if (window.history.state?.idx > 0) navigate(-1)
    else navigate('/exercises')
  }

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

  const accent = EXERCISE_CATEGORY_COLORS[exercise?.category ?? ''] ?? 'var(--accent)'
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
    recentSessions.length > 0 && allTimeSessions > recentSessions.length ? `${recentSessions.length} most recent below` : null,
    record && record.maxWeight <= 0 ? `best ${record.maxReps} reps` : null,
    record && record.maxWeight > 0 ? `best ${kgToDisplayWeight(record.maxWeight, units)} ${units} × ${record.maxReps}` : null,
    record && record.maxWeight > 0 ? `est. max ${kgToDisplayWeight(estimatedOneRepMax(record.maxWeight, record.maxReps), units)} ${units}` : null,
  ].filter(Boolean).join(' · ')

  return (
    <div className="exercise-detail-page">
      <section className="hero-editorial">
        <motion.div
          className="flex flex-col gap-5"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
        >
          {exerciseSource === 'user' && userCatalog.state.status === 'error' && (
            <ActionFeedback
              status="error"
              message="Could not load this exercise name and category. History and records are still available."
              onRetry={userCatalog.retry}
            />
          )}

          <button type="button" className="template-editor-back" onClick={goBack}>
            <ChevronLeft size={16} aria-hidden="true" />
            Back
          </button>

          <div className="exercise-detail-title-row">
            <h1 className="hero-editorial-name">{exercise?.name ?? record?.exerciseName ?? id}</h1>
            {!embedded && userExercise && (
              <button type="button" className="planner-icon-action" aria-label="Edit exercise" onClick={() => setEditing(true)}>
                <Pencil size={15} />
              </button>
            )}
          </div>

          {(taxonomy.length > 0 || muscleLabels.length > 0) && (
            <div className="exercise-detail-classification">
              {taxonomy.length > 0 && <p>{taxonomy.join(' · ')}</p>}
              {muscleLabels.length > 0 && (
                <p className="exercise-detail-muscles">
                  <span className="sr-only">Also works </span>
                  {muscleLabels.map((label, index) => (index === 0 ? label : label.toLowerCase())).join(', ')}
                </p>
              )}
            </div>
          )}

          <p className="hero-editorial-sub">
            {allTimeSessions > 0
              ? historyLine
              : 'No history yet. Add this exercise to a session to start tracking progress.'}
          </p>

          {!embedded && user && exercise && (
            <button type="button" className="planner-secondary-action exercise-detail-add" onClick={() => setAddingToPlan(true)}>
              <Plus size={16} strokeWidth={2.5} aria-hidden="true" />
              Add to plan
            </button>
          )}
        </motion.div>
      </section>

      <div className="space-y-5">

          {sessions.length > 0 && <ExerciseTrendChart sessions={sessions} units={units} />}

          {/* Recent sessions */}
          {recentSessions.length > 0 && (
            <section className="exercise-detail-panel exercise-detail-history">
              <div className="mb-4">
                <h2 className="section-title">Recent workouts</h2>
              </div>

              <div className="exercise-detail-session-list">
                {recentSessions.map((session) => (
                  <details
                    key={session.id}
                    className="exercise-detail-session-row"
                  >
                    <summary className="exercise-detail-session-summary">
                      <div className="exercise-detail-session-head">
                        <div>
                          <p className="text-sm font-semibold text-white">{formatDate(session.startedAt)}</p>
                          {session.label && (
                            <p className="mt-0.5 text-xs" style={{ color: 'var(--muted)' }}>{session.label}</p>
                          )}
                        </div>
                        <div className="exercise-detail-session-volume">
                          <p className="text-sm font-bold text-white tabular-nums">{session.totalVolume > 0 ? formatCompactVolume(session.totalVolume, units) : `${session.totalReps} reps`}</p>
                          <span className="exercise-detail-session-toggle" aria-hidden="true">
                            Details
                            <ChevronDown className="exercise-detail-session-chevron" size={16} />
                          </span>
                        </div>
                      </div>
                      <div className="exercise-detail-session-metrics">
                        <span><strong>{session.totalSets}</strong> {pluralize(session.totalSets, 'set', 'sets')}</span>
                        <span><strong>{session.totalReps}</strong> reps</span>
                        {session.bestSetWeight > 0 && (
                          <span>
                            top <strong style={{ color: accent }}>{kgToDisplayWeight(session.bestSetWeight, units)} {units}</strong>
                          </span>
                        )}
                      </div>
                    </summary>

                    {session.sets.length > 0 && (
                      <div className="exercise-detail-set-list">
                        <span className="stat-meta">Sets</span>
                        <div>
                          {session.sets.map((set, i) => (
                            <span
                              key={i}
                              className="text-xs tabular-nums"
                            >
                              {set.weight > 0 ? `${kgToDisplayWeight(set.weight, units)} ${units} × ${set.reps}` : `${set.reps} reps`}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </details>
                ))}
              </div>
            </section>
          )}

      </div>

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
