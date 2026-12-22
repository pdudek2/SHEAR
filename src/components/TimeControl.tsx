import { useRef, useState, type ReactNode } from 'react'
import { ArrowRightLeft, Clock } from 'lucide-react'
import { motion } from 'framer-motion'
import BottomSheet from './BottomSheet'
import { pickBudget, type CutPick } from '../shared/sessionCut'
import type { NextSessionRecommendation } from '../shared/nextSessionRecommendation'
import { finishTime, MAX_BUDGET, todayScale } from '../shared/todayScale'
import { SPRING } from '../shared/motion'

const clockLabel = (at: number) => new Date(at).toTimeString().slice(0, 5)
const deadline = (now: number, minutes: number) => Math.ceil(now / 60000) * 60000 + minutes * 60000

function asClock(min: number): CutPick {
  return { kind: 'clock', at: deadline(Date.now(), min) }
}

export function TimeControl({ value, action, onOpen }: { value: ReactNode; action: string; onOpen: () => void }) {
  return (
    <div className="time-control">
      <Clock size={16} aria-hidden="true" />
      <span className="time-control-value">{value}</span>
      <button type="button" className="time-control-action" onClick={onOpen} aria-haspopup="dialog">{action}</button>
    </div>
  )
}

// Train's dock: the time alone as the control, left of Start; its action stays in the spoken name.
export function TimeChip({ label, action, onOpen }: { label: string; action: string; onOpen: () => void }) {
  return (
    <button type="button" className="time-chip" onClick={onOpen} aria-haspopup="dialog" aria-label={`${label}, ${action}`}>
      <Clock size={16} aria-hidden="true" />
      <span>{label}</span>
    </button>
  )
}

interface TimeProps {
  today: NextSessionRecommendation
  pick: CutPick
  now: number
  minimum: number
  canMerge: boolean
  grouped: boolean
  fullSets: boolean
  onFullSets: (full: boolean) => void
  onPick: (pick: CutPick, grouped?: boolean) => void
}

export function TrainTimeControl({ today, minimum, pick, now, grouped, canMerge, fullSets, onPick, onFullSets }: TimeProps) {
  const [editing, setEditing] = useState(false)
  const drag = useRef<{ x: number; index: number } | null>(null)
  const { compression } = today
  const clock = pick?.kind === 'clock'
  const full = Math.ceil(compression.fullEstimateSec / 60)
  const chosen = pickBudget(pick, now) ?? full
  const points = todayScale(minimum, full, chosen)
  const index = points.indexOf(chosen)
  const passed = clock && pick.at <= now
  const warning = passed || !compression.fits
  const estimate = Math.round(compression.estimateSec / 60)
  const canRestore = today.breakDays !== null || today.tone === 'low'
  const duration = (min: number): CutPick => min >= full ? null : { kind: 'left', min }
  function select(min: number) {
    if (min <= MAX_BUDGET || (!clock && min === full)) onPick(clock ? asClock(min) : duration(min))
  }
  const label = (min: number) => clock ? clockLabel(min === chosen ? pick.at : deadline(now, min)) : String(min)
  return (
    <>
      <div className="today-mode">
        <button type="button" disabled={!clock && chosen > MAX_BUDGET} onClick={() => onPick(clock ? duration(chosen) : asClock(chosen))}
          aria-label={clock ? 'Finish by, switch to duration' : 'Duration, switch to finish time'}>
          {clock ? 'Finish by' : 'Duration'} <ArrowRightLeft size={15} aria-hidden />
        </button>
        <span role="status" data-warning={warning}>
          {passed ? 'Time passed' : warning ? `Minimum ${minimum} min` : clock || Math.abs(estimate - chosen) > 1 ? `~${estimate} min` : null}
        </span>
      </div>
      <div className="today-scale" role="group" aria-label="Training time" data-clock={clock}
        onPointerDown={event => {
          if (event.button === 0 && event.isPrimary) drag.current = { x: event.clientX, index: -1 }
        }}
        onPointerMove={event => {
          const start = drag.current
          if (!start || !event.isPrimary || (start.index < 0 && Math.abs(event.clientX - start.x) < 6)) return
          event.currentTarget.setPointerCapture(event.pointerId)
          const { left, width } = event.currentTarget.getBoundingClientRect()
          const next = Math.max(0, Math.min(points.length - 1, Math.floor((event.clientX - left) * points.length / width)))
          if (start.index !== next && next !== index) select(points[next]!)
          start.index = next
        }}
        onPointerUp={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}>
        {points.map((min, i) => {
          const active = i === index
          const text = label(min)
          return (
            <button type="button" key={i} aria-pressed={active}
              disabled={min > MAX_BUDGET && (clock || min !== full)}
              aria-label={`${active ? 'Edit' : 'Select'} ${clock ? 'finish time ' + text : text + ' minutes'}`}
              onClick={() => active ? setEditing(true) : select(min)}>
              <span>{text}</span>{active && !clock && <small>min</small>}
              {active && <motion.i layoutId="today-time" transition={{ type: 'spring', ...SPRING.layout }} />}
            </button>
          )
        })}
      </div>
      {(canRestore || grouped) && (
        <div className="today-options">
          {grouped && <button type="button" onClick={() => onPick(pick, false)}>Undo supersets</button>}
          {canRestore && <label className="train-time-switch">Full sets<input type="checkbox" role="switch" checked={fullSets} onChange={event => onFullSets(event.target.checked)} /></label>}
        </div>
      )}
      {editing && <TimeEditor now={now} canMerge={canMerge} grouped={grouped} clock={clock} initial={label(chosen)} minimum={minimum} onClose={() => setEditing(false)}
        onApply={(value, merge) => {
          onPick(value.kind === 'left' ? duration(value.min) : value, merge)
          setEditing(false)
        }} />}
    </>
  )
}

function TimeEditor({ now, canMerge, grouped, clock, initial, minimum, onApply, onClose }: {
  now: number
  canMerge: boolean
  grouped: boolean
  clock: boolean
  initial: string
  minimum: number
  onApply: (value: NonNullable<CutPick>, merge: boolean) => void
  onClose: () => void
}) {
  const [merge, setMerge] = useState(grouped)
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)
  const title = clock ? 'Finish by' : 'Available minutes'
  const read = (at: number): CutPick => clock ? finishTime(value, at)
    : /^\d{1,3}$/.test(value) && +value > 0 && +value <= MAX_BUDGET ? { kind: 'left', min: +value } : null
  const valid = read(now)
  return (
    <BottomSheet title={title} initialFocusRef={ref} onClose={onClose}>
      <form className="today-time-editor" onSubmit={event => {
        event.preventDefault()
        const next = read(Date.now())
        if (next) onApply(next, merge)
      }}>
        <input aria-label={title} ref={ref} type={clock ? 'time' : 'text'} inputMode={clock ? undefined : 'numeric'}
          onFocus={event => { if (!clock) event.target.select() }}
          value={value} onChange={event => setValue(event.target.value)} />
        <p role="status">{!valid ? clock ? 'Choose a time within the next four hours.' : 'Enter 1–240 minutes.'
          : (pickBudget(valid, now) ?? 0) < minimum ? `Minimum ${minimum} min` : 'Only for this workout'}</p>
        {canMerge && <label className="train-time-switch">Supersets<input type="checkbox" role="switch" checked={merge} onChange={event => setMerge(event.target.checked)} /></label>}
        <div className="train-dock-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button disabled={!valid} className="workout-set-panel-action">Apply</button>
        </div>
      </form>
    </BottomSheet>
  )
}
