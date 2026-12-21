import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertCircle, ArrowLeft } from 'lucide-react'
import { Button } from '../components/ui'
import { ResultsOverview } from '../components/ResultsOverview'
import { LiftList, LiftDetail } from '../components/LiftResults'
import { ResultPicker } from '../components/ResultPicker'
import { initialView, sections, type ResultsView } from '../shared/results'
import { periods } from '../shared/workoutHistory'
import { summarizeAllExercises, PROGRESS_MUSCLE_LABELS as MUSCLE_LABELS, type ProgressSessionLite, type RecordSummary, type ExerciseSummaryRow } from '../shared/progress'
import { useAuthStore } from '../store/authStore'
import { useProfileStore } from '../store/profileStore'
import { loadProgressData } from '../lib/progressLoadService'
import { calcVolume, type WorkoutSummary } from '../lib/workoutService'
import { weekMeasure } from '../shared/week'

const EMPTY_SESSIONS: ProgressSessionLite[] = []
const EMPTY_RECORDS: RecordSummary[] = []

interface ProgressSnapshot {
  rangeDays: number
  sessions: ProgressSessionLite[]
  sessionsTruncated: boolean
  recordsTruncated: boolean
  firstWorkoutAt: number | null
  // Read only to tell an account without workouts from a range without them.
  records: RecordSummary[]
  fetchedAt: number
}

function ProgressLoadingSkeleton() {
  return (
    <>
      <span className="progress-visually-hidden" role="status">Loading progress</span>
      <section className="progress-board progress-skeleton-board" aria-hidden="true">
        <div className="progress-skeleton-head">
          <span />
          <span />
          <span />
        </div>
        <div className="progress-skeleton-summary">
          {Array.from({ length: 4 }).map((_, index) => <span key={index} />)}
        </div>
      </section>
      <div className="progress-analysis-grid progress-skeleton-analysis" aria-hidden="true">
        <div className="progress-panel progress-skeleton-chart" />
        <div className="progress-panel progress-skeleton-chart" />
      </div>
    </>
  )
}

export default function ProgressPage() {
  const { user } = useAuthStore()
  return <ProgressContent key={user?.uid ?? 'signed-out'} userId={user?.uid} />
}

