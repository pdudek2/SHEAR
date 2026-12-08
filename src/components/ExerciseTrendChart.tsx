import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { ExerciseSession } from '../lib/exerciseDetailService'
import { strengthChartScale } from '../shared/progress'
import { formatCompactVolume, kgToDisplayWeight } from '../lib/weightUnits'
import type { Units } from '../lib/userProfile'

type Metric = 'weight' | 'volume' | 'reps'
const RANGES = [{ label: '30 days', days: 30 }, { label: '90 days', days: 90 }, { label: 'Year', days: 365 }]
const DAY = 86_400_000

// A bodyweight exercise logs no weight, so it charts reps instead.
export function ExerciseTrendChart({ sessions, units }: { sessions: ExerciseSession[]; units: Units }) {
  const weighted = sessions.some((session) => session.bestSetWeight > 0)
  const metrics: Metric[] = weighted ? ['weight', 'volume'] : ['reps']
  const [chosen, setChosen] = useState<Metric>('weight')
  const metric = metrics.includes(chosen) ? chosen : metrics[0]!
  const [days, setDays] = useState(90)
  const [now] = useState(() => Date.now())

  const value = (session: ExerciseSession) => metric === 'weight' ? session.bestSetWeight : metric === 'volume' ? session.totalVolume : session.bestSetReps
  const format = (v: number) => metric === 'weight' ? `${kgToDisplayWeight(v, units)} ${units}` : metric === 'volume' ? formatCompactVolume(v, units) : `${v} reps`
  const points = sessions
    .filter((session) => session.startedAt >= now - days * DAY && value(session) > 0)
    .reverse()
    .map((session) => ({ date: new Date(session.startedAt).toLocaleDateString('en-US', { day: 'numeric', month: 'short' }), value: value(session) }))
  const values = points.map((point) => point.value)
  const scale = strengthChartScale(values, 3, metric === 'reps')
  const first = values[0] ?? 0
  const latest = values.at(-1) ?? 0
  const delta = latest - first

  return (
    <section className="exercise-detail-panel exercise-detail-trend exercise-trend">
      <div className="exercise-trend-controls">
        {metrics.length > 1 ? (
          <div className="flat-tabs" role="group" aria-label="Chart measure">
            {metrics.map((item) => (
              <button key={item} type="button" aria-pressed={metric === item} onClick={() => setChosen(item)}>
                {item === 'weight' ? 'Weight' : 'Volume'}
              </button>
            ))}
          </div>
        ) : <span className="exercise-trend-single">Reps</span>}
        <div className="progress-range-toggle" aria-label="Date range">
          {RANGES.map((range) => (
            <button key={range.days} type="button" className="progress-range-button mobile-touch-target" aria-pressed={days === range.days} onClick={() => setDays(range.days)}>
              {range.label}
            </button>
          ))}
        </div>
      </div>
      {points.length === 0 ? (
        <p className="progress-muted-copy">No workouts in this date range</p>
      ) : (
        <>
          <div className="exercise-detail-panel-head">
            <h2 className="section-title">Latest {format(latest)}</h2>
            <p className="tabular-nums">
              {points.length > 1 && (delta ? `${delta > 0 ? '+' : '−'}${format(Math.abs(delta))} since ${points[0]!.date} · ` : `No change since ${points[0]!.date} · `)}
              max {format(Math.max(...values))}
            </p>
          </div>
          <div className="progress-chart-frame progress-chart-frame--strength" role="img" aria-label={`${metric} over ${points.length} sessions, latest ${format(latest)}`}>
            <ResponsiveContainer width="100%" aspect={1.75} maxHeight={320} minWidth={1} initialDimension={{ width: 1, height: 1 }}>
              <AreaChart data={points} margin={{ top: 12, right: 10, left: 0, bottom: 8 }}>
                <defs>
                  <linearGradient id="exercise-trend-fade" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="var(--accent)" stopOpacity={0.16} />
                    <stop offset="1" stopColor="var(--accent)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(244,241,242,0.05)" vertical={false} />
                <XAxis dataKey="date" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} tickMargin={10} interval="preserveStartEnd" />
                <YAxis
                  tick={{ fill: 'var(--muted)', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => metric === 'weight' ? String(kgToDisplayWeight(Number(v), units)) : metric === 'volume' ? formatCompactVolume(Number(v), units).replace(` ${units}`, '') : String(v)}
                  width={56}
                  domain={[scale.lo, scale.hi]}
                  ticks={scale.ticks}
                />
                <Tooltip
                  cursor={{ stroke: 'rgba(244,241,242,0.2)' }}
                  content={({ active, payload, label }) => active && payload?.length ? (
                    <div className="exercise-trend-tip"><p>{label}</p><strong>{format(Number(payload[0]!.value))}</strong></div>
                  ) : null}
                />
                <Area type="monotone" dataKey="value" stroke="var(--accent)" strokeWidth={2} fill="url(#exercise-trend-fade)" dot={{ r: 2.5, fill: 'var(--accent)', strokeWidth: 0 }} activeDot={{ r: 4.5, fill: 'var(--accent)', strokeWidth: 0 }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </section>
  )
}
