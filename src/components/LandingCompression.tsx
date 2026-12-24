import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { animate, motion, motionValue, useInView, useMotionValue, useMotionValueEvent, useReducedMotion, useSpring, useTransform, type MotionValue } from 'framer-motion'
import { landingToday, type LandingDay } from '../shared/landingDay'
import { offeredMinutes } from '../shared/sessionCut'
import { pluralize } from '../lib/pluralize'
import { FOLLOW, ramp, timeAt } from './landing/story'

const still = motionValue(0)

// Where an exercise stands in one version of the day: rows above it, struck rows above it, and whether the line is above it.
interface Spot { sets: number; rows: number; cuts: number; line: number }
interface Version { left: number; spots: Spot[]; line: Spot | null }

function versionOf(day: LandingDay, budget: number | null): Version {
  const items = landingToday(day, budget).blocks.flatMap((block) => block.items)
  const kept = items.filter((item) => item.sets > 0)
  const cut = items.filter((item) => item.sets === 0).sort((a, b) => a.index - b.index)
  const spots: Spot[] = []
  kept.forEach(({ index, sets }, rows) => { spots[index] = { sets, rows, cuts: 0, line: 0 } })
  cut.forEach(({ index }, cuts) => { spots[index] = { sets: 0, rows: kept.length, cuts, line: 1 } })
  return { left: kept.reduce((sum, item) => sum + item.sets, 0), spots, line: cut.length ? { sets: 0, rows: kept.length, cuts: 0, line: 0 } : null }
}

// Everything in the list is worked out from `at`, a place between two versions, so it can stop, turn back or be led by a
// finger anywhere, and moving it neither renders React nor measures the page.
function useBetween<T, R>(at: MotionValue<number>, all: readonly T[], read: (from: T, to: T, t: number) => R): MotionValue<R> {
  return useTransform(() => {
    const place = Math.min(all.length - 1, Math.max(0, at.get()))
    const from = Math.min(Math.floor(place), Math.max(0, all.length - 2))
    return read(all[from]!, all[Math.min(from + 1, all.length - 1)]!, place - from)
  })
}
const mix = (from: number, to: number, t: number) => from + (to - from) * t
const move = (from: Spot, to: Spot, t: number) => {
  const way = ramp(0.2, 0.85, t)
  return `translateY(calc(${mix(from.rows, to.rows, way)} * var(--row) + ${mix(from.cuts, to.cuts, way)} * var(--cut-row) + ${mix(from.line, to.line, way)} * 10px))`
}
// What leaves is gone before what comes takes its place.
const shown = (from: boolean, to: boolean, t: number) => (from && to ? 1 : from ? 1 - ramp(0.05, 0.45, t) : to ? ramp(0.55, 0.95, t) : 0)
const seen = (opacity: number) => (opacity > 0 ? 'inherit' : 'hidden')

function Stacked({ at, values, value, children }: { at: MotionValue<number>; values: readonly number[]; value: number; children: React.ReactNode }) {
  const opacity = useBetween(at, values, (from, to, t) => (from === to ? Number(from === value) : from === value ? 1 - ramp(0.2, 0.7, t) : to === value ? ramp(0.3, 0.8, t) : 0))
  const y = useBetween(at, values, (from, to, t) => (from === to ? '0em' : `${from === value ? -0.6 * ramp(0.1, 0.65, t) : 0.6 * (1 - ramp(0.35, 0.9, t))}em`))
  return <motion.span style={{ opacity, y, visibility: useTransform(opacity, seen) }}>{children}</motion.span>
}

function Row({ at, exercise, spots }: { at: MotionValue<number>; exercise: LandingDay['exercises'][number]; spots: Spot[] }) {
  const keptOpacity = useBetween(at, spots, (from, to, t) => shown(from.sets > 0, to.sets > 0, t))
  const cutOpacity = useBetween(at, spots, (from, to, t) => shown(!from.sets, !to.sets, t))
  // A row that changes sides leaves from its old place and comes in at the new one; nothing crosses the line.
  const keptMove = useBetween(at, spots, (from, to, t) => move(from.sets ? from : to, to.sets ? to : from, t))
  const cutMove = useBetween(at, spots, (from, to, t) => move(from.sets ? to : from, to.sets ? from : to, t))
  const fewer = (spot: Spot) => spot.sets > 0 && spot.sets < exercise.sets
  const struck = useBetween(at, spots, (from, to, t) => mix(Number(fewer(from) || (!from.sets && fewer(to))), Number(fewer(to) || (!to.sets && fewer(from))), ramp(0.3, 0.8, t)))
  // A cut exercise keeps the number it left with while it fades.
  const values = spots.map((spot, i) => spot.sets || spots.slice(i).find((next) => next.sets)?.sets || exercise.sets)
  const kg = exercise.weight > 0 && `${exercise.weight} kg`
  return (
    <>
      <motion.div className="train-fill-row" style={{ transform: keptMove, opacity: keptOpacity, visibility: useTransform(keptOpacity, seen) }}>
        <span className="train-fill-name">{exercise.name}</span>
        <span className="train-fill-sets">
          <motion.span className="today-previous-sets" style={{ opacity: struck, '--struck': struck, visibility: useTransform(struck, seen) } as never}>{exercise.sets}</motion.span>
          <span className="landing-digit">
            {[...new Set(values)].map((value) => <Stacked key={value} at={at} values={values} value={value}>{value < exercise.sets ? <b>{value}</b> : value}</Stacked>)}
          </span> × {exercise.reps}
        </span>
        <span className="train-fill-kg">{kg}</span>
      </motion.div>
      <motion.div className="train-fill-row" data-state="cut" style={{ transform: cutMove, opacity: cutOpacity, visibility: useTransform(cutOpacity, seen) }}>
        <span className="train-fill-name">{exercise.name}</span>
        <span className="train-fill-sets">{exercise.sets} × {exercise.reps}</span>
        <span className="train-fill-kg">{kg}</span>
      </motion.div>
    </>
  )
}

