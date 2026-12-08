import { useRef } from 'react'
import { Check, X } from 'lucide-react'
import { useDialogA11y } from '../hooks/useDialogA11y'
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
  useDialogA11y({ containerRef: dialogRef, onClose: onCancel, initialFocusRef })

  return (
    <div className="workout-picker-overlay" role="presentation">
      <div
        ref={dialogRef}
        className="workout-picker-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="workout-picker-title"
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
      </div>
    </div>
  )
}
