import { libraryRows, libraryTabs, type LibraryTab } from '../shared/library'
import { usePlanTarget } from '../hooks/usePlanTarget'
import { getTemplates, type WorkoutTemplate } from '../lib/templateService'
import BottomSheet from '../components/BottomSheet'
import '../plans.css'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ChevronRight, Pencil, Plus, Search, SlidersHorizontal, X } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'
import { exercises, type Category, type Equipment, type Exercise } from '../data/exercises'
import {
  createUserExercise,
  deleteUserExercise,
  updateUserExercise,
  type UserExerciseInput,
} from '../lib/userExercisesService'
import { useUserExercises } from '../hooks/useUserExercises'
import ConfirmDialog from '../components/ConfirmDialog'
import CreateExerciseForm from '../components/CreateExerciseForm'
import { CATEGORIES, CATEGORY_LABELS, EQUIPMENT_LABELS, EQUIPMENT_OPTIONS } from '../lib/exerciseFormOptions'
import { listenForUserScrollCancel } from '../lib/scrollCancel'
import { TrainSubNav } from '../components/TrainSubNav'

interface ChipRowProps<T extends string> {
  label: string
  options: T[]
  labels: Record<T, string>
  active: T
  onSelect: (v: T) => void
}

function ChipRow<T extends string>({ label, options, labels, active, onSelect }: ChipRowProps<T>) {
  return (
    <div className="exercise-chip-row" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => onSelect(option)}
          className="filter-chip"
          aria-pressed={active === option}
        >
          {labels[option]}
        </button>
      ))}
    </div>
  )
}

function historyVisitKey(): string | undefined {
  const state = window.history.state as { key?: unknown; usr?: { visitKey?: unknown } } | null
  if (typeof state?.usr?.visitKey === 'string') return state.usr.visitKey
  return typeof state?.key === 'string' ? state.key : undefined
}