function Line({ at, versions }: { at: MotionValue<number>; versions: Version[] }) {
  const count = versions[0]!.spots.length
  const lines = versions.map((version) => version.line)
  const transform = useBetween(at, lines, (from, to, t) => {
    // A new line comes up under the last row as the rows close.
    const under = { sets: 0, rows: count, cuts: 0, line: 0 }
    return from || to ? `${move(from ?? under, to ?? under, t)} scaleX(${mix(Number(!!from), Number(!!to), ramp(0.3, 0.85, t))})` : 'scaleX(0)'
  })
  return <motion.i className="train-fill-seam" aria-hidden="true" style={{ transform }} />
}

function Time({ at, index, min, active, onChoose }: { at: MotionValue<number>; index: number; min: number; active: boolean; onChoose: () => void }) {
  const near = useTransform(() => ramp(0, 1, 1 - Math.abs(at.get() - index)))
  const large = useTransform(near, (n) => ramp(0.35, 0.65, n))
  const small = useTransform(large, (n) => 1 - n)
  return (
    <button type="button" role="radio" aria-checked={active} aria-label={`${min} minutes`} onClick={onChoose}>
      <motion.span style={{ opacity: small, scale: useTransform(near, (n) => 1 + 0.8 * n) }}>{min}</motion.span>
      <motion.span data-large style={{ opacity: large, scale: useTransform(near, (n) => (1 + 0.8 * n) / 1.8) }}>{min}<small>min</small></motion.span>
    </button>
  )
}

interface Props {
  day: LandingDay
  // The time changes by itself until touched: over and over on the first screen, once on a pasted plan.
  playing: 'loop' | 'once'
  ready?: boolean
  // The scroll through the first screen, 0 to 1, takes the time from the whole day to the shortest.
  scroll?: MotionValue<number>
  // Minutes for the light: between two times too, so the light and the list move as one.
  onMinutes?: (min: number) => void
}