function ProgressContent({ userId }: { userId: string | undefined }) {
  const units = useProfileStore((state) => state.profile?.units ?? 'kg')
  const weeklyGoal = useProfileStore((state) => state.profile?.weeklyGoal ?? 3)
  // Null until the latest workouts are read, and again when that read fails: no tiles then, not an empty week.
  const [recent, setRecent] = useState<{ workouts: WorkoutSummary[]; at: number } | null>(null)
  const saved = window.history.state?.results
  const returning = saved?.uid === userId ? saved : null
  const [rangeDays, setRangeDays] = useState<number>(returning?.rangeDays ?? 90)
  const [requestedRangeDays, setRequestedRangeDays] = useState(rangeDays)
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [sessionsError, setSessionsError] = useState(false)
  const [recordsError, setRecordsError] = useState(false)
  const [freshnessUncertain, setFreshnessUncertain] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const navigate = useNavigate()
  const [view, setView] = useState<ResultsView>(returning?.view ?? initialView)
  const scroll = useRef<{ parent: number; top: number | null }>({ parent: returning?.parent ?? 0, top: returning?.top ?? null })
  function update(patch: Partial<ResultsView>) {
    setView(current => ({ ...current, ...patch }))
  }
  function open(row: ExerciseSummaryRow) {
    scroll.current.parent = window.scrollY
    scroll.current.top = 0
    update({ exercise: row.key, metric: 'load', open: null })
  }
  function workout(id: string) {
    const results = { uid: userId, rangeDays, view, parent: scroll.current.parent, top: window.scrollY }
    window.history.replaceState({ ...window.history.state, results }, '')
    navigate('/workout/' + id, { state: { from: 'progress' } })
  }
  useEffect(() => {
    if (loading || refreshing || scroll.current.top === null) return
    window.scrollTo(0, scroll.current.top)
    scroll.current.top = null
  }, [loading, refreshing, view])


  function handleRangeChange(days: number) {
    if (days === rangeDays) return
    setRangeDays(days)
    update({ filter: null, week: null, open: null })
    if (days > (snapshot?.rangeDays ?? 0)) {
      setRequestedRangeDays(days)
      setRefreshing(true)
      setLoadAttempt((current) => current + 1)
    }
  }

  function handleRetry() {
    setRequestedRangeDays(rangeDays)
    setRefreshing(true)
    setLoadAttempt((current) => current + 1)
  }

  useEffect(() => {
    if (!userId) return

    let cancelled = false
    loadProgressData(userId, requestedRangeDays)
      .then((result) => {
        if (cancelled) return

        if (result.sessions.status === 'error') {
          console.error('[ProgressPage] sessions load failed', result.sessions.error)
        }
        if (result.records.status === 'error') {
          console.error('[ProgressPage] records load failed', result.records.error)
        }

        setSnapshot((previous) => {
          let next = previous

          if (result.sessions.status === 'success') {
            next = {
              rangeDays: requestedRangeDays,
              sessions: result.sessions.value.sessions,
              recordsTruncated: next?.recordsTruncated ?? false,
              sessionsTruncated: result.sessions.value.truncated,
              firstWorkoutAt: result.firstWorkoutAt ?? previous?.firstWorkoutAt ?? null,
              records: next?.records ?? [],
              fetchedAt: result.fetchedAt,
            }
          }

          if (result.records.status === 'success') {
            next = {
              rangeDays: next?.rangeDays ?? 0,
              sessions: next?.sessions ?? [],
              sessionsTruncated: next?.sessionsTruncated ?? false,
              firstWorkoutAt: next?.firstWorkoutAt ?? null,
              records: result.records.value.records,
              recordsTruncated: result.records.value.truncated,
              fetchedAt: next?.fetchedAt ?? 0,
            }
          }

          return next
        })
        setSessionsError(result.sessions.status === 'error')
        setRecordsError(result.records.status === 'error')
        setFreshnessUncertain(result.freshness === 'uncertain')
        setRecent(result.recentWorkouts && { workouts: result.recentWorkouts, at: result.fetchedAt })
      })
      .catch((error) => {
        if (cancelled) return
        console.error('[ProgressPage] load failed', error)
        setSessionsError(true)
        setRecordsError(true)
        setFreshnessUncertain(true)
      })
      .finally(() => {
        if (cancelled) return
        setLoading(false)
        setRefreshing(false)
      })

    return () => {
      cancelled = true
    }
  }, [userId, requestedRangeDays, loadAttempt])


  const hasRangeCoverage = (snapshot?.rangeDays ?? 0) >= rangeDays
  const sessions = hasRangeCoverage ? snapshot?.sessions ?? EMPTY_SESSIONS : EMPTY_SESSIONS
  const records = snapshot?.records ?? EMPTY_RECORDS
  const fetchedAt = snapshot?.fetchedAt ?? 0

  const currentSessions = useMemo(() => {
    const cutoff = fetchedAt - rangeDays * 86_400_000
    return sessions.filter((s) => s.finishedAt >= cutoff)
  }, [sessions, rangeDays, fetchedAt])

  const summary = useMemo(
    () => summarizeAllExercises(sessions, rangeDays, fetchedAt, snapshot?.firstWorkoutAt ?? null),
    [sessions, rangeDays, fetchedAt, snapshot?.firstWorkoutAt],
  )
  const selected = summary.exercises.find(row => row.key === view.exercise)
  const range = <div role="group" aria-label="Date range"><ResultPicker title="Date range" options={periods} value={String(rangeDays)}
    onChange={value => handleRangeChange(Number(value))} /></div>

  const hasUsableData = snapshot !== null
  const hasSessionSnapshot = hasRangeCoverage && fetchedAt > 0
  const hasStoredData = sessions.length > 0 || records.length > 0
  const showEmptyState = hasUsableData
    && hasSessionSnapshot
    && !sessionsError
    && !recordsError
    && !hasStoredData
  const showRangeEmpty = hasSessionSnapshot
    && currentSessions.length === 0
    && !showEmptyState
  const retryableIssues: string[] = []
  if (freshnessUncertain) {
    retryableIssues.push('Could not confirm data freshness. Recent workouts may not be visible yet.')
  }
  // Records only decide whether an empty range means an empty account.
  if (sessionsError || (recordsError && sessions.length === 0)) retryableIssues.push('Could not refresh workout data.')
  const limitNotices: string[] = []
  if (hasRangeCoverage && snapshot?.sessionsTruncated) {
    limitNotices.push('Workout analytics include the 5,000 most recent entries.')
  }
  if (snapshot?.recordsTruncated) limitNotices.push('1,000 records · partial')
  const issues = [...retryableIssues, ...limitNotices]
  const topMuscleSets = summary.muscles[0]?.sets || 1

  return (
    <div
      className="results"
      data-testid="progress-page"
      aria-busy={loading || refreshing}
    >
      {loading && !snapshot ? <ProgressLoadingSkeleton /> : <>
        <nav className="progress-nav" data-detail={!!view.exercise} aria-label="Progress sections">
          {view.exercise ? <button className="results-back" onClick={() => {
            scroll.current.top = scroll.current.parent
            update({ exercise: null })
          }}><ArrowLeft size={20} />{view.section}</button> : sections.map(section =>
            <button key={section} aria-current={section === view.section ? 'location' : undefined}
              onClick={() => { scroll.current.top = 0; update({ section }) }}>{section}</button>)}
        </nav>
        {!selected && <header className="result-hero" data-section={view.section}>
          <h1>{view.section === 'Overview' ? 'Progress' : view.section === 'Exercises' ? 'Best sets' : 'Weekly sets'}</h1>
          {range}
          {hasUsableData && !hasSessionSnapshot && <p>{refreshing ? 'Loading progress' : 'Workout data is temporarily unavailable.'}</p>}
        </header>}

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

        {hasSessionSnapshot && currentSessions.length > 0 && (
          <div className="result-body">
            {selected ? <LiftDetail row={selected} units={units} range={range} view={view} update={update} workout={workout} />
              : view.exercise ? <p role="status">No workouts in this date range</p>
              : view.section === 'Overview' ? <ResultsOverview summary={summary} units={units} days={rangeDays} goal={weeklyGoal} open={open}
                week={recent && weekMeasure(recent.workouts, new Date(recent.at), calcVolume)}
                exercises={filter => { scroll.current.top = 0; update({ section: 'Exercises', filter, search: '' }) }} />
              : view.section === 'Exercises' ? <LiftList rows={summary.exercises} units={units} view={view} update={update} open={open} />
              : <>
            {summary.muscles.length > 0 && (
              <section tabIndex={-1} className="progress-muscles">
                <div className="progress-section-head">
                  <h2>Sets per muscle group</h2>
                  <span>{summary.muscleBasis === 'average' ? 'avg / training week' : 'this week'}</span>
                </div>
                <div className="progress-muscle-list">
                  {summary.muscles.map(({ muscle, sets }) => (
                    <div key={muscle} className="progress-muscle-row">
                      <span>{MUSCLE_LABELS[muscle] ?? muscle}</span>
                      <i aria-hidden="true"><b style={{ width: `${(sets / topMuscleSets) * 100}%` }} /></i>
                      <strong className="tabular-nums">{Math.round(sets)}</strong>
                    </div>
                  ))}
                </div>
                <p className="progress-section-note">Assisting muscles count half.</p>
              </section>
            )}

            </>}
          </div>
        )}

        {showRangeEmpty && (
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

        {showEmptyState && (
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
