import { useState, type ReactNode } from 'react'
import { ChevronRight, Info, X } from 'lucide-react'
import { AnimatePresence } from 'framer-motion'
import { counted, muscleReport, type MuscleProps } from '../shared/muscles'
import { shortDate } from '../shared/results'
import { getMuscleLabel } from '../lib/exerciseLabels'
import BottomSheet from './BottomSheet'

export function MuscleResults({ summary, view, update, open, select, range, workout }: MuscleProps & { range: ReactNode }) {
  const [info, setInfo] = useState(false)
  const { muscle, week } = view
  const { rows, count, label, unit, basis, bars, peak, current, average, lifts, example, workouts } = muscleReport(summary, muscle, week)
  const legend = <div className="muscle-legend">
    <span>{muscle && counted(count.primary) + ' '}{muscle ? 'primary' : 'Primary'}</span>
    <span className="assist">{muscle ? counted(count.assisting) + ' assisting' : 'Assisting × ½'}</span>
    <button aria-label="How sets are counted" onClick={() => setInfo(true)}><Info size={16} /></button>
  </div>
  return <section className={'muscle-board' + (muscle ? ' lift-detail' : '')} aria-label="Sets per muscle group">
    {muscle ? <>
      <div className="result-heading"><h1>{getMuscleLabel(muscle)}</h1>{range}</div>
      <div className="result-heading lift-value"><h2>{counted(count.sets)}<small>sets</small></h2>
        <button disabled={average || week === null} onClick={() => update({ week: null })}>{label}{week !== null && <X size={15} />}</button>
      </div>
      {legend}
      {bars.length > 1 && <div className="weekly-bars">
        <aside><span>{peak}</span><span>{peak / 2}</span><span>0</span></aside>
        <div className="week-plot">
          {bars.map(bar => <button key={bar.weekStart} aria-label={bar.weekLabel + ' · ' + counted(bar.sets) + ' sets'}
            aria-pressed={bar.selected} onClick={() => update({ week: bar.selected ? null : bar.weekStart })}>
            <span style={{ height: bar.sets / peak * 100 + '%' }}>
              <em style={{ height: bar.assisting / (bar.sets || 1) * 100 + '%' }} />
            </span>
          </button>)}
        </div>
        <footer>{bars[0]!.weekLabel}{bars.length > 3 && <span>{bars[Math.floor(bars.length / 2)]!.weekLabel}</span>}<span>Now</span></footer>
      </div>}
      <div className="result-heading"><h2>Exercises</h2><small>{unit}</small></div>
      {lifts.map(({ row, primary, sets, detail, ids }) => <button className="lift-row" key={row.key} onClick={() => open(row, average ? undefined : ids)}>
        <span>{row.exerciseName}<small className={primary ? 'role' : 'role assist'}>{detail}</small></span>
        <span>{counted(sets)}</span><ChevronRight size={16} />
      </button>)}
      {!lifts.length && <p role="status">No sets</p>}
    </> : <>
      {summary.trainingWeeks > 0 && <div className="result-switch">
        <button aria-pressed={average} onClick={() => update({ week: null })}>Weekly average</button>
        <button aria-pressed={!average && current === week} onClick={() => update({ week: current })}>This week</button>
      </div>}
      {legend}
      <div className="result-heading"><span>{average ? basis : week === current ? 'Week so far' : label}</span><small>{unit}</small></div>
      {rows.map(row => <button key={row.muscle} className="muscle-row" onClick={() => select(row.muscle)}>
        {row.label}<i><span style={{ width: row.primary / rows[0]!.sets * 100 + '%' }} /><em style={{ width: row.assisting / rows[0]!.sets * 100 + '%' }} /></i>
        <b>{counted(row.sets)}</b><ChevronRight size={16} />
      </button>)}
      {!rows.length && <p role="status">No data</p>}
      {!average && workouts.length > 0 && <><div className="result-heading"><h2>Contributing workouts</h2></div>
        {workouts.map(w => <button key={w.id} className="lift-row" onClick={() => workout(w.id)}>
          <span>{w.label}<small>{shortDate(w.date)}</small></span><span>{w.sets} {w.sets === 1 ? 'set' : 'sets'}</span><ChevronRight size={16} />
        </button>)}
      </>}
    </>}
    <AnimatePresence>{info && <BottomSheet title="How sets are counted" onClose={() => setInfo(false)}>
      <div className="set-formula">
        <p>Primary × 1 · Assisting × ½</p>
        {example && <><b>{example.name} · {example.sets} {example.sets === 1 ? 'set' : 'sets'}</b>
          {example.groups.map((group, i) => <div key={group}><span className={i ? 'role assist' : 'role'}>{getMuscleLabel(group)}</span>
            <small>{example.sets} × {i ? '½' : '1'}</small><b>{example.sets * (i ? 0.5 : 1)}</b></div>)}</>}
        {average && <p>{basis}</p>}
        <button onClick={() => setInfo(false)}>Done</button>
      </div>
    </BottomSheet>}</AnimatePresence>
  </section>
}