// Today's version of one plan day, on Train's scale and in its rows. The last of the clock, the scroll and the hand decides.
export default function LandingCompression({ day, playing: play, ready = true, scroll, onMinutes }: Props) {
  const reduceMotion = useReducedMotion()
  const points = useMemo(() => [...offeredMinutes((left) => landingToday(day, left))].reverse().concat(Math.ceil(landingToday(day, null).fullEstimateSec / 60)), [day])
  const whole = points.length - 1
  const versions = useMemo(() => points.map((min, index) => versionOf(day, index === whole ? null : min)), [day, points, whole])
  const planned = versions[whole]!.left
  const start = reduceMotion ? Math.max(0, whole - 1) : whole

  // `aim` is where the clock, the scroll or the hand points; the list follows it with the light's own spring.
  const aim = useMotionValue(start)
  const soft = useSpring(aim, FOLLOW)
  const at = reduceMotion ? aim : soft
  const [chosen, setChosen] = useState(start)
  const [touched, setTouched] = useState(false)
  const [held, setHeld] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const ref = useRef<HTMLElement>(null)
  const inView = useInView(ref, { amount: play === 'loop' ? 0.6 : 0.3 })
  const playing = inView && ready && !touched && !held && !scrolled && !reduceMotion && whole > 0 && (play === 'loop' || chosen === whole)
  const drag = useRef<{ x: number; moving: boolean } | null>(null)

  const minutesAt = useCallback((index: number) => {
    const low = Math.min(whole, Math.max(0, Math.floor(index)))
    return mix(points[low]!, points[Math.min(whole, low + 1)]!, index - low)
  }, [points, whole])
  useMotionValueEvent(aim, 'change', (index) => {
    setChosen(Math.round(index))
    onMinutes?.(minutesAt(index))
  })
  useEffect(() => onMinutes?.(minutesAt(aim.get())), [onMinutes, minutesAt, aim])

  const go = useCallback((index: number, duration: number) => {
    aim.stop()
    if (reduceMotion) aim.set(index)
    else animate(aim, index, { duration, ease: [0.45, 0, 0.25, 1] })
  }, [aim, reduceMotion])

  // The loop stays on the longest time offered: on the example day it cuts one exercise.
  useEffect(() => {
    if (!playing) return
    const timer = window.setTimeout(() => go(chosen === whole ? whole - 1 : whole, 1.1), chosen !== whole ? 3600 : play === 'loop' ? 3000 : 450)
    return () => window.clearTimeout(timer)
  }, [playing, chosen, whole, play, go])

  // The day may already stand shorter when the scroll begins; it waits there until the scroll gets as far.
  const ahead = useRef<number | null>(null)
  const first = useRef(whole)
  useMotionValueEvent(scroll ?? still, 'change', (progress) => {
    if (progress <= 0.01) {
      if (ahead.current !== null) go(whole, 0.4)
      ahead.current = null
      setScrolled(false)
      return
    }
    if (ahead.current === null) {
      ahead.current = aim.get()
      // On a narrow screen the scroll goes on from the time the list shows, so the first swipe already moves it.
      first.current = window.innerWidth < 1024 ? Math.max(1, Math.round(aim.get())) : whole
    }
    const min = timeAt(first.current < whole ? 0.1 + 0.9 * progress : progress, points.slice(0, first.current + 1).reverse())
    const high = Math.max(1, points.findIndex((point) => point >= min))
    const index = whole ? high - 1 + (min - points[high - 1]!) / (points[high]! - points[high - 1]!) : 0
    setScrolled(true)
    aim.stop()
    if (index <= ahead.current) ahead.current = whole
    aim.set(Math.min(index, ahead.current))
  })

  const stop = () => setTouched(true)
  const choose = (index: number) => { stop(); go(index, 0.5) }
  const list = useMemo(() => [
    ...day.exercises.map((exercise, index) => <Row key={index} at={at} exercise={exercise} spots={versions.map((version) => version.spots[index]!)} />),
    <Line key="line" at={at} versions={versions} />,
  ], [at, day, versions])
  const mark = useTransform(at, (index) => `translateX(${index * 100}%)`)

  return (
    <section
      ref={ref}
      className="landing-today"
      aria-label={`${day.name}, today's version`}
      onPointerEnter={(event) => { if (event.pointerType === 'mouse' && play === 'loop') setHeld(true) }}
      onPointerLeave={() => setHeld(false)}
      onTouchStart={stop}
      onFocus={stop}
    >
      <header className="landing-today-head">
        <h2>{day.name}</h2>
        <Count at={at} left={versions.map((version) => version.left)} planned={planned} />
      </header>

      {whole > 0 && (
        <div className="today-scale landing-scale" role="radiogroup" aria-label="Time today" style={{ '--times': points.length } as CSSProperties}
          onPointerDown={(event) => { if (event.isPrimary && event.button === 0) drag.current = { x: event.clientX, moving: false } }}
          onPointerMove={(event) => {
            const from = drag.current
            if (!from || !event.isPrimary || (!from.moving && Math.abs(event.clientX - from.x) < 6)) return
            if (!from.moving) event.currentTarget.setPointerCapture(event.pointerId)
            from.moving = true
            stop()
            const { left, width } = event.currentTarget.getBoundingClientRect()
            aim.stop()
            aim.set(Math.max(0, Math.min(whole, ((event.clientX - left) / width) * points.length - 0.5)))
          }}
          onPointerUp={() => {
            const moving = drag.current?.moving
            drag.current = null
            if (moving) go(Math.round(aim.get()), 0.3)
          }}
          onPointerCancel={() => { drag.current = null; go(Math.round(aim.get()), 0.3) }}
        >
          {points.map((min, index) => <Time key={min} at={at} index={index} min={min} active={index === chosen} onChoose={() => choose(index)} />)}
          <motion.span className="landing-mark" aria-hidden="true" style={{ transform: mark }}><i /></motion.span>
        </div>
      )}

      <div className="train-fill" style={{ '--rows': day.exercises.length } as CSSProperties}>
        {list}
      </div>
    </section>
  )
}

function Count({ at, left, planned }: { at: MotionValue<number>; left: number[]; planned: number }) {
  const opacity = useBetween(at, left, (from, to, t) => shown(from < planned, to < planned, t))
  const all = useBetween(at, left, (from, to, t) => shown(from === planned, to === planned, t))
  const sets = pluralize(planned, 'set', 'sets')
  return (
    <p aria-live="off">
      <motion.span style={{ opacity: all, visibility: useTransform(all, seen) }}><strong>{planned}</strong> {sets}</motion.span>
      <motion.span style={{ opacity, visibility: useTransform(opacity, seen) }}>
        <strong className="landing-digit">{[...new Set(left)].filter((value) => value < planned).map((value) => <Stacked key={value} at={at} values={left} value={value}>{value}</Stacked>)}</strong> of {planned} {sets}
      </motion.span>
    </p>
  )
}