export default function ExercisesPage() {
  const { user } = useAuthStore()
  const navigate = useNavigate()
  const [saved] = useState(() => {
    const previous = useDashboardStore.getState().libraryState
    const key = historyVisitKey()
    return previous && key && previous.uid === user?.uid && previous.key === key ? previous : null
  })
  const [query, setQuery] = useState(saved?.query ?? '')
  const [tab, switchTab] = useState<LibraryTab>(saved?.tab ?? 'All')
  const [plans, setPlans] = useState<WorkoutTemplate[] | null | undefined>(() => {
    const cached = useDashboardStore.getState().plans
    return user && cached && cached.uid === user.uid ? cached.templates : undefined
  })
  const [attempt, retry] = useState(0)
  const { target, history } = usePlanTarget(user?.uid, plans ?? [], attempt)
  const plan = plans?.find(t => t.id === target?.templateId)
  useEffect(() => {
    if (!user) return
    let current = true
    const plansEpoch = useDashboardStore.getState().plansEpoch
    void getTemplates(user.uid)
      .then((data) => {
        if (!current) return
        setPlans(data)
        useDashboardStore.getState().setPlans(user.uid, data, plansEpoch)
      })
      .catch(() => { if (current) setPlans(null) })
    return () => { current = false }
  }, [user, attempt])
  const [category, setCategory] = useState<Category | 'all'>(saved?.category ?? 'all')
  const [equipment, setEquipment] = useState<Equipment | 'all'>(saved?.equipment ?? 'all')
  const [filtersExpanded, setFiltersExpanded] = useState(false)
  const {
    state: userExercisesState,
    exercises: userExercises,
    retry: handleRetryUserExercises,
    updateExercises,
  } = useUserExercises(user?.uid ?? null)
  const [formExercise, setFormExercise] = useState<Exercise | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [confirmDeleteExercise, setConfirmDeleteExercise] = useState<Exercise | null>(null)
  const currentUid = user?.uid ?? null
  const ready = history !== undefined && plans !== undefined && userExercisesState.status !== 'loading'
  const pendingScrollRef = useRef<number | null>(saved ? saved.y : null)
  const cancelPendingScroll = () => { pendingScrollRef.current = null }

  useEffect(() => {
    if (pendingScrollRef.current === null) return
    return listenForUserScrollCancel(() => { pendingScrollRef.current = null })
  }, [])

  useLayoutEffect(() => {
    const targetY = pendingScrollRef.current
    if (!ready || targetY === null) return
    pendingScrollRef.current = null
    if (window.scrollY > 0) return
    window.scrollTo(0, targetY)
  }, [ready])
  const [interactionUid, setInteractionUid] = useState(currentUid)

  if (interactionUid !== currentUid) {
    setInteractionUid(currentUid)
    setShowForm(false)
    setFormExercise(null)
    setConfirmDeleteExercise(null)
  }

  const { list, recent, count } = libraryRows(exercises,userExercises,plan,history ?? [],tab,category,equipment,query)
  const activeOnly = tab === 'Active plan'
  const unavailable = activeOnly && (plans === null || (!plan && history === null))
  const activeFilterCount = Number(category !== 'all') + Number(equipment !== 'all')
  const clearFilters = () => {
    setQuery('')
    setCategory('all')
    setEquipment('all')
  }

  async function handleCreate(input: UserExerciseInput) {
    if (!user) return
    const operationUid = user.uid
    const created = await createUserExercise(operationUid, input)
    if (useAuthStore.getState().user?.uid !== operationUid) return
    updateExercises(operationUid, (current) => [created, ...current])
    setShowForm(false)
    setFormExercise(null)
    clearFilters()
    switchTab('Custom')
    toast.success('Exercise added!')
  }

  async function handleUpdate(input: UserExerciseInput) {
    if (!user || !formExercise) return
    const operationUid = user.uid
    const updatingId = formExercise.id
    await updateUserExercise(updatingId, input)
    if (useAuthStore.getState().user?.uid !== operationUid) return
    updateExercises(operationUid, (current) => (
      current.map((exercise) => (
        exercise.id === updatingId
          ? { ...exercise, ...input }
          : exercise
      ))
    ))
    setShowForm(false)
    setFormExercise(null)
    toast.success('Exercise updated!')
  }

  async function handleDeleteConfirmed() {
    if (!user || !confirmDeleteExercise) return

    const operationUid = user.uid
    const deletingId = confirmDeleteExercise.id
    setConfirmDeleteExercise(null)

    try {
      await deleteUserExercise(deletingId)
      if (useAuthStore.getState().user?.uid !== operationUid) return
      updateExercises(operationUid, (current) => (
        current.filter((exercise) => exercise.id !== deletingId)
      ))
      toast.success('Exercise deleted!')
    } catch (err) {
      if (useAuthStore.getState().user?.uid !== operationUid) return
      console.error('[userExercise delete error]', err)
      toast.error('Could not delete exercise.')
    }
  }

  function openCreateForm() {
    setFormExercise(null)
    setShowForm(true)
  }

  function openEditForm(exercise: Exercise) {
    setFormExercise(exercise)
    setShowForm(true)
  }

  function renderRow(row: typeof list[number]) {
    const { source, key, ...exercise } = row
    return <article key={key} className="lib-item">
      <button aria-label={'Open exercise ' + row.name} onClick={() => {
        const key = historyVisitKey()
        if (user && key) {
          useDashboardStore.getState().setLibraryState({
            uid: user.uid, key, category, equipment, query, tab, y: window.scrollY,
          })
        }
        navigate('/exercises/' + source + '/' + row.id, { state: { from: 'library' } })
      }}>
        <span><strong>{row.name}</strong><small>{CATEGORY_LABELS[row.category]} · {EQUIPMENT_LABELS[row.equipment]}</small></span>
        <ChevronRight size={17}/>
      </button>
      {source === 'user' && <button aria-label={'Edit exercise ' + row.name} onClick={() => openEditForm(exercise)}><Pencil size={16}/></button>}
    </article>
  }

  return (
    <>
      <div className="pl-page library">
        <TrainSubNav current="/exercises" />
        <div data-testid="exercises-page" data-load-state={userExercisesState.status === 'success' ? 'ready' : userExercisesState.status} className="lib-content">
          <div className="lib-hero"><h1>Library</h1>
            <button disabled={userExercisesState.status !== 'success'} onClick={openCreateForm}><Plus size={18}/> New exercise</button>
          </div>
          <div className="lib-search">
            <Search size={20}/><input aria-label="Search exercises" type="search" placeholder="Search exercises" value={query} onChange={event => { cancelPendingScroll(); setQuery(event.target.value) }}/>
            {query && <button className="lib-clear" aria-label="Clear search" onClick={() => { cancelPendingScroll(); setQuery('') }}><X size={17}/></button>}
            <button aria-label="Filters" aria-expanded={filtersExpanded} onClick={() => { cancelPendingScroll(); setFiltersExpanded(true) }}><SlidersHorizontal size={18}/>{activeFilterCount || null}</button>
          </div>
          <div className="lib-tabs">{libraryTabs.map(t => <button key={t} aria-pressed={tab === t} onClick={() => { cancelPendingScroll(); switchTab(t) }}>{t}{t === 'All' && <> <span>{userExercisesState.status === 'success' ? count : '—'}</span></>}</button>)}</div>
          {userExercisesState.status === 'error' && <div role="alert"><strong>Could not load your exercises</strong><button onClick={handleRetryUserExercises}>Try again</button></div>}
          {recent.length > 0 && <section><h2>Recently used</h2>{recent.map(renderRow)}</section>}
          <section><h2>{tab === 'All' ? 'All exercises' : activeOnly ? plan?.name ?? 'Active plan' : 'Custom exercises'}</h2>
            {unavailable ? <div role="alert">Could not load the active plan<button onClick={() => { setPlans(undefined); retry(n => n+1) }}>Try again</button></div>
              : activeOnly && !ready ? <p>Loading…</p>
              : list.length ? list.map(renderRow)
              : userExercisesState.status === 'success' && <p>{activeOnly && !plan ? 'No active plan' : tab === 'Custom' && !userExercises.length ? 'No custom exercises' : 'No results'}</p>}
          </section>
        </div>
      </div>
      <AnimatePresence>
        {filtersExpanded && <BottomSheet title="Filters" onClose={() => setFiltersExpanded(false)}>
          <div className="lib-options">
            <h3>Muscle group</h3><ChipRow label="Exercise category" options={CATEGORIES} labels={CATEGORY_LABELS} active={category} onSelect={setCategory}/>
            <h3>Equipment</h3><ChipRow label="Equipment" options={EQUIPMENT_OPTIONS} labels={EQUIPMENT_LABELS} active={equipment} onSelect={setEquipment}/>
            <button className="today-primary" onClick={() => setFiltersExpanded(false)}>Show {list.length} {list.length === 1 ? 'exercise' : 'exercises'}</button>
            <button className="pl-start" onClick={() => { setCategory('all'); setEquipment('all') }}>Reset filters</button>
          </div>
        </BottomSheet>}
      </AnimatePresence>
      <AnimatePresence>
        {showForm && (
          <CreateExerciseForm
            mode={formExercise ? 'edit' : 'create'}
            initialValue={formExercise ? {
              name: formExercise.name,
              category: formExercise.category,
              equipment: formExercise.equipment,
              muscles: formExercise.muscles,
            } : undefined}
            onSubmit={formExercise ? handleUpdate : handleCreate}
            onDelete={formExercise ? () => {
              setShowForm(false)
              setConfirmDeleteExercise(formExercise)
              setFormExercise(null)
            } : undefined}
            onClose={() => {
              setShowForm(false)
              setFormExercise(null)
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {confirmDeleteExercise && (
          <ConfirmDialog
            message={`Delete exercise "${confirmDeleteExercise.name}"? It will no longer be available in your exercise library.`}
            confirmLabel="Delete"
            danger
            onConfirm={() => { void handleDeleteConfirmed() }}
            onCancel={() => setConfirmDeleteExercise(null)}
          />
        )}
      </AnimatePresence>

    </>
  )
}
