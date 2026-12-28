import { useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { ChevronRight, Info, X } from 'lucide-react'
import { WeekTiles } from './WeekTiles'
import { LiftRow } from './LiftResults'
import BottomSheet from './BottomSheet'
import { weekCountLabel } from '../lib/workoutCopy'
import { pluralize } from '../lib/pluralize'
import { formatAverageBasis, formatCountChange, formatPercentChange, previousPeriodLabel, type AllExercisesSummary, type ExerciseSummaryRow } from '../shared/progress'
import { addLocalDays, formatWeekRange, type weekMeasure } from '../shared/week'
import { formatCompactVolume, formatShortVolume, kgToDisplayWeight, type WeightUnits } from '../shared/weightUnits'
import { barCeiling, changeCounts, changeSegments, type Change } from '../shared/results'

export function ResultsOverview({ summary, units, days, week, goal, exercises, open }: {
  summary: AllExercisesSummary; units: WeightUnits; days: number; week: ReturnType<typeof weekMeasure> | null; goal: number
  exercises: (filter: Change | null) => void; open: (row: ExerciseSummaryRow) => void
}) {
  const [picked, pick] = useState<number | null>(null)
  const [sheet, show] = useState<'week' | 'average' | null>(null)
  const { weeks, trainingWeeks, exercises: rows, averageVolume, averageDelta } = summary
  const selected = weeks.find(w => w.weekStart === picked)
  const volume = selected ? selected.volume : summary.headlineVolume
  const values = weeks.map(w => kgToDisplayWeight(w.volume, units))
  const max = barCeiling(values)
  const groups = changeCounts(rows)
  const count = groups.reduce((n, group) => n + group.count, 0)
  const label = selected ? formatWeekRange([new Date(selected.weekStart), addLocalDays(new Date(selected.weekStart), 6)])
    : averageVolume !== null ? 'Avg. weekly volume' : summary.headlineVolume === null ? 'Weekly volume' : 'Volume this week'
  return <section aria-label="All exercises" className="result-overview">
    <div className="progress-hero result-stats">
      <div>
        <button disabled={!selected && averageVolume === null} onClick={() => selected ? pick(null) : show('average')}>
          {label}{selected ? <X size={15} /> : averageVolume !== null && <Info size={14} />}
        </button>
        <strong>{volume === null ? '—' : <>{Math.round(kgToDisplayWeight(volume, units)).toLocaleString('en-US')}<small>{units}</small></>}</strong>
        {!selected && averageDelta !== null && <small>{formatPercentChange(averageDelta)} vs {previousPeriodLabel(days)}</small>}
      </div>
      <div>Workouts<strong className="progress-hero-count">{summary.workouts}{summary.limited === 'current' && '+'}</strong>
        {summary.comparable && <small className="progress-hero-delta progress-hero-end">{formatCountChange(summary.workouts - summary.previousWorkouts)}</small>}
      </div>
    </div>
    {weeks.length > 1 && <div className="weekly-bars" role="group" aria-label={`Weekly volume, ${weeks.length - 1} full weeks, ${trainingWeeks} with training. ${averageVolume === null ? '' : 'Average ' + formatCompactVolume(averageVolume, units) + ' per training week.'}`}>
      <aside>{[max, max / 2, 0].map(value => <span key={value}>{formatShortVolume(value, 'kg')}</span>)}</aside>
      <div className="week-plot">
        {averageVolume !== null && <i style={{ bottom: kgToDisplayWeight(averageVolume, units) / max * 100 + '%' }} />}
        {weeks.map((w, index) => <button key={w.weekStart} aria-label={`${w.weekLabel} · ${formatCompactVolume(w.volume, units)}`}
          aria-pressed={selected === w} data-current={w.current} onClick={() => pick(selected === w ? null : w.weekStart)}>
          <span style={{ height: values[index]! / max * 100 + '%' }} />
        </button>)}
      </div>
      <footer>{weeks[0]?.weekLabel}<span>{weeks.length > 4 && weeks[Math.floor(weeks.length / 2)]?.weekLabel}</span>This week</footer>
    </div>}
    {week && <button className="result-link" onClick={() => show('week')}><b>This week</b>{weekCountLabel(week.done, goal)} {pluralize(Math.max(goal, week.done), 'workout', 'workouts')}<ChevronRight size={16} /></button>}
    <button className="result-link best-link" onClick={() => exercises(null)}><b>Best sets</b>All {rows.length}<ChevronRight size={16} /></button>
    {count ? <>
      <small>First vs latest session · {days === 365 ? 'Year' : days + ' days'}</small>
      <div className="change-strip" aria-hidden>{changeSegments(groups).map(({ label, key, size }) => <span key={key} data-change={label} style={{ flex: size }} />)}</div>
      <div className="change-counts">{groups.map(({ label, count }) => <button key={label} disabled={!count} onClick={() => exercises(label)}>
        <b>{count}</b>{label} <ChevronRight size={14} />
      </button>)}</div>
    </> : rows.slice(0, 3).map(row => <LiftRow key={row.key} row={row} units={units} simple onClick={() => open(row)} />)}
    <AnimatePresence>
      {sheet && <BottomSheet title={sheet === 'week' ? 'This week' : 'Avg. weekly volume'} onClose={() => show(null)}>
        {sheet === 'week' && week ? <WeekTiles week={week} goal={goal} units={units} /> : <p>{formatAverageBasis(summary)}</p>}
      </BottomSheet>}
    </AnimatePresence>
  </section>
}
