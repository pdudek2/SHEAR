import { lazy, Suspense, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence } from 'framer-motion'
import { Check, ChevronLeft, ChevronRight, Plus, Search, X } from 'lucide-react'
import { exercises as exerciseDb, rankByQuery, searchExercises, type Category, type Exercise } from '../data/exercises'
import type { ExerciseSource } from '../store/workoutStore'
import { EXERCISE_CATEGORY_LABELS, getEquipmentLabel, getMuscleLabel } from '../lib/exerciseLabels'
import type { RecentExercisePick } from '../shared/recentExercises'
import type { ExerciseRef } from '../shared/exerciseMatch'
import { togglePick, type ExercisePick } from '../shared/exercisePicks'
import { startExerciseInput } from '../shared/exerciseDraft'
import type { DataState } from '../types/dataState'
import { ActionFeedback } from './ActionFeedback'
import BottomSheet from './BottomSheet'
import CreateExerciseForm from './CreateExerciseForm'
import type { UserExerciseInput } from '../lib/userExercisesService'

const CATEGORIES: { value: Category | 'all'; label: string }[] = [
  { value: 'all',       label: 'All' },
  { value: 'chest',     label: 'Chest' },
  { value: 'back',      label: 'Back' },
  { value: 'legs',      label: 'Legs' },
  { value: 'shoulders', label: 'Shoulders' },
  { value: 'arms',      label: 'Arms' },
  { value: 'core',      label: 'Core' },
  { value: 'cardio',    label: 'Cardio' },
]

type SearchResult = Exercise & { source: ExerciseSource }

const ExerciseDetail = lazy(() => import('../pages/ExerciseDetailPage').then((module) => ({ default: module.ExerciseDetail })))

interface Props {
  open: boolean
  onSelect: (exerciseId: string, name: string, source: ExerciseSource) => void
  onClose: () => void
  userExercisesState: DataState<Exercise[]>
  onRetryUserExercises: () => void
  recent?: RecentExercisePick[]
  // Closest matches for a pasted line, listed first.
  suggestions?: ExerciseRef[]
  title?: string
  matchLine?: string
  matchActions?: ReactNode
  initialCategory?: Category | 'all'
  // With it, taps tick exercises and one button adds them all, in tap order.
  onSelectMany?: (picks: ExercisePick[]) => void
  // With it, a search that finds nothing offers to create the typed name as an own exercise.
  onCreate?: (input: UserExerciseInput) => Promise<Exercise>
}

