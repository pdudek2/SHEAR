import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AnimatePresence, MotionConfig, animate, motion, useReducedMotion } from 'framer-motion'
import { landingToday, type LandingDay } from '../shared/landingDay'
import { CUT_LEFT_MIN } from '../shared/sessionCut'
import { pluralize } from '../lib/pluralize'

const minutes = (sec: number) => Math.round(sec / 60)
const ease = [0.22, 1, 0.36, 1] as const
const fade = (delay: number, duration = 0.2) => ({ duration, delay, ease })
const reflow = { layout: { type: 'spring', visualDuration: 0.4, bounce: 0, delay: 0.12 } } as const

function placeThumb(row: HTMLElement, layer: HTMLElement, instant: boolean) {
  const chip = row.querySelector<HTMLElement>('[aria-checked="true"]')
  const clip = chip
    ? `inset(0px ${row.clientWidth - chip.offsetLeft - chip.offsetWidth}px 0px ${chip.offsetLeft}px round 12px)`
    : 'inset(0px 100% 0px 0px round 12px)'
  animate(layer, { clipPath: clip }, instant ? { duration: 0 } : { type: 'spring', visualDuration: 0.3, bounce: 0 })
}

function Digit({ value, strong, delay }: { value: number; strong?: boolean; delay: number }) {
  return (
    <span className="landing-digit">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={value}
          initial={{ opacity: 0, y: '0.4em' }}
          animate={{ opacity: 1, y: 0, transition: fade(delay, 0.18) }}
          exit={{ opacity: 0, y: '-0.4em', transition: fade(delay, 0.14) }}
        >
          {strong ? <b>{value}</b> : value}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

// Today's version of one plan day in Train's rows; on the hero it changes the time by itself until touched. The times
// stand on the page above the list (in the app they are in the Shorten sheet) because a visitor watches the cause before the effect.
export default function LandingCompression({ day, playing: autoplay, label }: { day: LandingDay; playing: boolean; label: string }) {
  const reduceMotion = useReducedMotion()
  const usual = minutes(landingToday(day, null).fullEstimateSec)
  const shorter = useMemo(() => CUT_LEFT_MIN.filter((left) => left < usual), [usual])
  const [budget, setBudget] = useState<number | null>(() => (autoplay && !reduceMotion ? null : shorter[0] ?? null))
  // Rows and the line come in only after a change of time; the first render stands still.
  const [moved, setMoved] = useState(false)
  const [touched, setTouched] = useState(false)
  const [held, setHeld] = useState(false)
  const playing = autoplay && !touched && !held && !reduceMotion && shorter.length > 0
  const track = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLSpanElement>(null)
  const placed = useRef(false)

  // The loop stays on the longest time offered: on the example day it cuts one exercise, and the hero's line meets the page seam.
  useEffect(() => {
    if (!playing) return
    const timer = window.setTimeout(() => { setMoved(true); setBudget(budget === null ? shorter[0]! : null) }, budget === null ? 1600 : 2800)
    return () => window.clearTimeout(timer)
  }, [playing, budget, shorter])

  // The bone thumb is a second layer of the chip labels clipped to the selected chip, so the dark text flips exactly at its edge.
  useLayoutEffect(() => {
    if (track.current && thumb.current) placeThumb(track.current, thumb.current, !placed.current || !!reduceMotion)
    placed.current = true
  }, [budget, reduceMotion])

  // Chip widths follow their text, so a late web font moves them without a new choice.
  useLayoutEffect(() => {
    const row = track.current
    if (!row) return
    const widths = new Map<Element, number>()
    const observer = new ResizeObserver((entries) => {
      if (entries.some((entry) => widths.has(entry.target) && widths.get(entry.target) !== entry.contentRect.width) && thumb.current) placeThumb(row, thumb.current, true)
      for (const entry of entries) widths.set(entry.target, entry.contentRect.width)
    })
    for (const element of [row, ...row.querySelectorAll('button')]) observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const today = useMemo(() => landingToday(day, budget), [day, budget])
  const planned = day.exercises.reduce((sum, exercise) => sum + exercise.sets, 0)
  const left = today.sets.reduce((sum, sets) => sum + sets, 0)
  const items = today.blocks.flatMap((block) => block.items)
  const kept = items.filter((item) => item.sets > 0)
  const cut = items.filter((item) => item.sets === 0).sort((a, b) => a.index - b.index)
  const fits = budget === null || today.fits
  const stop = () => setTouched(true)
  const choose = (value: number | null) => { stop(); setMoved(true); setBudget(value) }

  const row = ({ index, sets }: { index: number; sets: number }, position: number) => {
    const exercise = day.exercises[index]!
    // A row is one element while it is kept and another once it is cut: it leaves at once, the rest close up, and it
    // comes in under the line after the line is drawn. Nothing crosses another row or stays in flow while it leaves.
    return (
      <motion.div
        layout="position"
        key={`${sets ? 'kept' : 'cut'}-${index}`}
        className="train-fill-row"
        data-state={sets ? undefined : 'cut'}
        initial={moved ? { opacity: 0 } : false}
        animate={{ opacity: 1, transition: fade(sets ? 0.45 : 0.56) }}
        transition={reflow}
      >
        <span className="train-fill-name">{exercise.name}</span>
        {/* A cut row's numbers are plain text: the strike is not drawn through the inline-block digit. */}
        <span className="train-fill-sets">
          {sets ? <><Digit value={sets} strong={sets < exercise.sets} delay={0.16 + position * 0.03} /> × {exercise.reps}</> : `${exercise.sets} × ${exercise.reps}`}
        </span>
        <span className="train-fill-kg">{exercise.weight > 0 && `${exercise.weight} kg`}</span>
      </motion.div>
    )
  }

  return (
    <MotionConfig reducedMotion="user">
      <section
        className={autoplay ? 'landing-today landing-today--playing' : 'landing-today'}
        aria-label={`${day.name}, today's version`}
        onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHeld(true) }}
        onPointerLeave={() => setHeld(false)}
        onTouchStart={stop}
        onFocus={stop}
      >
        <header className="landing-today-head">
          <h2>{day.name}</h2>
          <span>{label}</span>
        </header>

        {shorter.length > 0 && (
          <div ref={track} className="train-dock-time landing-time" role="radiogroup" aria-label="Time today">
            <button type="button" role="radio" aria-checked={budget === null} onClick={() => choose(null)}>
              Usual
            </button>
            {shorter.map((value) => (
              <button key={value} type="button" role="radio" aria-checked={budget === value} onClick={() => choose(value)}>
                {value} min
              </button>
            ))}
            <span ref={thumb} className="landing-time-thumb" aria-hidden="true">
              <span>Usual</span>
              {shorter.map((value) => <span key={value}>{value} min</span>)}
            </span>
          </div>
        )}
        <p className="train-dock-line" role={fits ? undefined : 'status'}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={`${budget}-${today.estimateSec}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: fade(0.08, 0.16) }}
              exit={{ opacity: 0, transition: fade(0, 0.1) }}
            >
              {fits ? (
                <>
                  <strong>~{minutes(today.estimateSec)} min</strong>
                  {' · '}{left < planned ? `${left} of ${planned}` : planned} {pluralize(planned, 'set', 'sets')}
                  {budget !== null && ' · Same weights'}
                </>
              ) : (
                <><strong>Doesn’t fit in {budget} min.</strong> The shortest version takes ~{minutes(today.estimateSec)} min.</>
              )}
            </motion.span>
          </AnimatePresence>
        </p>

        <div className="train-fill" style={{ '--rows': day.exercises.length } as CSSProperties}>
          {kept.map(row)}
          {cut.length > 0 && (
            <motion.i
              layout="position"
              className="train-fill-seam"
              aria-hidden="true"
              style={{ originX: 0 }}
              initial={moved ? { scaleX: 0 } : false}
              animate={{ scaleX: 1, transition: fade(0.38, 0.28) }}
              transition={reflow}
            />
          )}
          {cut.map(row)}
        </div>
      </section>
    </MotionConfig>
  )
}
