import { flushSync } from 'react-dom'
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react'
import type { ExerciseSummaryRow } from '../shared/progress'
import { chartPoints, describeChange, liftChart, liftDetail, measureSet, shortDate, sortOptions, visibleLifts, type ResultsView } from '../shared/results'
import type { WeightUnits } from '../shared/weightUnits'
import { pluralize } from '../lib/pluralize'
import { ResultPicker } from './ResultPicker'

type Props = {
  view: ResultsView
  update: (next: Partial<ResultsView>) => void
  units: WeightUnits
}

function Line({ values, large, onSelect, whole }: {
  values: number[]; large?: boolean; onSelect?: (index: number) => void; whole?: boolean
}) {
  const { markers, viewBox, select, line, ticks } = chartPoints(values, large, whole)
  return <svg className={large ? 'lift-line' : 'mini-line'} viewBox={viewBox}
    aria-hidden={!large} aria-label={large ? values.join(', ') : undefined}
    onClick={onSelect && (event => {
      const box = event.currentTarget.getBoundingClientRect()
      const index = select(event.clientX - box.left, event.clientY - box.top, box.width, box.height)
      if (index !== null) onSelect(index)
    })}>
    {large && ticks.map(({ value, y }) => <g key={value}>
      <text x={-23} y={y + 4} textAnchor="end" fill="currentColor" fontSize="13">{value.toLocaleString('en-US')}</text>
      <path d={`M-12 ${y}h310`} stroke="var(--border)" />
    </g>)}
    <polyline points={line} fill="none" stroke="var(--puls-bone)" strokeWidth={large ? 2.2 : 8} />
    {markers.map(({ x, y }, i) => <circle key={i} cx={x} cy={y} r={large ? 4 : 11} fill="var(--puls-bone)" stroke="var(--bg)" />)}
  </svg>
}

export function LiftRow({ row, units, onClick, simple }: {
  row: ExerciseSummaryRow; units: WeightUnits; onClick: () => void; simple?: boolean
}) {
  const latest = row.history.at(-1)!
  const chart = !simple && row.change && liftChart(row, 'load', units).trend
  return <button className="progress-exercise-row lift-row" onClick={onClick}>
    <span>{row.exerciseName}{!simple && <small>{shortDate(latest.finishedAt)} · {row.sessions} {pluralize(row.sessions, 'session', 'sessions')}</small>}</span>
    {chart && chart.length > 1 && <Line values={chart} />}
    <span>{measureSet(row.best, units, row.assisted)}{!simple && row.change && <small>{describeChange(row.change, units)}</small>}</span>
    <ChevronRight size={16} />
  </button>
}

export function LiftList({ rows, view, update, units, open }: Props & { rows: ExerciseSummaryRow[]; open: (row: ExerciseSummaryRow) => void }) {
  const comparable = rows.some(row => row.change)
  const list = visibleLifts(rows, view)
  const first = rows[0]?.history[0]
  const single = first && rows.every(row => row.sessions === 1 && row.history[0]?.workoutId === first.workoutId)
  return <section className="progress-exercises lift-list">
    <div className="lift-tools">
      <label><Search size={19} /><input type="search" aria-label="Find exercise" placeholder="Find exercise" value={view.search}
        onChange={event => update({ search: event.target.value })} /></label>
      <ResultPicker title="Sort by" value={!comparable && view.sort === 'Biggest gain' ? 'Recent' : view.sort} options={sortOptions(comparable)} onChange={sort => update({ sort })} />
    </div>
    <div className="result-heading">
      <h2>{list.length} {pluralize(list.length, 'exercise', 'exercises')}</h2>
      {view.filter ? <button onClick={() => update({ filter: null })}>{view.filter} <X size={15} /></button>
        : <small>{single ? [shortDate(first.finishedAt), first.label].filter(Boolean).join(' · ') : comparable ? 'Latest vs first session' : ''}</small>}
    </div>
    {list.map(row => <LiftRow key={row.key} row={row} units={units} simple={single} onClick={() => open(row)} />)}
    {!list.length && <button className="result-option" onClick={() => update({ search: '', filter: null })}>Clear filters</button>}
  </section>
}

export function LiftDetail({ row, units, view, update, range, workout }: Props & {
  row: ExerciseSummaryRow; range: React.ReactNode; workout?: (id: string) => void
}) {
  const detail = liftDetail(row, view.metric, units)
  const expanded = view.open ?? (row.sessions === 1 ? [row.history[0]!.workoutId] : [])
  const toggle = (id: string) => update({ open: expanded.includes(id) ? expanded.filter(item => item !== id) : [...expanded, id] })
  return <section className="lift-detail">
    <h1>{row.exerciseName}</h1>
    <p>{detail.subtitle}</p>
    <div className="lift-controls">
      {detail.hasVolume ? <div className="result-switch" role="group" aria-label="Chart measure">
        <button aria-pressed={!detail.volume} onClick={() => update({ metric: 'load' })}>{detail.name}</button>
        <button aria-pressed={detail.volume} onClick={() => update({ metric: 'volume' })}>Volume</button>
      </div> : <strong>{detail.name}</strong>}
      {range}
    </div>
    <div className="result-heading lift-value">
      <h2>{detail.value.split(' ')[0]} <small>{detail.value.split(' ').slice(1).join(' ')}</small></h2>
      <small>{detail.difference}</small>
    </div>
    {!!detail.trend.length && <div className="lift-graph">
      <Line values={detail.trend} whole={detail.name === 'Reps'} large onSelect={index => {
        const id = row.history[index]!.workoutId
        flushSync(() => update({ open: [id] }))
        document.getElementById('lift-' + id)?.scrollIntoView({ block: 'center' })
      }} />
      <div><span>{detail.start}</span>{detail.start !== detail.end && <span>{detail.end}</span>}</div>
    </div>}
    <div className="result-heading"><h2>Sessions</h2><small>{detail.volume ? 'Volume' : 'Best set'}{row.sessions > 1 && ' · vs last time'}</small></div>
    {detail.sessions.map(session => {
      const open = expanded.includes(session.workoutId)
      return <div key={session.workoutId} id={'lift-' + session.workoutId} className="lift-session">
        <button className="lift-row" aria-expanded={open} onClick={() => toggle(session.workoutId)}>
          <span>{session.date}<small>{session.label && session.label + ' · '}{session.totalSets} {pluralize(session.totalSets, 'set', 'sets')}</small></span>
          <span>{session.value}{session.difference && <small>{session.difference}</small>}</span>
          <ChevronDown size={16} />
        </button>
        {open && <>
          {session.sets?.map((set, index) => <p key={index}>Set {index + 1}<span>{measureSet(set, units, row.assisted)}</span></p>)}
          {workout && <button className="view-workout" onClick={() => workout(session.workoutId)}>View workout <ChevronRight size={16} /></button>}
        </>}
      </div>
    })}
  </section>
}