function ResultRow({ exercise, onSelect, picked, onOpen, matching }: { matching?: boolean; exercise: SearchResult; onSelect: Props['onSelect']; picked?: boolean; onOpen?: (exercise: SearchResult) => void }) {
  if (onOpen) {
    const muscles = Array.from(new Set(exercise.muscles.map(getMuscleLabel)))
    return (
      <div className="exercise-picker-row">
        <button
          type="button"
          onClick={() => onSelect(exercise.id, exercise.name, exercise.source)}
          className="exercise-picker-result exercise-picker-result--detailed"
          data-source={exercise.source}
          aria-pressed={picked}
        >
          {picked !== undefined && <i className="exercise-picker-check" aria-hidden="true">{picked && <Check size={14} strokeWidth={3} />}</i>}
          <span className="exercise-picker-text">
            <b>{exercise.name}{exercise.source === 'user' && <em>mine</em>}</b>
            <small>{[getEquipmentLabel(exercise.equipment), muscles.slice(0, 3).join(', ')].filter(Boolean).join(' · ')}</small>
          </span>
        </button>
        <button type="button" className="exercise-picker-open" aria-label={`Open exercise ${exercise.name}`} onClick={() => onOpen(exercise)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    )
  }
  return (
    <button
      type="button"
      onClick={() => onSelect(exercise.id, exercise.name, exercise.source)}
      className="exercise-picker-result"
      data-source={exercise.source}
      aria-pressed={picked}
    >
      {picked !== undefined && <i className="exercise-picker-check" aria-hidden="true">{picked && <Check size={14} strokeWidth={3} />}</i>}
      <span>{exercise.name}{matching && exercise.source === 'user' && <em>mine</em>}</span>
      {!matching && exercise.source === 'user' && <em>mine</em>}
      <small>{matching ? getEquipmentLabel(exercise.equipment) : [EXERCISE_CATEGORY_LABELS[exercise.category], getEquipmentLabel(exercise.equipment)].filter(Boolean).join(' · ')}</small>
      {matching && <ChevronRight size={16} aria-hidden />}
    </button>
  )
}

function PickerBody({ open, onGone, matchLine, matchActions, onSelect: selectOne, onSelectMany, onCreate, onClose: close, userExercisesState, onRetryUserExercises, recent = [], suggestions = [], title = onSelectMany ? 'Add exercises' : 'Add exercise', initialCategory = 'all' }: Props & { onGone: () => void }) {
  const [picks, setPicks] = useState<ExercisePick[]>([])
  // Reopened during its exit animation the sheet keeps its state, so picks must not outlive a close.
  const onClose = () => {
    setPicks([])
    close()
  }
  const onSelect: Props['onSelect'] = onSelectMany
    ? (exerciseId, name, source) => setPicks((current) => togglePick(current, { exerciseId, name, source }))
    : selectOne
  const picked = (exercise: SearchResult) => onSelectMany ? picks.some((pick) => pick.exerciseId === exercise.id && pick.source === exercise.source) : undefined
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<Category | 'all'>(initialCategory)
  const [creating, setCreating] = useState<string | null>(null)
  const [viewing, setViewing] = useState<SearchResult | null>(null)
  const onOpen = onSelectMany ? setViewing : undefined
  const searchInputRef = useRef<HTMLInputElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  // On a phone the keyboard would cover the list before anything is chosen.
  const touch = window.matchMedia?.('(hover: none)').matches

  const globalResults: SearchResult[] = searchExercises(query, category === 'all' ? undefined : category)
    .map((ex) => ({ ...ex, source: 'global' as const }))

  const userExercises = userExercisesState.status === 'success'
    ? userExercisesState.data
    : []
  const userResults: SearchResult[] = rankByQuery(userExercises.filter((ex) => category === 'all' || ex.category === category), query)
    .map((ex) => ({ ...ex, source: 'user' as const }))

  const results = [...userResults, ...globalResults]
  const filtered = query.trim() !== '' || category !== 'all'
  const recentResults: SearchResult[] = filtered ? [] : recent.flatMap((pick) => {
    const exercise = (pick.source === 'user' ? userExercises : exerciseDb).find(({ id }) => id === pick.id)
    return exercise ? [{ ...exercise, name: pick.name, source: pick.source }] : []
  })

  const suggestedResults: SearchResult[] = filtered ? [] : suggestions.flatMap((ref) => {
    const exercise = (ref.exerciseSource === 'user' ? userExercises : exerciseDb).find(({ id }) => id === ref.exerciseId)
    return exercise ? [{ ...exercise, source: ref.exerciseSource }] : []
  })

  const typed = query.trim()
  // The form takes the picker's place; a new exercise comes back chosen (ticked when choosing several).
  const form = creating !== null && onCreate && (
    <CreateExerciseForm
      key="form"
      mode="create"
      initialValue={startExerciseInput(creating, category === 'all' ? undefined : category)}
      onSubmit={async (input) => {
        const created = await onCreate(input)
        setCreating(null)
        if (!onSelectMany) selectOne(created.id, created.name, 'user')
        else if (!picks.some((pick) => pick.exerciseId === created.id && pick.source === 'user')) onSelect(created.id, created.name, 'user')
      }}
      onClose={() => setCreating(null)}
    />
  )

  const addPicks = onSelectMany && picks.length > 0 && (
    <button type="button" className="planner-primary-action exercise-picker-add" onClick={() => {
      setPicks([])
      onSelectMany(picks)
    }}>
      Add {picks.length} {picks.length === 1 ? 'exercise' : 'exercises'}
    </button>
  )

  const details = viewing && (
    <BottomSheet key="sheet" title={title} tall onClose={onClose}>
      <div className="exercise-picker-detail">
        <button type="button" className="template-editor-back" onClick={() => setViewing(null)}>
          <ChevronLeft size={16} aria-hidden="true" />
          Back
        </button>
        <Suspense fallback={null}>
          <ExerciseDetail source={viewing.source} id={viewing.id} onBack={() => setViewing(null)} />
        </Suspense>
      </div>
      {addPicks}
    </BottomSheet>
  )

  const list = !viewing && (
    <BottomSheet key="sheet" title={title} description={matchLine && <span className="match-line">{matchLine}</span>} tall onClose={onClose} initialFocusRef={touch ? undefined : searchInputRef}>
      <div className="exercise-picker-search">
        <Search size={16} aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="text"
          placeholder={matchLine ? 'Find exercise' : 'Search exercises'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search exercises"
        />
        {query && (
          <button
            type="button"
            className="exercise-picker-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery('')
              searchInputRef.current?.focus()
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {!matchLine && <div className="exercise-picker-categories no-scrollbar" role="group" aria-label="Exercise category">
        {CATEGORIES.map((c) => (
          <button
            key={c.value}
            type="button"
            onClick={() => {
              setCategory(c.value)
              scrollRef.current?.scrollTo?.({ top: 0 })
            }}
            aria-pressed={category === c.value}
            className="exercise-picker-category"
          >
            {c.label}
          </button>
        ))}
      </div>}

      <div ref={scrollRef} className="exercise-picker-scroll">
        {userExercisesState.status === 'loading' && (
          <ActionFeedback status="pending" message="Loading your exercises…" />
        )}
        {userExercisesState.status === 'error' && (
          <ActionFeedback
            status="error"
            message="Could not load your exercises. The shared library is still available."
            onRetry={onRetryUserExercises}
          />
        )}
        {suggestedResults.length > 0 && (
          <>
            <p className="exercise-picker-group">Closest matches</p>
            {suggestedResults.map((exercise) => (
              <ResultRow matching={Boolean(matchLine)} key={`suggested-${exercise.source}-${exercise.id}`} exercise={exercise} onSelect={onSelect} picked={picked(exercise)} onOpen={onOpen} />
            ))}
          </>
        )}
        {recentResults.length > 0 && (
          <>
            <p className="exercise-picker-group">Recently used</p>
            {recentResults.map((exercise) => (
              <ResultRow matching={Boolean(matchLine)} key={`recent-${exercise.source}-${exercise.id}`} exercise={exercise} onSelect={onSelect} picked={picked(exercise)} onOpen={onOpen} />
            ))}
          </>
        )}
        {matchLine && suggestedResults.length > 0 ? null : results.length > 0 ? (
          <>
            <p className="exercise-picker-group">{filtered ? `${results.length} found` : 'All exercises'}</p>
            {results.map((exercise) => (
              <ResultRow matching={Boolean(matchLine)} key={`${exercise.source}-${exercise.id}`} exercise={exercise} onSelect={onSelect} picked={picked(exercise)} onOpen={onOpen} />
            ))}
          </>
        ) : userExercisesState.status === 'success' ? (
          onCreate && typed.length >= 2 ? (
            <button type="button" className="exercise-picker-create" onClick={() => setCreating(typed)}>
              <Plus size={16} aria-hidden="true" />
              <span>Create “{typed}”</span>
            </button>
          ) : (
            <div className="exercise-picker-empty">
              <strong>No results</strong>
              <p>{category === 'all' ? 'Try a shorter name, like “curl”, or clear the search.' : 'Change your search or choose All.'}</p>
            </div>
          )
        ) : null}
      </div>
      {matchActions}
      {addPicks}
    </BottomSheet>
  )

  return <AnimatePresence onExitComplete={onGone}>{open && (form || details || list)}</AnimatePresence>
}

export default function ExercisePicker(props: Props) {
  // The body outlives a close until its panels are out. One leaving while the picker is open changes nothing.
  const [kept, setKept] = useState(props.open)
  if (props.open && !kept) setKept(true)
  return kept && <PickerBody {...props} onGone={() => setKept(false)} />
}
