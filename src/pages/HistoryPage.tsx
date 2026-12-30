import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { subscribeWorkoutResults, useDashboardStore, type HistoryFilters } from '../store/dashboardStore'
import { useNavigate, useLocation } from 'react-router-dom'
import { ArrowLeft, CalendarDays, ChevronRight, Search, X } from 'lucide-react'
import { AnimatePresence } from 'framer-motion'
import { Bone, PageSkeleton } from '../components/ui'
import HistoryCalendarSheet from '../components/HistoryCalendarSheet'
import { ActionFeedback } from '../components/ActionFeedback'
import { useAuthStore } from '../store/authStore'
import { useUserExercises } from '../hooks/useUserExercises'
import { getWorkoutHistory, type WorkoutSummary } from '../lib/workoutService'
import { readWorkoutDeleteRecovery } from '../lib/workoutDeleteRecovery'
import { exercises as exerciseDb, type Exercise } from '../data/exercises'
import { pluralize } from '../lib/pluralize'
import { workoutTitle } from '../lib/workoutCopy'
import { formatCompactVolume } from '../lib/weightUnits'
import { useProfileStore } from '../store/profileStore'
import {
  EXERCISE_CATEGORY_LABELS,
} from '../lib/exerciseLabels'
import { ResultPicker } from '../components/ResultPicker'
import { deriveWorkout, filterWorkouts, groupWorkoutsByMonth, historyPeriods, savedBest } from '../shared/workoutHistory'
import { formatWorkoutDuration, hasRecordedDuration } from '../lib/sessionDuration'
import { listenForUserScrollCancel } from '../lib/scrollCancel'
import { loadWorkoutDetailPage } from '../router/pageLoaders'
import { locationVisitKey } from '../router/pendingNavigation'

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

function HistoryLoadingSkeleton() {
  return (
    <>
      <div className="history-nav" aria-hidden="true" />
      <PageSkeleton label="Loading history..." className="archive workbench-page">
        <header className="archive-hero"><h1>History</h1></header>
        {[1, 2, 3].map(key => <Bone key={key} width="70%" height="2rem" style={{ margin: '2rem 0' }} />)}
      </PageSkeleton>
    </>
  )
}

export default function HistoryPage() {
  const { user } = useAuthStore()
  return <AccountHistory key={user?.uid} />
}

