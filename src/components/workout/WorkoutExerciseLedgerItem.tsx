import React from 'react'
import { motion } from 'framer-motion'
import { checkTarget, workoutMove } from '../../shared/workoutPress'
import { Ellipsis, Plus, X } from 'lucide-react'
import OverloadHint from '../OverloadHint'
import { useWorkoutStore, type WorkoutExercise } from '../../store/workoutStore'
import type { SessionHint } from '../../shared/progression'
import type { TemplateExercise } from '../../lib/templateService'
import { setReference } from './sessionHelpers'
import { usePreviousSessions } from '../../hooks/usePreviousSessions'
import { HistoryRetry, SessionItem, SetMark } from './SessionList'
import SetTick from './SetTick'
import type { Units } from '../../lib/userProfile'
import { pluralize } from '../../lib/pluralize'

import { exerciseMetrics, exerciseTargetLabel, setPairLabel, setPairSpokenLabel } from '../../shared/workoutDisplay'

interface WorkoutExerciseLedgerItemProps {
  exerciseClientId: string
  exerciseIndex: number
  fallbackExercise: WorkoutExercise | null
  open?: boolean
  upNext?: boolean
  onOpen?: (exerciseIndex: number) => void
  blockRef?: React.Ref<HTMLDivElement>
  panelSetIndex: number
  target?: TemplateExercise
  inlinePanel?: React.ReactNode
  hintDismissed: boolean
  hintKey: string
  suggestion: SessionHint | null
  units: Units
  userId?: string
  sessionId?: string
  onAddSet: (exerciseIndices: number[], button: HTMLButtonElement) => void
  onApplySuggestion: (exerciseIndex: number, hintKey: string, values: { weight?: number; reps?: number }) => void
  onDismissSuggestion: (hintKey: string) => void
  drawnSetId: string | null
  onRemoveExercise: (exerciseIndex: number) => void
  onRemoveSet: (exerciseIndex: number, setIndex: number) => void
  onSelectSet: (setIndex: number) => void
  onToggleSet: (exerciseIndex: number, setIndex: number) => void
}

function selectExerciseByIdentity(state: ReturnType<typeof useWorkoutStore.getState>, exerciseIndex: number, exerciseClientId: string): WorkoutExercise | null {
  const indexedExercise = state.active?.exercises[exerciseIndex]
  if (indexedExercise?.clientId === exerciseClientId) return indexedExercise
  return state.active?.exercises.find((exercise) => exercise.clientId === exerciseClientId) ?? null
}

const WorkoutExerciseLedgerItem = React.memo(function WorkoutExerciseLedgerItem({ open = true, upNext, onOpen, blockRef, ...sets }: WorkoutExerciseLedgerItemProps) {
  const { exerciseClientId, exerciseIndex, fallbackExercise, units, onRemoveExercise } = sets
  const exercise = useWorkoutStore((state) => selectExerciseByIdentity(state, exerciseIndex, exerciseClientId)) ?? fallbackExercise
  if (!exercise) return null

  const total = exercise.sets.length
  const done = exercise.sets.filter((set) => set.done).length
  return (
    <SessionItem
      name={exercise.name}
      open={open}
      summary={done ? `${done} of ${total} ${pluralize(total, 'set', 'sets')}` : exerciseTargetLabel(exercise.sets, units)}
      upNext={upNext}
      finished={done > 0 && done === total}
      onOpen={() => onOpen?.(exerciseIndex)}
      blockRef={blockRef}
      className="workout-exercise-card"
      more={(
        <button type="button" onClick={() => onRemoveExercise(exerciseIndex)} className="workout-exercise-more" aria-label={`More for ${exercise.name}`}>
          <Ellipsis size={18} aria-hidden="true" />
        </button>
      )}
    >
      <ExerciseSets {...sets} exercise={exercise} />
    </SessionItem>
  )
})

