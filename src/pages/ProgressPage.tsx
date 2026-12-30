import { MuscleResults } from '../components/MuscleResults'
import { getMuscleLabel } from '../lib/exerciseLabels'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertCircle, ArrowLeft } from 'lucide-react'
import { Bone, Button, PageSkeleton } from '../components/ui'
import { ResultsOverview } from '../components/ResultsOverview'
import { LiftList, LiftDetail } from '../components/LiftResults'
import { ResultPicker } from '../components/ResultPicker'
import SectionLine from '../components/SectionLine'
import { initialView, sections, type ResultsView } from '../shared/results'
import { periods } from '../shared/workoutHistory'
import { progressDay, progressView, summarizeAllExercises, type ProgressFreshness, type ProgressSessionLite, type RecordSummary, type ExerciseSummaryRow } from '../shared/progress'
import { useAuthStore } from '../store/authStore'
import { subscribeWorkoutResults, useDashboardStore } from '../store/dashboardStore'
import { useProfileStore } from '../store/profileStore'
import { loadProgressData } from '../lib/progressLoadService'
import { listenForUserScrollCancel } from '../lib/scrollCancel'
import { calcVolume, type WorkoutSummary } from '../lib/workoutService'
import { weekMeasure } from '../shared/week'

const EMPTY_SESSIONS: ProgressSessionLite[] = []

interface ProgressSnapshot {
  rangeDays: number
  sessions: ProgressSessionLite[]
  omittedAt: number | null
  firstWorkoutAt: number | null
  // Read only to tell an account without workouts from a range without them.
  records: RecordSummary[]
  fetchedAt: number
}

function ProgressLoadingSkeleton() {
  return (
    <PageSkeleton label="Loading progress" className="result-body">
      <div className="result-overview" style={{ display: 'grid', gap: '1rem', paddingTop: '0.75rem' }}>
        <Bone height="4.5rem" style={{ borderRadius: 'var(--radius-lg)' }} />
        <Bone height="3.25rem" style={{ borderRadius: 'var(--radius-lg)' }} />
        <Bone height="3.25rem" style={{ borderRadius: 'var(--radius-lg)' }} />
      </div>
    </PageSkeleton>
  )
}

export default function ProgressPage() {
  const { user } = useAuthStore()
  return <ProgressContent key={user?.uid ?? 'signed-out'} userId={user?.uid} />
}