function AccountHistory() {
  const { user } = useAuthStore()
  const units = useProfileStore((state) => state.profile?.units ?? 'kg')
  const navigate = useNavigate()
  const [cachedHistory] = useState(() => {
    const cached = useDashboardStore.getState().history
    return user && cached && cached.uid === user.uid ? cached : null
  })
  const [loading, setLoading] = useState(!cachedHistory)
  const [workouts, setWorkouts] = useState<WorkoutSummary[]>(() => cachedHistory?.workouts ?? [])
  const visit = locationVisitKey(useLocation())
  const [filters, setFilters] = useState<HistoryFilters>(() => {
    const saved = useDashboardStore.getState().historyFilters
    return saved?.uid === user?.uid && saved?.visit === visit
      ? saved.filters : { rangePreset: '90', searchOpen: false, searchText: '', activeCategory: null }
  })
  const { rangePreset, searchOpen, searchText, activeCategory } = filters
  const savedScroll = window.history.state?.usr?.historyScroll
  const pendingScrollRef = useRef<number | null>(
    savedScroll && savedScroll.uid === user?.uid && typeof savedScroll.y === 'number' ? savedScroll.y : null,
  )
  function changeFilters(patch: Partial<HistoryFilters>) {
    pendingScrollRef.current = null
    const next = { ...filters, ...patch }
    setFilters(next)
    if (user) useDashboardStore.setState({ historyFilters: { uid: user.uid, visit, filters: next } })
  }
  function rememberScroll() {
    if (!user) return
    const state = window.history.state
    window.history.replaceState({ ...state, usr: { ...state?.usr, historyScroll: { uid: user.uid, y: window.scrollY } } }, '')
  }
  const input = useRef<HTMLInputElement>(null)
  function closeSearch() {
    changeFilters({ searchOpen: false, searchText: '' })
    input.current?.blur()
  }
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [historyIssue, setHistoryIssue] = useState<'cached' | 'failed' | null>(null)
  const [rangeAnchorMs, setRangeAnchorMs] = useState(() => Date.now())
  const {
    state: userExercisesState,
    exercises: userExercises,
    retry: retryUserExercises,
  } = useUserExercises(user?.uid ?? null)
  const [historyTruncated, setHistoryTruncated] = useState(() => cachedHistory?.truncated ?? false)
  const historyMountedRef = useRef(false)
  const historyRequestRef = useRef(0)

  useEffect(() => {
    if (pendingScrollRef.current === null) return
    return listenForUserScrollCancel(() => { pendingScrollRef.current = null })
  }, [])

  useLayoutEffect(() => {
    const targetY = pendingScrollRef.current
    if (loading || targetY === null) return
    pendingScrollRef.current = null
    const state = window.history.state
    if (state?.usr?.historyScroll) {
      const nextUsr = { ...state.usr }
      delete nextUsr.historyScroll
      window.history.replaceState({ ...state, usr: nextUsr }, '')
    }
    if (window.scrollY > 0) return
    window.scrollTo(0, targetY)
  }, [loading])

  useEffect(() => {
    historyMountedRef.current = true

    return () => {
      historyMountedRef.current = false
      historyRequestRef.current += 1
    }
  }, [])

  const loadHistory = useCallback(async () => {
    const requestId = ++historyRequestRef.current
    if (!user) return

    const resultsEpoch = useDashboardStore.getState().resultsEpoch
    if (!cachedHistory) setLoading(true)
    setHistoryIssue(null)

    try {
      const history = await getWorkoutHistory(user.uid)
      if (!historyMountedRef.current || requestId !== historyRequestRef.current) return

      setHistoryIssue(history.fromCache ? 'cached' : null)
      setWorkouts(history.workouts)
      setHistoryTruncated(history.truncated)
      setRangeAnchorMs(Date.now())
      if (!history.fromCache) {
        useDashboardStore.getState().setHistory(user.uid, {
          workouts: history.workouts,
          truncated: history.truncated,
        }, resultsEpoch)
      }
    } catch (err) {
      if (!historyMountedRef.current || requestId !== historyRequestRef.current) return
      console.error('[HistoryPage] load failed', err)
      setHistoryIssue('failed')
    } finally {
      if (historyMountedRef.current && requestId === historyRequestRef.current) {
        setLoading(false)
      }
    }
  }, [cachedHistory, user])

  useEffect(() => {
    void loadHistory()
    return subscribeWorkoutResults(loadHistory)
  }, [loadHistory])

  const listShown = !loading && workouts.length > 0
  useEffect(() => {
    if (listShown && navigator.onLine) void loadWorkoutDetailPage().catch(() => undefined)
  }, [listShown])

  useEffect(() => {
    setRangeAnchorMs(Date.now())
  }, [rangePreset])

  const historyExerciseMap = useMemo(() => {
    const map = new Map<string, Exercise>()
    exerciseDb.forEach((exercise) => map.set(`global:${exercise.id}`, exercise))
    userExercises.forEach((exercise) => map.set(`user:${exercise.id}`, exercise))
    return map
  }, [userExercises])

  const derived = useMemo(
    () => workouts.map((workout) => deriveWorkout(workout, historyExerciseMap)),
    [historyExerciseMap, workouts],
  )

  const availableCategories = useMemo(() => {
    const counts = new Map<string, number>()
    derived.forEach(({ categories }) => {
      categories.forEach((c) => counts.set(c, (counts.get(c) ?? 0) + 1))
    })
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([cat]) => cat)
  }, [derived])

  const filtered = useMemo(() => filterWorkouts(derived, {
    range: rangePreset, rangeAnchorMs, search: searchText, category: activeCategory,
  }), [derived, rangePreset, activeCategory, searchText, rangeAnchorMs])
  const monthGroups = useMemo(() => groupWorkoutsByMonth(filtered), [filtered])

  const totalVolumeInRange = useMemo(
    () => filtered.reduce((sum, { totalVolume }) => sum + totalVolume, 0),
    [filtered],
  )
  const hasActiveFilters = Boolean(searchText.trim() || activeCategory)
  // A committed delete has already left this list, so recovery has to be reachable from here.
  const deleteRecovery = user ? readWorkoutDeleteRecovery(user.uid) : null
  const showRangeEmpty = workouts.length > 0 && filtered.length === 0 && !hasActiveFilters
  const showFilterEmpty = filtered.length === 0 && hasActiveFilters

  function retryHistory() {
    if (userExercisesState.status === 'error') retryUserExercises()
    void loadHistory()
  }

  if (loading && workouts.length === 0) return <HistoryLoadingSkeleton />

  return (
    <div className="archive workbench-page">
      <div className="history-nav" data-open={searchOpen}>
        {searchOpen && <button aria-label="Close search" onClick={closeSearch}><ArrowLeft size={20} /></button>}
        <div className="history-search relative">
          {!searchOpen && <Search size={18} />}
          <input type="search" aria-label="Search workout history" ref={input} placeholder="Workout or exercise"
            value={searchText} onFocus={() => changeFilters({ searchOpen: true })} onKeyDown={event => { if (event.key === 'Escape') closeSearch() }}
            onChange={event => changeFilters({ searchText: event.target.value })} className="history-search-input" />
        </div>
        {searchOpen ? <button aria-label="Clear search" onClick={() => { changeFilters({ searchText: '' }); input.current?.focus() }}><X size={20} /></button>
          : workouts.length > 0 && <button aria-label="Calendar" onClick={() => setCalendarOpen(true)}><CalendarDays size={19} /></button>}
      </div>
      <header className={searchOpen ? 'sr-only' : 'archive-hero'}>
        <h1>History</h1>
        {filtered.length > 0 && <p>{filtered.length} {pluralize(filtered.length, 'session', 'sessions')} · {formatCompactVolume(totalVolumeInRange, units)}</p>}
      </header>
      <section aria-label="History filters">
        {deleteRecovery && (
          <div className="history-limit-notice">
            The previous workout deletion needs to be retried.{' '}
            <button
              type="button"
              onClick={() => navigate(`/workout/${deleteRecovery.workoutId}`)}
              className="underline"
              style={{ color: 'var(--accent)' }}
            >
              Go to recovery
            </button>
          </div>
        )}

        {historyTruncated && (
          <div className="history-limit-notice">
            History is limited to your 2,000 most recent workouts to keep this view responsive.
          </div>
        )}

        {historyIssue && workouts.length > 0 && (
          <ActionFeedback
            status="error"
            message={historyIssue === 'cached' ? 'Showing history saved on this device. Some workouts may be missing.' : 'Could not load workout history.'}
            onRetry={retryHistory}
          />
        )}

        {!historyIssue && userExercisesState.status === 'error' && (
          <ActionFeedback
            status="error"
            message="Could not load your exercises. History is still available, but some categories may be incomplete."
            onRetry={retryUserExercises}
          />
        )}

        {workouts.length > 0 && <div className="archive-filters">
          <ResultPicker title="History range" options={historyPeriods} value={rangePreset} onChange={rangePreset => changeFilters({ rangePreset })} />
          {availableCategories.length > 0 && <ResultPicker title="Exercise categories"
            options={[{ key: '', label: 'All muscles' }, ...availableCategories.map(key => ({ key, label: EXERCISE_CATEGORY_LABELS[key] ?? key }))]}
            value={activeCategory ?? ''} onChange={key => changeFilters({ activeCategory: key || null })} />}
        </div>}
        {searchOpen && filtered.length > 0 && <p className="archive-count">{filtered.length} {pluralize(filtered.length, 'session', 'sessions')}{filtered.some(row => row.matches.length) && ' · Best set per exercise'}</p>}
      </section>

      <div className="history-results">
        {/* Workout list */}
        {historyIssue && workouts.length === 0 ? (
          <div className="history-empty-state" role="alert">
            <p className="text-lg font-semibold text-white">Could not load history</p>
            <p className="mt-2 text-sm leading-6" style={{ color: 'var(--muted)' }}>
              Could not load data. Try again.
            </p>
            <button
              type="button"
              onClick={retryHistory}
              className="history-state-action mobile-touch-target mt-4"
            >
              Try again
            </button>
          </div>
        ) : showRangeEmpty ? (
          <div className="history-empty-state">
            <p className="text-base font-semibold text-white">No workouts in this date range</p>
            <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
              Earlier sessions are still in your history.
            </p>
            <button
              type="button"
              onClick={() => changeFilters({ rangePreset: 'all' })}
              className="history-state-action mobile-touch-target mt-4"
            >
              Show all
            </button>
          </div>
        ) : showFilterEmpty ? (
          <div className="history-empty-state">
            <p className="text-base font-semibold text-white">No results</p>
            <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
              No workouts match your search and selected muscle groups.
            </p>
            <button
              type="button"
              onClick={() => {
                changeFilters({ searchText: '', activeCategory: null })
              }}
              className="history-state-action mobile-touch-target mt-4"
            >
              Clear filters
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="history-empty-state">
            <p className="text-base font-semibold text-white">Your history is empty</p>
            <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
              Your first completed workout will appear here.
            </p>
            <button type="button" className="planner-secondary-action mt-5" onClick={() => navigate('/history/import')}>Import history from a file</button>
          </div>
        ) : (
          <div className="archive-months">
            {monthGroups.map((group) => {
              const headingId = `history-month-${group.key}`

              return (
                <section key={group.key} className="archive-month" aria-labelledby={headingId}>
                  <div className="archive-heading">
                    <h2 id={headingId}>{group.label}</h2>
                    <span>
                      {group.workouts.length}{' '}
                      {pluralize(group.workouts.length, 'session', 'sessions')}
                    </span>
                  </div>
                  <div className="archive-list">
                    {group.workouts.map(({ workout, totalSets, totalVolume, matches }) => {
                      const started = new Date(workout.startedAt)
                      return (
                        <button
                          key={workout.id}
                          type="button"
                          onClick={() => {
                            rememberScroll()
                            navigate(`/workout/${workout.id}`, { state: { workoutPreview: workout, previewUid: user?.uid } })
                          }}
                          className="history-workout-row"
                        >
                          <span className="archive-date">
                            <small>{SHORT_WEEKDAYS[started.getDay()]}</small>
                            <b>{started.getDate()}</b>
                          </span>
                          <div className="archive-info">
                            <div>
                              <h3>{workoutTitle(workout)}</h3>
                              {hasRecordedDuration(workout.startedAt, workout.finishedAt) && <span>{formatWorkoutDuration(workout.startedAt, workout.finishedAt)}</span>}
                            </div>
                            {matches.length ? matches.map((ex, index) => <div key={index} className="archive-match">
                              <span>{ex.name}</span><b>{savedBest(ex, units)}</b>
                            </div>) : <p><span>{totalSets} {pluralize(totalSets, 'set', 'sets')}</span> · <span>{formatCompactVolume(totalVolume, units)}</span></p>}
                          </div>
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                      )
                    })}
                  </div>
                </section>
              )
            })}
          </div>
        )}
      </div>
      <AnimatePresence>
        {calendarOpen && (
          <HistoryCalendarSheet
            key="history-calendar"
            workouts={workouts}
            onOpenWorkout={(workoutId) => {
              rememberScroll()
              navigate(`/workout/${workoutId}`)
            }}
            onClose={() => setCalendarOpen(false)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