function ExerciseSets({
  exercise,
  exerciseIndex,
  panelSetIndex,
  target,
  inlinePanel,
  hintDismissed,
  drawnSetId,
  hintKey,
  suggestion,
  units,
  userId,
  sessionId,
  onAddSet,
  onApplySuggestion,
  onDismissSuggestion,
  onRemoveSet,
  onSelectSet,
  onToggleSet,
}: Omit<WorkoutExerciseLedgerItemProps, 'open' | 'upNext' | 'onOpen' | 'blockRef'> & { exercise: WorkoutExercise }) {
  const { sessions, retry } = usePreviousSessions(userId, [exercise], sessionId)
  const reference = setReference(sessions?.[0], sessions ? target : undefined, units)

  const { completed: exerciseCompleted } = exerciseMetrics(exercise.sets)
  const exerciseComplete = exercise.sets.length > 0 && exerciseCompleted === exercise.sets.length

  const setRows = exercise.sets.map((set, setIndex) => (
    <div
      key={set.clientId ?? setIndex}
      className="workout-set-row"
      data-done={set.done || undefined}
      data-current={setIndex === panelSetIndex || undefined}
    >
      <motion.button
        type="button"
        onClick={workoutMove(() => onToggleSet(exerciseIndex, setIndex), checkTarget(set.clientId ?? `${exerciseIndex}:${setIndex}`, set))}
        className="workout-set-toggle"
        whileTap={{ scale: 0.9 }}
        aria-label={set.done
          ? `Unmark set ${setIndex + 1} for ${exercise.name}`
          : `Mark set ${setIndex + 1} for ${exercise.name}`}
      >
        {set.done && setIndex !== panelSetIndex ? <SetTick draw={drawnSetId !== null && drawnSetId === set.clientId} /> : setIndex + 1}
      </motion.button>
      <button
        type="button"
        className="workout-set-values tabular-nums"
        onClick={() => onSelectSet(setIndex)}
        aria-pressed={setIndex === panelSetIndex}
        aria-label={`Edit set ${setIndex + 1}: ${reference.label === 'Target' ? 'target' : 'last'} ${reference.value(setIndex)}, today ${setPairSpokenLabel(set, units)}`}
      >
        <span className="workout-set-previous">{reference.value(setIndex)}</span>
        <span className="workout-set-today">{setPairLabel(set, units)}</span>
      </button>
      <button
        type="button"
        onClick={() => onRemoveSet(exerciseIndex, setIndex)}
        className="workout-set-remove"
        style={{ color: 'var(--muted-soft)' }}
        aria-label={`Remove set ${setIndex + 1}`}
      >
        <X size={15} />
      </button>
    </div>
  ))
  if (inlinePanel) {
    setRows.splice(panelSetIndex < 0 ? setRows.length : panelSetIndex + 1, 0, (
      <motion.div key="set-panel" layout="position" transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}>
        {inlinePanel}
      </motion.div>
    ))
  }

  return (
    <>
      {suggestion && !hintDismissed && !exerciseComplete && (
        <OverloadHint
          hint={suggestion}
          onApply={() => onApplySuggestion(exerciseIndex, hintKey, { weight: suggestion.weight, reps: suggestion.reps })}
          onDismiss={() => onDismissSuggestion(hintKey)}
        />
      )}

      <div className="workout-set-header">
        <span>Set</span>
        <span>{reference.label}</span>
        <span>Today · {units}</span>
        <span />
      </div>

      <div className="workout-set-list">{!inlinePanel && <SetMark />}{setRows}</div>
      {retry && <HistoryRetry onRetry={retry} />}

      <button
        type="button"
        onClick={(event) => onAddSet([exerciseIndex], event.currentTarget)}
        className="workout-add-set mt-1 w-full"
      >
        <span className="inline-flex items-center justify-center gap-2">
          <Plus size={15} strokeWidth={2.4} />
          Add set
        </span>
      </button>
    </>
  )
}

WorkoutExerciseLedgerItem.displayName = 'WorkoutExerciseLedgerItem'

export default WorkoutExerciseLedgerItem