function ProgressContent({ userId }: { userId: string | undefined }) {
  const units = useProfileStore((state) => state.profile?.units ?? 'kg')
  const weeklyGoal = useProfileStore((state) => state.profile?.weeklyGoal ?? 3)
  const [cachedProgress] = useState(() => {
    const cached = useDashboardStore.getState().progress
    return cached && cached.uid === userId && cached.day === progressDay() ? cached : null
  })
  // Null until the latest workouts are read, and again when that read fails: no tiles then, not an empty week.
  const [recent, setRecent] = useState<{ workouts: WorkoutSummary[]; at: number; firstWorkoutAt: number | null } | null>(
    () => cachedProgress?.recent ?? null,
  )
  const saved = window.history.state?.usr?.results
  const returning = saved?.uid === userId ? saved : null
  const [rangeDays, setRangeDays] = useState<number>(returning?.rangeDays ?? 90)
  const [request, setRequest] = useState<{ days: number } | null>({ days: rangeDays })
  const requestedDay = useRef('')
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(() => cachedProgress?.snapshot ?? null)
  const [loading, setLoading] = useState(!cachedProgress)
  const refreshing = request !== null
  const coveredDays = snapshot?.rangeDays ?? 0
  const fetchedAt = snapshot?.fetchedAt ?? 0
  const [sessionsError, setSessionsError] = useState(false)
  const [recordsError, setRecordsError] = useState(false)
  const [freshness, setFreshness] = useState<ProgressFreshness>('fresh')
  const navigate = useNavigate()
  const [view, setView] = useState<ResultsView>(returning?.view ?? initialView)
  const scroll = useRef<number | null>(returning?.top ?? null)

  const hasRangeCoverage = coveredDays >= rangeDays
  const sessions = hasRangeCoverage ? snapshot?.sessions ?? EMPTY_SESSIONS : EMPTY_SESSIONS
  const hasUsableData = snapshot !== null
  const hasSessionSnapshot = hasRangeCoverage && fetchedAt > 0
  const { content, retryableIssues } = progressView({
    sessions: hasSessionSnapshot ? sessions : null,
    records: recordsError ? null : snapshot?.records ?? null,
    recent, rangeDays, fetchedAt, sessionsError, freshness,
  })
  const needsRetry = retryableIssues.length > 0

  function update(patch: Partial<ResultsView>) {
    setView(current => ({ ...current, ...patch }))
  }
  function remember() {
    const results = { uid: userId, rangeDays, view, top: window.scrollY }
    const state = window.history.state
    window.history.replaceState({ ...state, usr: { ...state?.usr, results } }, '')
  }
  function enter(patch: Partial<ResultsView>) {
    remember()
    const next = { ...view, ...patch }
    scroll.current = 0
    setView(next)
    navigate('/progress', { state: { results: { uid: userId, rangeDays, view: next, top: 0 } } })
  }
  function open(row: ExerciseSummaryRow, ids?: string[]) {
    enter({ exercise: row.key, metric: 'load', open: ids ?? null })
  }
  function workout(id: string) {
    remember()
    navigate('/workout/' + id, { state: { from: 'progress' } })
  }
  const selectRange = useCallback((days: number) => {
    if (days === rangeDays) return
    setRangeDays(days)
    const sameDay = progressDay(fetchedAt) === progressDay()
    setRequest(days > coveredDays || needsRetry || !sameDay ? { days } : null)
  }, [rangeDays, coveredDays, needsRetry, fetchedAt])

  useEffect(() => subscribeWorkoutResults(() => setRequest({ days: rangeDays })), [rangeDays])

  useEffect(() => {
    function refreshDay() {
      if (document.visibilityState === 'visible' && requestedDay.current !== progressDay()) {
        setRequest({ days: rangeDays })
      }
    }
    document.addEventListener('visibilitychange', refreshDay)
    return () => document.removeEventListener('visibilitychange', refreshDay)
  }, [rangeDays])

  useEffect(() => {
    function restore(event: PopStateEvent) {
      const entry = event.state?.usr?.results
      if (!entry || entry.uid !== userId) return
      scroll.current = entry.top
      setView(entry.view)
      selectRange(entry.rangeDays)
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [userId, selectRange])
  useEffect(() => {
    if (scroll.current === null) return
    return listenForUserScrollCancel(() => { scroll.current = null })
  }, [view])

  useLayoutEffect(() => {
    if (loading || (refreshing && !hasSessionSnapshot) || scroll.current === null) return
    const targetY = scroll.current
    scroll.current = null
    if (targetY > 0 && window.scrollY > 0) return
    window.scrollTo(0, targetY)
  }, [loading, refreshing, hasSessionSnapshot, view])

  function handleRangeChange(days: number) {
    if (days === rangeDays) return
    selectRange(days)
    update({ filter: null, week: null, open: null })
  }

  function handleRetry() {
    setRequest({ days: rangeDays })
  }

  useEffect(() => {
    if (!userId || !request) return

    const day = progressDay()
    requestedDay.current = day
    const resultsEpoch = useDashboardStore.getState().resultsEpoch
    const controller = new AbortController()
    const { signal } = controller
    loadProgressData(userId, request.days, signal)
      .then((result) => {
        if (signal.aborted) return

        if (result.sessions.status === 'error') {
          console.error('[ProgressPage] sessions load failed', result.sessions.error)
        }
        if (result.records.status === 'error') {
          console.error('[ProgressPage] records load failed', result.records.error)
        }

        const nextRecent = result.recentWorkouts
          ? { workouts: result.recentWorkouts, at: result.fetchedAt, firstWorkoutAt: result.firstWorkoutAt }
          : null

        if (result.sessions.status === 'success' && result.records.status === 'success') {
          const freshSnapshot: ProgressSnapshot = {
            rangeDays: request.days,
            sessions: result.sessions.value.sessions,
            omittedAt: result.sessions.value.omittedAt,
            firstWorkoutAt: result.firstWorkoutAt,
            records: result.records.value.records,
            fetchedAt: result.fetchedAt,
          }
          setSnapshot(freshSnapshot)
          if (result.freshness === 'fresh') {
            useDashboardStore.getState().setProgress(userId, {
              day,
              snapshot: freshSnapshot,
              recent: nextRecent,
            }, resultsEpoch)
          }
        } else {
          setSnapshot((previous) => {
            let next = previous

            if (result.sessions.status === 'success') {
              next = {
                rangeDays: request.days,
                sessions: result.sessions.value.sessions,
                omittedAt: result.sessions.value.omittedAt,
                firstWorkoutAt: result.firstWorkoutAt,
                records: next?.records ?? [],
                fetchedAt: result.fetchedAt,
              }
            }

            if (result.records.status === 'success') {
              next = {
                rangeDays: next?.rangeDays ?? 0,
                sessions: next?.sessions ?? [],
                omittedAt: next?.omittedAt ?? null,
                firstWorkoutAt: next?.firstWorkoutAt ?? null,
                records: result.records.value.records,
                fetchedAt: next?.fetchedAt ?? 0,
              }
            }

            return next
          })
        }
        setSessionsError(result.sessions.status === 'error')
        setRecordsError(result.records.status === 'error')
        setFreshness(result.freshness)
        setRecent(nextRecent)
      })
      .catch((error) => {
        if (signal.aborted) return
        console.error('[ProgressPage] load failed', error)
        setSessionsError(true)
        setRecordsError(true)
        setFreshness('uncertain')
      })
      .finally(() => {
        if (signal.aborted) return
        setLoading(false)
        setRequest(current => current === request ? null : current)
      })

    return () => controller.abort()
  }, [userId, request])

  const summary = useMemo(
    () => summarizeAllExercises(sessions, rangeDays, fetchedAt, snapshot?.firstWorkoutAt ?? null, snapshot?.omittedAt),
    [sessions, rangeDays, fetchedAt, snapshot?.firstWorkoutAt, snapshot?.omittedAt],
  )
  const selected = summary.exercises.find(row => row.key === view.exercise)
  const range = <div role="group" aria-label="Date range"><ResultPicker title="Date range" options={periods} value={String(rangeDays)}
    onChange={value => handleRangeChange(Number(value))} /></div>

  const limitNotices: string[] = []
  if (hasRangeCoverage && summary.limited) {
    limitNotices.push('Workout analytics include the 5,000 most recent entries.')
  }
  const issues = [...retryableIssues, ...limitNotices]
  const detail = !!(view.exercise || view.muscle)
  const initialLoad = loading && !snapshot
  const showHero = initialLoad
    ? !detail
    : !selected && !(view.muscle && !view.exercise && content === 'results')
  function back() {
    remember()
    navigate(-1)
  }

  return (
    <div
      className="results"
      data-testid="progress-page"
      aria-busy={loading || refreshing}
    >
      <nav className="progress-nav" data-detail={detail} aria-label="Progress sections">
        {detail ? <button className="results-back" onClick={back}><ArrowLeft size={20} />{view.exercise && view.muscle ? getMuscleLabel(view.muscle) : view.section}</button> : sections.map(section =>
          <button key={section} aria-current={section === view.section ? 'location' : undefined}
            onClick={() => { scroll.current = 0; update({ section }) }}>{section}{section === view.section && <SectionLine id="progress" />}</button>)}
      </nav>
      {showHero && (
        <header className="result-hero" data-section={view.section}>
          <h1>{view.section === 'Overview' ? 'Progress' : view.section === 'Exercises' ? 'Best sets' : 'Weekly sets'}</h1>
          {range}
          {!initialLoad && hasUsableData && !hasSessionSnapshot && <p>{refreshing ? 'Loading progress' : 'Workout data is temporarily unavailable.'}</p>}
        </header>
      )}
      {initialLoad ? <ProgressLoadingSkeleton /> : <>

        {issues.length > 0 && (
          <div className="progress-data-notice" role={hasUsableData ? 'status' : 'alert'}>
            <AlertCircle aria-hidden="true" />
            <div>
              <strong>
                {retryableIssues.length > 0
                  ? (hasUsableData ? 'Data needs refreshing' : 'Could not load data')
                  : 'Data range has been limited'}
              </strong>
              {issues.map((issue) => <p key={issue}>{issue}</p>)}
            </div>
            {retryableIssues.length > 0 && (
              <Button type="button" onClick={handleRetry} disabled={refreshing}>
                {refreshing ? 'Refreshing…' : 'Try again'}
              </Button>
            )}
          </div>
        )}

        {content === 'results' && (
          <div className="result-body">
            {selected ? <LiftDetail row={selected} units={units} range={range} view={view} update={update} workout={workout} />
              : view.exercise ? <p role="status">No workouts in this date range</p>
              : view.section === 'Overview' ? <ResultsOverview summary={summary} units={units} days={rangeDays} goal={weeklyGoal} open={open}
                week={recent && weekMeasure(recent.workouts, new Date(recent.at), calcVolume)}
                exercises={filter => { scroll.current = 0; update({ section: 'Exercises', filter, search: '' }) }} />
              : view.section === 'Exercises' ? <LiftList rows={summary.exercises} units={units} view={view} update={update} open={open} />
              : <MuscleResults summary={summary} range={range} view={view} update={update} open={open} workout={workout}
                select={muscle => enter({ muscle })} />}
          </div>
        )}

        {content === 'earlier' && (
          <div className="progress-panel progress-empty-state" role="status">
            <div className="progress-empty-copy">
              <p className="text-base font-semibold text-white">No workouts in this date range</p>
              <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
                Earlier workouts are still saved.
              </p>
            </div>
            {rangeDays < 365 && (
              <Button type="button" onClick={() => handleRangeChange(365)}>
                Show year
              </Button>
            )}
          </div>
        )}

        {content === 'empty' && (
          <div className="progress-panel progress-empty-state">
            <div className="progress-empty-copy">
              <p className="text-lg font-semibold text-white">No workouts yet</p>
              <Button onClick={() => navigate('/dashboard')}>Go to Today</Button>
            </div>
          </div>
        )}
        </>
      }
    </div>
  )
}
