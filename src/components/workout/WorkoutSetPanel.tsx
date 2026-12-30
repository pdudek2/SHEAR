import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { workoutClick } from '../../shared/workoutPress'
import type { WorkoutSet } from '../../store/workoutStore'
import type { Units } from '../../lib/userProfile'
import WeightInput from './WeightInput'
import { selectOnRetap } from './sessionHelpers'
import {
  displayWeightDeltaToKg,
  displayWeightStringToKg,
  kgStringToDisplayWeight,
} from '../../lib/weightUnits'
import { weightStep } from '../../shared/weightUnits'
import { acceptSetInput } from '../../shared/setInput'
import { canMove } from './setRoom'
import { useSyncMobileFocus } from '../MobileInteractionProvider'

interface WorkoutSetPanelProps {
  exerciseIndex: number
  exerciseName: string
  // Which exercise and set the numbers go to.
  title: string | null
  set: WorkoutSet | null
  setIndex: number
  units: Units
  rest: ReactNode
  hint?: ReactNode
  // "Back to …" from a logged set, or null when nothing is open.
  backTo: string | null
  nextExercise: { index: number; name: string } | null
  finishing: boolean
  onAdjustSet: (exerciseIndex: number, setIndex: number, field: 'weight' | 'reps', delta: number) => void
  onUpdateSet: (exerciseIndex: number, setIndex: number, field: 'weight' | 'reps', value: string) => void
  onToggleSet: (exerciseIndex: number, setIndex: number) => void
  onClearSelection: () => void
  onGoToExercise: (exerciseIndex: number) => void
  onFinish: () => void
}

function Stepper({ label, step, onStep }: { label: string; step: number; onStep: (delta: number) => void }) {
  return (
    <button type="button" className="workout-set-step" onClick={() => onStep(step)} aria-label={`Adjust ${label} by ${step}`}>
      <span className="step-symbol" aria-hidden="true">{step > 0 ? '+' : '−'}</span>
      <span className="step-delta">{step > 0 ? `+${step}` : `−${-step}`}</span>
    </button>
  )
}

// The number gives a little in the direction of the step, from wherever the previous tap left it.
function StepField({ value, steppedRef, children }: { value: string; steppedRef: RefObject<number>; children: ReactNode }) {
  const field = useRef<HTMLLabelElement>(null)
  useLayoutEffect(() => {
    const direction = steppedRef.current
    steppedRef.current = 0
    const input = field.current?.querySelector('input') ?? null
    if (direction && canMove(input)) input.animate([{ translate: `0 ${-3 * direction}px`, offset: 0.25 }, { translate: '0 0' }], { duration: 175, easing: 'ease-out' })
  }, [value, steppedRef])
  return <label ref={field}>{children}</label>
}

export default function WorkoutSetPanel({
  exerciseIndex,
  exerciseName,
  title,
  set,
  setIndex,
  units,
  rest,
  hint,
  backTo,
  nextExercise,
  finishing,
  onAdjustSet,
  onUpdateSet,
  onToggleSet,
  onClearSelection,
  onGoToExercise,
  onFinish,
}: WorkoutSetPanelProps) {
  const syncMobileFocus = useSyncMobileFocus()
  const onAction = workoutClick(() => {
    if (!set) return nextExercise ? onGoToExercise(nextExercise.index) : onFinish()
    if (set.done) return onClearSelection()
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    syncMobileFocus()
    onToggleSet(exerciseIndex, setIndex)
  })
  const setNumber = setIndex + 1
  const steppedWeight = useRef(0)
  const steppedReps = useRef(0)
  const stepWeight = (delta: number) => {
    steppedWeight.current = Math.sign(delta)
    onAdjustSet(exerciseIndex, setIndex, 'weight', displayWeightDeltaToKg(delta, units))
  }
  const stepReps = (delta: number) => {
    steppedReps.current = Math.sign(delta)
    onAdjustSet(exerciseIndex, setIndex, 'reps', delta)
  }
  // A new set mounts fresh fields, so focus and a half-typed value never carry over to it.
  const setKey = set?.clientId ?? setIndex

  return (
    <section className="workout-set-panel" aria-label="Current set">
      {rest ?? (title && (
        <div className="workout-set-panel-status" data-plain={(set && !set.done) || undefined}>
          <strong>{title}</strong>
        </div>
      ))}

      {hint}
      {set ? (
        <div className="workout-set-panel-row">
          <div className="workout-set-panel-nums">
            <div className="workout-set-num">
              <Stepper label="weight" step={-weightStep(units)} onStep={stepWeight} />
              <StepField key={`${setKey}:weight`} value={set.weight} steppedRef={steppedWeight}>
                <WeightInput
                  placeholder="—"
                  units={units}
                  value={kgStringToDisplayWeight(set.weight, units)}
                  onValueChange={(value) => { steppedWeight.current = 0; onUpdateSet(exerciseIndex, setIndex, 'weight', displayWeightStringToKg(value, units)) }}
                  onFocus={(event) => event.currentTarget.select()}
                  aria-label={`Weight, ${exerciseName}, set ${setNumber}, ${units}`}
                />
                <small>{units}</small>
              </StepField>
              <Stepper label="weight" step={weightStep(units)} onStep={stepWeight} />
            </div>
            <i aria-hidden="true" />
            <div className="workout-set-num">
              <Stepper label="reps" step={-1} onStep={stepReps} />
              <StepField key={`${setKey}:reps`} value={set.reps} steppedRef={steppedReps}>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="0"
                  value={set.reps}
                  onChange={(event) => {
                    if (!acceptSetInput(event.target.value, set.reps, 'reps', units)) return
                    steppedReps.current = 0
                    onUpdateSet(exerciseIndex, setIndex, 'reps', event.target.value)
                  }}
                  onFocus={(event) => event.currentTarget.select()}
                  {...selectOnRetap}
                  aria-label={`Reps, ${exerciseName}, set ${setNumber}`}
                />
                <small>reps</small>
              </StepField>
              <Stepper label="reps" step={1} onStep={stepReps} />
            </div>
          </div>
          {set.done ? (
            <button type="button" className="workout-set-panel-action" data-quiet onClick={onAction}>
              {backTo ?? 'Done'}
            </button>
          ) : (
            <button
              type="button"
              className="workout-set-panel-action"
              onClick={onAction}
              aria-label={`Log set ${setNumber} for ${exerciseName}`}
            >
              Log set
            </button>
          )}
        </div>
      ) : nextExercise ? (
        <button type="button" className="workout-set-panel-action" data-next onClick={onAction}>
          Go to {nextExercise.name}
        </button>
      ) : (
        <button type="button" className="workout-set-panel-action" onClick={onAction} disabled={finishing}>
          {finishing ? 'Finishing…' : 'Finish workout'}
        </button>
      )}
    </section>
  )
}
