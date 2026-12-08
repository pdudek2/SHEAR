import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getTemplates, type WorkoutTemplate } from '../lib/templateService'
import { planDayId, planDayName } from '../shared/planDay'
import { exerciseSummary } from '../shared/workoutDisplay'
import { ActionFeedback } from './ActionFeedback'
import BottomSheet from './BottomSheet'

export interface PlanAddition { exerciseId: string; name: string; source: 'global' | 'user'; dayId: string }

export function AddToPlanSheet({ uid, exercise, onClose }: { uid: string; exercise: Omit<PlanAddition, 'dayId'>; onClose: () => void }) {
  const navigate = useNavigate()
  const [templates, setTemplates] = useState<WorkoutTemplate[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    getTemplates(uid).then((list) => { if (live) setTemplates(list) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [uid, attempt])

  const open = (templateId: string, dayId: string) => navigate(`/templates/${templateId}/edit`, { state: { addExercise: { ...exercise, dayId } satisfies PlanAddition } })

  return (
    <BottomSheet title="Add to plan" onClose={onClose}>
      {failed && <ActionFeedback status="error" message="Could not load your plans." onRetry={() => { setFailed(false); setAttempt((n) => n + 1) }} />}
      {templates?.length === 0 && (
        <button type="button" className="workout-picker-day" onClick={() => navigate('/templates/new')}><span><strong>New plan</strong></span></button>
      )}
      <div className="add-to-plan-list">
        {templates?.map((template) => (
          <section key={template.id} className="workout-picker-plan" aria-label={template.name}>
            <h3>{template.name}</h3>
            {template.days.map((day, dayIndex) => {
              const name = planDayName(template, dayIndex)
              const inDay = day.exercises.some((row) => row.exerciseId === exercise.exerciseId && row.exerciseSource === exercise.source)
              return (
                <button key={dayIndex} type="button" className="workout-picker-day" disabled={inDay} aria-label={`Add to ${name} from plan ${template.name}`} onClick={() => open(template.id, planDayId(day, dayIndex))}>
                  <span>
                    <strong>{name}</strong>
                    <small>{inDay ? 'Already in this day' : exerciseSummary(day.exercises.map((row) => row.name))}</small>
                  </span>
                </button>
              )
            })}
          </section>
        ))}
      </div>
    </BottomSheet>
  )
}
