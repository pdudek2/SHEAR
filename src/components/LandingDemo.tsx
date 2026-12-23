import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion, motionValue, useMotionValueEvent, type MotionValue } from 'framer-motion'
import { Check } from 'lucide-react'
import RollingNumber from './RollingNumber'
import WorkoutSetPanel from './workout/WorkoutSetPanel'
import type { WorkoutSet } from '../store/workoutStore'
import { backLabel, formatPreviousSet, setPairLabel, setPanelRestLabel, setPanelStatus } from '../shared/workoutDisplay'
import { MINUTES_LEFT, WORKOUT, WORKOUT_SETS } from './landing/story'

const still = motionValue(0)
const REST_MS = 8000
const START: WorkoutSet[][] = WORKOUT.map(({ sets, weight, reps }) => Array.from({ length: sets }, () => ({ weight: String(weight), reps: String(reps), done: false })))
const logged = (all: WorkoutSet[][]) => all.flat().filter((set) => set.done).length
// The first `count` sets of the workout done, the rest open; typed numbers stay.
const logTo = (all: WorkoutSet[][], count: number) => {
  let position = 0
  return all.map((sets) => sets.map((set) => ({ ...set, done: position++ < count })))
}

function Rest({ label, onEnd }: { label: string; onEnd: () => void }) {
  const [left, setLeft] = useState(REST_MS / 1000)
  useEffect(() => {
    const timer = window.setTimeout(() => (left > 1 ? setLeft(left - 1) : onEnd()), 1000)
    return () => window.clearTimeout(timer)
  }, [left, onEnd])
  return (
    <div className="rest-timer-bar" data-variant="full" role="status" aria-live="off">
      <div className="rest-timer-progress" aria-hidden="true">
        <motion.div className="rest-timer-progress-fill" initial={{ width: '100%' }} animate={{ width: '0%' }} transition={{ duration: REST_MS / 1000, ease: 'linear' }} />
      </div>
      <div className="rest-timer-content">
        <div className="rest-timer-label">
          <span style={{ color: 'var(--muted)' }}>{label}</span>
          <span className="rest-timer-value tabular-nums">0:{String(left).padStart(2, '0')}</span>
        </div>
        <button type="button" className="rest-timer-action" onClick={onEnd} aria-label="Skip rest">Skip</button>
      </div>
    </div>
  )
}

// The 30-minute workout from the first screen, logged. The scroll logs a set at a time and so does the button; going down
// never takes a set back, going up never logs one.
export default function LandingDemo({ scroll = still, onMinutes }: { scroll?: MotionValue<number>; onMinutes: (min: number) => void }) {
  const [workout, setWorkout] = useState(START)
  const [selected, setSelected] = useState<{ exercise: number; set: number } | null>(null)
  // Which rest is running; 0 for none.
  const [resting, setResting] = useState(0)
  const endRest = useCallback(() => setResting(0), [])

  const done = logged(workout)
  const open = workout.findIndex((sets) => sets.some((set) => !set.done))
  const exercise = selected?.exercise ?? (open < 0 ? WORKOUT.length - 1 : open)
  const sets = workout[exercise]!
  const openSet = sets.findIndex((set) => !set.done)
  const current = selected?.set ?? openSet
  const panelSet = sets[current] ?? null
  const { name, last } = WORKOUT[exercise]!
  const left = MINUTES_LEFT[done]!

  const apply = (next: WorkoutSet[][]) => {
    setWorkout(next)
    onMinutes(MINUTES_LEFT[logged(next)]!)
    setSelected(null)
    setResting(0)
  }

  useMotionValueEvent(scroll, 'change', (progress) => {
    // The ends hold still, so the stage is read before the first set and after the last.
    const exact = Math.min(1, Math.max(0, (progress - 0.16) / 0.66)) * WORKOUT_SETS
    const count = Math.round(exact)
    const down = progress > (scroll.getPrevious() ?? 0)
    const now = down ? Math.max(done, count) : Math.min(done, count)
    if (now !== done) apply(logTo(workout, count))
    // Between two sets the light keeps narrowing with the scroll.
    if (now !== count) return
    const [from, to] = [MINUTES_LEFT[Math.floor(exact)]!, MINUTES_LEFT[Math.ceil(exact)]!]
    onMinutes(from + (to - from) * (exact % 1))
  })

  const change = (index: number, set: Partial<WorkoutSet>) =>
    workout.map((all, i) => (i === exercise ? all.map((old, j) => (j === index ? { ...old, ...set } : old)) : all))
  const toggle = (index: number) => {
    const next = change(index, { done: !sets[index]!.done })
    apply(next)
    if (sets[index]!.done || logged(next) === WORKOUT_SETS) return
    setResting(resting + 1)
  }

  return (
    <>
      <p className="landing-left tabular-nums"><strong>{left > 0 && '~'}<RollingNumber value={left} /></strong> min left</p>
      <section className="landing-demo workout-focus-shell" aria-label="Try logging a set">
        <div className="workout-exercise-card">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div key={exercise} className="landing-log-exercise" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.28, delay: 0.1 } }} exit={{ opacity: 0, transition: { duration: 0.14 } }}>
              <h3 className="workout-exercise-name">{name}</h3>
              <div className="workout-set-header"><span>Set</span><span>Last</span><span>Today</span><span /></div>
              <div className="workout-set-list">
                <i className="landing-set-mark" style={{ transform: `translateY(${Math.max(0, current < 0 ? sets.length - 1 : current) * 100}%)`, opacity: current < 0 ? 0 : 1 }} />
                {sets.map((set, index) => (
                  <div key={index} className="workout-set-row" data-done={set.done || undefined} data-current={index === current || undefined}>
                    <button type="button" className="workout-set-toggle" onClick={() => toggle(index)} aria-label={`${set.done ? 'Unmark' : 'Mark'} set ${index + 1}`}>
                      {set.done ? <Check size={16} /> : index + 1}
                    </button>
                    <button
                      type="button"
                      className="workout-set-values tabular-nums"
                      onClick={() => setSelected({ exercise, set: index })}
                      aria-pressed={index === current}
                      aria-label={`Edit set ${index + 1}: last ${formatPreviousSet(last, 'kg')}, today ${setPairLabel(set, 'kg')}`}
                    >
                      <span className="workout-set-previous">{formatPreviousSet(last, 'kg')}</span>
                      <span className="workout-set-today">{setPairLabel(set, 'kg')}</span>
                    </button>
                    <span />
                  </div>
                ))}
              </div>
            </motion.div>
          </AnimatePresence>
          <WorkoutSetPanel
            exerciseIndex={exercise}
            exerciseName={name}
            set={panelSet}
            title={setPanelStatus(panelSet, current, sets.length)}
            setIndex={current}
            units="kg"
            rest={resting > 0 ? <Rest key={resting} label={setPanelRestLabel(panelSet, current)} onEnd={endRest} /> : null}
            backTo={openSet >= 0 ? backLabel(openSet, null) : null}
            nextExercise={null}
            finishing={false}
            onAdjustSet={(_, index, field, delta) => setWorkout(change(index, { [field]: String(Math.max(0, Number(sets[index]![field]) + delta)) }))}
            onUpdateSet={(_, index, field, value) => setWorkout(change(index, { [field]: value }))}
            onToggleSet={(_, index) => toggle(index)}
            onClearSelection={() => setSelected(null)}
            onGoToExercise={() => {}}
            onFinish={() => apply(START)}
          />
        </div>
      </section>
    </>
  )
}
