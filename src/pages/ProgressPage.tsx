import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertCircle, ChevronRight } from 'lucide-react'
import {
  CartesianGrid, Cell,
  Bar, BarChart, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'

import { Button } from '../components/ui'
import { WeekTiles } from '../components/WeekTiles'
import { useAuthStore } from '../store/authStore'
import { loadProgressData } from '../lib/progressLoadService'
import { calcVolume, type WorkoutSummary } from '../lib/workoutService'
import { weekMeasure } from '../shared/week'
import {
  formatBestSet,
  formatCountChange,
  formatPercentChange,
  formatSetChange,
  previousPeriodLabel,
  summarizeAllExercises,
  formatAverageBasis,
  PROGRESS_MUSCLE_LABELS as MUSCLE_LABELS,
  type ProgressSessionLite,
  type RecordSummary,
  type SummaryWeek,
} from '../lib/progressService'
import { pluralize } from '../lib/pluralize'
import { useProfileStore } from '../store/profileStore'
import { formatCompactVolume as formatVolume, formatRoundedVolume, formatShortVolume, kgToDisplayWeight } from '../lib/weightUnits'
import type { Units } from '../lib/userProfile'

const RANGE_OPTIONS = [
  { label: '30 days', days: 30 },
  { label: '90 days', days: 90 },
  { label: 'Year', days: 365 },
]

const EMPTY_SESSIONS: ProgressSessionLite[] = []
const EMPTY_RECORDS: RecordSummary[] = []

function summarizeWeeklyVolume(weeks: SummaryWeek[], trainingWeeks: number, average: number | null, units: Units): string {
  const current = weeks.at(-1)
  const full = weeks.filter((week) => !week.current)
  const averageText = average === null ? 'No average yet.' : `Average ${formatVolume(average, units)} per training week.`
  return `Weekly volume, ${full.length} full ${pluralize(full.length, 'week', 'weeks')}, ${trainingWeeks} with training. ${averageText} This week so far ${formatVolume(current?.volume ?? 0, units)}.`
}

interface DarkTooltipProps {
  active?: boolean
  payload?: Array<{ name?: string; dataKey?: string | number; value?: number | string; color?: string }>
  label?: string
  units?: Units
}

export function DarkTooltip({ active, payload, label, units = 'kg' }: DarkTooltipProps) {
  if (!active || !payload?.length) return null

  function formatTooltipValue(item: NonNullable<DarkTooltipProps['payload']>[number]) {
    const key = String(item.dataKey ?? item.name ?? '')
    const value = item.value
    if (typeof value !== 'number') return value

    if (key === 'volume') {
      return formatVolume(value, units)
    }

    return `${kgToDisplayWeight(value, units)} ${units}`
  }

  return (
    <div
      style={{
        background: 'var(--card)',
        border: '1px solid var(--border)',
        borderRadius: '10px',
        padding: '10px 14px',
        fontSize: '12px',
      }}
    >
      <p style={{ color: 'var(--muted)', marginBottom: 4 }}>{label}</p>
      {payload.map((p, index) => (
        <p
          key={p.dataKey == null ? `${p.name ?? 'tooltip'}-${index}` : String(p.dataKey)}
          style={{ color: p.color ?? 'var(--accent)', fontWeight: 600 }}
        >
          {formatTooltipValue(p)}
        </p>
      ))}
    </div>
  )
}

interface ProgressSnapshot {
  rangeDays: number
  sessions: ProgressSessionLite[]
  sessionsTruncated: boolean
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
  const [rangeDays, setRangeDays] = useState(90)
  const [requestedRangeDays, setRequestedRangeDays] = useState(90)
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [sessionsError, setSessionsError] = useState(false)
  const [recordsError, setRecordsError] = useState(false)
  const [freshnessUncertain, setFreshnessUncertain] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const navigate = useNavigate()
  const [section, setSection] = useState('Overview')

  function handleRangeChange(days: number) {
    if (days === rangeDays) return
    setRangeDays(days)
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
  const compared = summary.exercisesCompared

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
  const issues = [...retryableIssues, ...limitNotices]
  const topMuscleSets = summary.muscles[0]?.sets || 1

  return (
    <div
      className="progress-page"
      data-testid="progress-page"
      aria-busy={loading || refreshing}
    >
      {loading && !snapshot ? (
        <ProgressLoadingSkeleton />
      ) : (
        <>
        {hasUsableData && (
        <section className="progress-board">
          <div className="progress-board-head">
            <div>
              <h1>Progress</h1>
              {!hasSessionSnapshot && (
                <p>{refreshing ? 'Loading progress' : 'Workout data is temporarily unavailable.'}</p>
              )}
            </div>

            <div className="progress-range-toggle" aria-label="Date range">
              {RANGE_OPTIONS.map(({ label, days }) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => handleRangeChange(days)}
                  aria-pressed={rangeDays === days}
                  className="progress-range-button mobile-touch-target"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

        </section>
        )}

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
          <div className="progress-analysis-grid">
            <nav className="progress-nav" aria-label="Progress sections">
              {['Overview', 'Exercises', ...(summary.muscles.length ? ['Muscles'] : [])].map(label => (
                <button key={label} type="button" aria-current={section === label ? 'location' : undefined} onClick={() => {
                  setSection(label)
                  const target = document.querySelector<HTMLElement>(`.progress-${label.toLowerCase()}`)
                  target?.focus({ preventScroll: true })
                  target?.scrollIntoView({ block: 'start' })
                }}>{label}</button>
              ))}
            </nav>
            <section tabIndex={-1} className="progress-overview" aria-label="All exercises">
              <div className="progress-hero">
                <p className="progress-hero-label">
                  <b>All exercises</b> · {formatAverageBasis(summary)}
                </p>
                <p className="progress-hero-value">
                  {summary.headlineVolume === null ? '—' : (
                    <>
                      {formatRoundedVolume(summary.headlineVolume, units)}
                      <small>{units}{summary.averageVolume === null ? '' : ' / week'}</small>
                    </>
                  )}
                </p>
                {(summary.comparable || summary.averageDelta !== null) && (
                  <p className="progress-hero-delta">
                    {summary.averageDelta !== null && <><b>{formatPercentChange(summary.averageDelta)}</b> vs {previousPeriodLabel(rangeDays)}</>}
                  </p>
                )}
                <p className="progress-hero-label progress-hero-end">Workouts</p>
                <p className="progress-hero-count progress-hero-end">{summary.workouts}</p>
                {summary.comparable && (
                  <p className="progress-hero-delta progress-hero-end">
                    <b>{formatCountChange(summary.workouts - summary.previousWorkouts)}</b>
                  </p>
                )}
              </div>
              <WeeklyVolumeChart weeks={summary.weeks} trainingWeeks={summary.trainingWeeks} average={summary.averageVolume} units={units} />
              {recent && <WeekTiles week={weekMeasure(recent.workouts, new Date(recent.at), calcVolume)} goal={weeklyGoal} units={units} />}
            </section>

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

            <section tabIndex={-1} className="progress-exercises" data-compared={compared || undefined}>
              <div className="progress-section-head">
                <h2>Exercises</h2>
                <span>best set{compared ? ` · vs ${previousPeriodLabel(rangeDays)}` : ''}</span>
              </div>
              {summary.exercises.map((row) => {
                const cells = (
                  <>
                    <span className="progress-exercise-name">{row.exerciseName}</span>
                    <span className="progress-exercise-best tabular-nums">{formatBestSet(row.best, units)}</span>
                    {compared && <span className="progress-exercise-change tabular-nums">{formatSetChange(row.change, units)}</span>}
                  </>
                )
                return (
                  <button key={row.key} type="button" className="progress-exercise-row" onClick={() => navigate(`/exercises/${row.exerciseSource}/${row.exerciseId}`, { state: { from: 'progress' } })}>
                    {cells}
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                )
              })}
            </section>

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
              <p className="text-lg font-semibold text-white">No data</p>
              <p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>
                Complete a few workouts to see your progress.
              </p>
            </div>
          </div>
        )}
        </>
      )}
    </div>
  )
}

function WeeklyVolumeChart({ weeks, trainingWeeks, average, units }: { weeks: SummaryWeek[]; trainingWeeks: number; average: number | null; units: Units }) {
  const data = weeks.map((week) => ({ ...week, axisLabel: week.current ? 'so far' : week.weekLabel }))
  const currentIndex = weeks.findIndex(({ current }) => current)
  const noVolume = weeks.every(({ volume }) => !volume)
  // Axis values next to the average label would collide with it; with no volume the scale is arbitrary.
  const tickLabel = (value: number) => value === 0 || noVolume || (average !== null && Math.abs(value - average) < average * 0.25)
    ? ''
    : formatShortVolume(value, units)
  return (
    <div className="progress-chart-frame progress-chart-frame--volume" role="img" aria-label={summarizeWeeklyVolume(weeks, trainingWeeks, average, units)}>
      <ResponsiveContainer width="100%" aspect={2.6} maxHeight={240} minWidth={1} initialDimension={{ width: 1, height: 1 }}>
        <BarChart data={data} margin={{ top: 22, right: 0, left: 0, bottom: 0 }} barCategoryGap="30%">
          <CartesianGrid stroke="rgba(244,238,232,0.1)" vertical={false} />
          <XAxis
            dataKey="axisLabel"
            tick={({ x, y, payload }: { x?: number | string; y?: number | string; payload?: { value?: unknown } }) => (
              <text
                x={Number(x)}
                y={Number(y) + 12}
                textAnchor={payload?.value === 'so far' ? 'end' : 'middle'}
                dx={payload?.value === 'so far' ? 8 : 0}
                className={payload?.value === 'so far' ? 'progress-volume-tick progress-volume-tick--now' : 'progress-volume-tick'}
              >
                {String(payload?.value ?? '')}
              </text>
            )}
            axisLine={{ stroke: 'rgba(244,238,232,0.22)' }}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={28}
          />
          <YAxis
            tickFormatter={(value) => tickLabel(Number(value))}
            tickCount={3}
            tick={{ fill: 'var(--muted-soft)', fontSize: 11.5 }}
            axisLine={false}
            tickLine={false}
            width={44}
          />
          <Tooltip content={<DarkTooltip units={units} />} cursor={{ fill: 'rgba(244,241,242,0.05)' }} />
          <Bar
            dataKey="volume"
            radius={2}
            maxBarSize={24}
            isAnimationActive={false}
            label={({ x, y, width, index }: { x?: number | string; y?: number | string; width?: number | string; index?: number }) => index === currentIndex
              ? <text x={Number(x) + Number(width)} y={Number(y) - 6} textAnchor="end" className="progress-volume-tick progress-volume-tick--now">{formatShortVolume(weeks[currentIndex]?.volume ?? 0, units)}</text>
              : null}
          >
            {data.map((week) => (
              <Cell
                key={week.weekStart}
                fill={week.current ? 'none' : 'var(--accent)'}
                stroke={week.current ? 'var(--accent)' : 'none'}
                strokeWidth={week.current ? 1.5 : 0}
              />
            ))}
          </Bar>
          {average !== null && (
            <ReferenceLine
              y={average}
              stroke="var(--muted)"
              strokeDasharray="2 4"
              label={{ value: formatShortVolume(average, units), position: 'left', className: 'progress-volume-tick progress-volume-tick--now' }}
            />
          )}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
