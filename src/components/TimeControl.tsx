import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { ArrowRightLeft, Clock } from 'lucide-react'
import { animate, AnimatePresence, motion, useMotionValue, useTransform, type MotionValue } from 'framer-motion'
import BottomSheet from './BottomSheet'
import { pickBudget, type CutPick } from '../shared/sessionCut'
import type { NextSessionRecommendation } from '../shared/nextSessionRecommendation'
import { finishTime, isScaleDrag, MAX_BUDGET, scalePoint, todayScale } from '../shared/todayScale'
import { settleSpeed, TODAY_MOTION } from '../shared/motion'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { TodayChoice } from '../store/dashboardStore'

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

// In percent of the scale, so the mark needs no measuring.
const spring = (omega: number) => ({ type: 'spring' as const, stiffness: omega ** 2, damping: 2 * omega, mass: 1, restDelta: 0.05, restSpeed: 0.5 })

// The line under the chosen time. `hand` is where it is led, `gap` how far it still has to catch up with the finger.
function useScaleMark(rest: number, edge: number, dragging: boolean) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const hand = useMotionValue(rest)
  const gap = useMotionValue(0)
  const led = useRef(false)
  const x = useTransform(() => `${Math.max(edge, Math.min(100 - edge, hand.get() + gap.get())) - 50}%`)
  // Goes to rest from its place and speed at that moment, after a drag as after a tap.
  useLayoutEffect(() => {
    if (dragging) return
    const released = led.current
    led.current = false
    if (reduced) {
      hand.jump(rest)
      return
    }
    let velocity = hand.getVelocity()
    if (released) {
      const at = hand.get() + gap.get()
      velocity = settleSpeed(at - rest, velocity, TODAY_MOTION.mark)
      hand.jump(at)
      gap.jump(0)
    }
    const settling = animate(hand, rest, { ...spring(TODAY_MOTION.mark), velocity })
    return () => settling.stop()
  }, [hand, gap, rest, dragging, reduced])
  return {
    x,
    grab(at: number) {
      led.current = true
      const behind = hand.get() + gap.get() - at
      hand.stop()
      hand.set(at)
      gap.jump(reduced ? 0 : behind)
      if (!reduced) animate(gap, 0, spring(TODAY_MOTION.catch))
    },
    follow(at: number) { hand.set(at) },
  }
}

function ScaleMark({ x }: { x: MotionValue<string> }) {
  return <span className="today-scale-mark" aria-hidden="true"><motion.i style={{ x }} /></span>
}

interface TimeProps {
  today: NextSessionRecommendation
  choice: TodayChoice
  now: number
  minimum: number
  usual: number
  full: number
  selected: number
  canMerge: boolean
  disabled?: boolean
  // `from` is the choice a drag began with: the times passed on the way are previews of one choice, not choices.
  onPick: (pick: CutPick, grouped?: boolean, from?: TodayChoice) => void
  onBack: (from: TodayChoice) => void
}

