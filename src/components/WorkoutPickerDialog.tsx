import { useRef } from 'react'
import { motion, useIsPresent, useReducedMotion } from 'framer-motion'
import { Check, X } from 'lucide-react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { EASE, FADE, RISE, SPRING } from '../shared/motion'
import type { WorkoutTemplate } from '../lib/templateService'
import { exerciseSummary } from '../shared/workoutDisplay'
import { planDayName } from '../shared/planDay'

export interface WorkoutSelectionKey {
  templateId: string
  dayIndex: number
}

interface WorkoutPickerDialogProps {
  templates: WorkoutTemplate[]
  selected: WorkoutSelectionKey | null
  onChoose: (selection: WorkoutSelectionKey) => void
  onCancel: () => void
  onEdit: (templateId: string) => void
  onEmpty: () => void
}

export default function WorkoutPickerDialog({
  templates,
  selected,
  onChoose,
  onCancel,
  onEdit,
  onEmpty,
}: WorkoutPickerDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const initialFocusRef = useRef<HTMLButtonElement>(null)
  const present = useIsPresent()
  useDialogA11y({ containerRef: dialogRef, onClose: onCancel, initialFocusRef, active: present })
  // As a bottom sheet on a phone, centred from 640 px like its CSS.
  const centred = useMediaQuery('(min-width: 640px)')
  const reduced = useReducedMotion()
  const hidden = centred ? { opacity: 0, y: RISE } : { y: '100%' }
  const transition = reduced
    ? { duration: 0 }
    : centred ? { duration: FADE.in, ease: EASE.out } : { type: 'spring' as const, ...SPRING.sheet }

  return (
    <motion.div
      className="workout-picker-overlay"
      role="presentation"
      inert={!present || undefined}
      initial={{ backgroundColor: 'rgba(13, 11, 10, 0)' }}
      animate={{ backgroundColor: 'rgba(13, 11, 10, 0.6)' }}
      exit={{ backgroundColor: 'rgba(13, 11, 10, 0)' }}
      transition={{ duration: FADE.in, ease: EASE.out }}
    >
      <motion.div
        ref={dialogRef}
        className="workout-picker-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="workout-picker-title"
        initial={hidden}
        animate={{ opacity: 1, y: 0 }}
        exit={hidden}
        transition={transition}
      >
        <header className="workout-picker-head">
          <h2 id="workout-picker-title">Choose a workout</h2>
          <button type="button" onClick={onCancel} aria-label="Close workout picker">
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="workout-picker-plans">
          <div className="workout-picker-plan">
            <button type="button" className="workout-picker-day" onClick={onEmpty}>
              <span><strong>Empty workout</strong></span>
            </button>
          </div>
          {templates.map((template) => (
            <section key={template.id} className="workout-picker-plan" aria-label={template.name}>
              {template.days.length > 1 && <h3>{template.name}</h3>}
              <div className="workout-picker-days">
                {template.days.map((day, dayIndex) => {
                  const launchable = day.exercises.length > 0
                  const chosen = selected?.templateId === template.id && selected.dayIndex === dayIndex
                  const name = planDayName(template, dayIndex)
                  const label = template.days.length === 1 ? name : `${name} from plan ${template.name}`
                  return (
                    <button
                      key={`${template.id}:${dayIndex}`}
                      ref={chosen ? initialFocusRef : undefined}
                      type="button"
                      className="workout-picker-day"
                      aria-label={launchable ? `Select ${label}` : `${label}, no exercises`}
                      aria-pressed={launchable ? chosen : undefined}
                      disabled={!launchable}
                      onClick={() => onChoose({ templateId: template.id, dayIndex })}
                    >
                      <span>
                        <strong>{name}</strong>
                        <small>{launchable ? exerciseSummary(day.exercises.map((exercise) => exercise.name)) : 'No exercises'}</small>
                      </span>
                      {chosen && <Check size={16} aria-hidden="true" />}
                    </button>
                  )
                })}
              </div>
              {template.days.every((day) => day.exercises.length === 0) && (
                <button
                  type="button"
                  className="workout-picker-edit"
                  aria-label={`Edit plan ${template.name}`}
                  onClick={() => onEdit(template.id)}
                >
                  Edit plan
                </button>
              )}
            </section>
          ))}
        </div>
      </motion.div>
    </motion.div>
  )
}
