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
  usual: number
  full: number
  selected: number
  canMerge: boolean
  grouped: boolean
  onPick: (pick: CutPick, grouped?: boolean) => void
}

export function TrainTimeControl({ today, minimum, usual, full, selected, pick, now, grouped, canMerge, onPick }: TimeProps) {
  const [editing, setEditing] = useState(false)
  const drag = useRef<{ x: number; index: number; left: number; width: number } | null>(null)
  const { compression } = today
  const clock = pick?.kind === 'clock'
  const points = todayScale(minimum, full, selected, usual)
  const index = points.indexOf(selected)
  const passed = clock && pick.at <= now
  const warning = passed || !compression.fits
  const estimate = Math.round(compression.estimateSec / 60)
  const blocked = (min: number) => min > MAX_BUDGET && (clock || (min !== full && min !== usual))
  function select(min: number) {
    if (!blocked(min)) onPick(clock ? asClock(min) : { kind: 'left', min })
  }
  const label = (min: number) => clock ? clockLabel(min === selected ? pick.at : deadline(now, min)) : String(min)
  return (
    <>
      <div className="today-mode">
        <button type="button" disabled={!clock && selected > MAX_BUDGET} onClick={() => onPick(clock ? { kind: 'left', min: selected } : asClock(selected))}
          aria-label={clock ? 'Finish by, switch to duration' : 'Duration, switch to finish time'}>
          {clock ? 'Finish by' : 'Duration'} <ArrowRightLeft size={15} aria-hidden />
        </button>
        <span role="status" data-warning={warning}>
          {passed ? 'Time passed' : warning ? `Minimum ${minimum} min` : clock || Math.abs(estimate - selected) > 1 ? `~${estimate} min` : null}
        </span>
      </div>
      <div className="today-scale" role="group" aria-label="Training time" data-clock={clock}
        onPointerDown={event => {
          if (event.button === 0 && event.isPrimary) {
            drag.current = { x: event.clientX, index: -1, left: 0, width: 0 }
          }
        }}
        onPointerMove={event => {
          const start = drag.current
          if (!start || !event.isPrimary || (start.index < 0 && Math.abs(event.clientX - start.x) < 6)) return
          if (start.index < 0) {
            event.currentTarget.setPointerCapture(event.pointerId)
            const rect = event.currentTarget.getBoundingClientRect()
            start.left = rect.left
            start.width = rect.width
          }
          if (start.width <= 0) return
          const next = Math.max(0, Math.min(points.length - 1, Math.floor((event.clientX - start.left) * points.length / start.width)))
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
              disabled={blocked(min)}
              aria-label={`${active ? 'Edit' : 'Select'} ${clock ? 'finish time ' + text : text + ' minutes'}`}
              onClick={() => active ? setEditing(true) : select(min)}>
              <span>{text}</span>{active && !clock && <small>min</small>}
              {active && <motion.i layoutId="today-time" transition={{ type: 'spring', ...SPRING.layout }} />}
            </button>
          )
        })}
      </div>
      {grouped && (
        <div className="today-options">
          <button type="button" onClick={() => onPick(pick, false)}>Undo supersets</button>
        </div>
      )}
      {editing && <TimeEditor now={now} canMerge={canMerge} grouped={grouped} clock={clock} initial={label(selected)} minimum={minimum} onClose={() => setEditing(false)}
        onApply={(value, merge) => {
          onPick(value, merge)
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
