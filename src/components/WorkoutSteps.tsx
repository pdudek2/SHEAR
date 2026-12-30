import { useEffect, useState } from 'react'
import { readExerciseSessions } from '../lib/exerciseDetailService'
import Reveal from './Reveal'
import { kgStringToDisplayWeight, type WeightUnits } from '../shared/weightUnits'
import { mainExercise, STEP_SESSION_LIMIT, stepsNote, workoutSteps } from '../shared/workoutMoments'
import type { WorkoutSummary } from '../lib/workoutService'

type HistoryRead = Awaited<ReturnType<typeof readExerciseSessions>>

export function WorkoutSteps({ uid, workout, units, expanded }: { uid: string, workout: WorkoutSummary, units: WeightUnits, expanded: boolean }) {
  const exercise = mainExercise(workout)
  const exerciseId = exercise?.exerciseId
  const source = exercise?.exerciseSource ?? 'global'
  const key = `${uid}:${source}:${exerciseId}`
  const [loaded, setLoaded] = useState<{ key: string, result: HistoryRead } | null>(null)

  useEffect(() => {
    if (!exerciseId) return
    let current = true
    void readExerciseSessions(uid, exerciseId, source, STEP_SESSION_LIMIT)
      .then((result) => { if (current) setLoaded({ key, result }) })
      .catch(() => { if (current) setLoaded(null) })
    return () => { current = false }
  }, [exerciseId, key, source, uid])

  if (!exerciseId) return null
  if (loaded?.key !== key) return null

  const steps = workoutSteps(workout, loaded.result.data, loaded.result)
  if (!steps) return null

  const formatWeight = (kg: number) => `${kgStringToDisplayWeight(String(kg), units)} ${units}`
  return <>
    {steps.best && <Reveal open={!expanded}><p className="recap-record">New best +{formatWeight(steps.delta)}</p></Reveal>}
    <Reveal open={expanded}>
      <section className="workout-steps" aria-label={`${steps.exerciseName} progress`}>
        <div
          className="workout-steps-bars"
          role="img"
          aria-label={`Top weight in the last ${steps.bars.length} sessions: ${steps.bars.map((bar) => formatWeight(bar.weight)).join(', ')}`}
        >
          {steps.bars.map((bar) => (
            <i
              key={bar.key}
              style={{ height: `${bar.height * 100}%` }}
              data-current={bar.current || undefined}
              data-record={(bar.current && steps.best) || undefined}
            />
          ))}
        </div>
        <p className="workout-steps-note">{stepsNote(steps, formatWeight)}</p>
      </section>
    </Reveal>
  </>
}