export function TrainTimeControl({ today, minimum, usual, full, selected, choice, now, canMerge, disabled = false, onPick, onBack }: TimeProps) {
  const [editing, setEditing] = useState(false)
  const drag = useRef<{ pointer: number; x: number; y: number; left: number; width: number; index: number; min: number; from: TodayChoice | null } | null>(null)
  // The points stay put under the finger; a day that got another length replaces them.
  const [held, setHeld] = useState<{ points: number[]; index: number; usual: number; full: number } | null>(null)
  const dragged = useRef(false)
  const { compression } = today
  const { pick } = choice
  const grouped = !choice.straight
  const clock = pick?.kind === 'clock'
  const hold = held?.usual === usual && held.full === full ? held : null
  const points = hold?.points ?? todayScale(minimum, full, selected, usual)
  const index = hold?.index ?? points.indexOf(selected)
  const mark = useScaleMark((index + 0.5) * 100 / points.length, 50 / points.length, held !== null)
  const passed = clock && pick.at <= now
  const warning = passed || !compression.fits
  const estimate = Math.round(compression.estimateSec / 60)
  const blocked = (min: number) => min > MAX_BUDGET && (clock || (min !== full && min !== usual))
  const pickOf = (min: number): CutPick => clock ? asClock(min) : { kind: 'left', min }
  function select(min: number) {
    if (!blocked(min)) onPick(pickOf(min))
  }
  function preview({ min, from }: { min: number; from: TodayChoice }, at: number) {
    if (points[at] === min) onBack(from)
    else onPick(pickOf(points[at]!), undefined, from)
  }
  function follow(event: PointerEvent<HTMLElement>) {
    const start = drag.current
    if (!start || disabled || event.pointerId !== start.pointer) return
    let { from } = start
    if (!from && event.pointerType === 'mouse' && event.buttons === 0) {
      drag.current = null
      return
    }
    const grabbing = !from
    if (!from) {
      if (!isScaleDrag(event.clientX - start.x, event.clientY - start.y, 6)) return
      event.currentTarget.setPointerCapture(event.pointerId)
      const rect = event.currentTarget.getBoundingClientRect()
      from = choice
      Object.assign(start, { from, left: rect.left, width: rect.width, index, min: selected })
      setHeld({ points, index, usual, full })
    }
    if (start.width <= 0) return
    const at = Math.max(0, Math.min(1, (event.clientX - start.left) / start.width))
    if (grabbing) mark.grab(at * 100)
    else mark.follow(at * 100)
    const next = scalePoint(at, points.length)
    if (next === start.index || blocked(points[next]!)) return
    start.index = next
    setHeld({ points, index: next, usual, full })
    preview({ min: start.min, from }, next)
  }
  function release(event: PointerEvent<HTMLElement>, cancelled: boolean) {
    const start = drag.current
    if (!start || event.pointerId !== start.pointer) return
    drag.current = null
    const { from } = start
    if (!from) return
    dragged.current = true
    window.setTimeout(() => { dragged.current = false })
    setHeld(null)
    if (disabled) return
    if (cancelled) onBack(from)
    // A last move not on screen yet goes out with the release, so a Start right after it takes the same time.
    else if (start.index !== index && points[start.index] !== undefined) preview({ min: start.min, from }, start.index)
  }
  const label = (min: number) => clock ? clockLabel(min === selected ? pick.at : deadline(now, min)) : String(min)
  return (
    <>
      <div className="today-mode">
        <button type="button" disabled={disabled || (!clock && selected > MAX_BUDGET)} onClick={() => onPick(clock ? { kind: 'left', min: selected } : asClock(selected))}
          aria-label={clock ? 'Finish by, switch to duration' : 'Duration, switch to finish time'}>
          {clock ? 'Finish by' : 'Duration'} <ArrowRightLeft size={15} aria-hidden />
        </button>
        <span role="status" data-warning={warning}>
          {passed ? 'Time passed' : warning ? `Minimum ${minimum} min` : clock || Math.abs(estimate - selected) > 1 ? `~${estimate} min` : null}
        </span>
      </div>
      <div className="today-scale" role="group" aria-label="Training time" data-clock={clock}
        onPointerDown={event => {
          if (event.button === 0 && event.isPrimary && !drag.current?.from && !disabled) {
            drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: 0, width: 0, index, min: selected, from: null }
          }
        }}
        onPointerMove={follow}
        onPointerUp={event => release(event, false)}
        onPointerCancel={event => release(event, true)}
        onLostPointerCapture={event => {
          // A touch starts out captured by the label under it, whose loss to the scale bubbles up here.
          if (event.target === event.currentTarget) release(event, true)
        }}
        onClickCapture={event => {
          // Some browsers click the time under the pointer when a drag ends; keyboard clicks have no detail.
          if (dragged.current && event.detail > 0) event.stopPropagation()
        }}>
        {points.map((min, i) => {
          const active = i === index
          const text = label(min)
          return (
            <button type="button" key={i} aria-pressed={active}
              disabled={blocked(min)}
              aria-label={`${active ? 'Edit' : 'Select'} ${clock ? 'finish time ' + text : text + ' minutes'}`}
              onClick={() => active ? setEditing(true) : select(min)}>
              <span>{text}</span>{active && !clock && <small>min</small>}
            </button>
          )
        })}
        <ScaleMark x={mark.x} />
      </div>
      {grouped && (
        <div className="today-options">
          <button type="button" onClick={() => onPick(pick, false)}>Undo supersets</button>
        </div>
      )}
      <AnimatePresence>
        {editing && <TimeEditor now={now} canMerge={canMerge} grouped={grouped} clock={clock} initial={label(selected)} minimum={minimum} onClose={() => setEditing(false)}
          onApply={(value, merge) => {
            onPick(value, merge)
            setEditing(false)
          }} />}
      </AnimatePresence>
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
