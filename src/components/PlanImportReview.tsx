import { useMemo, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { CHECK_HINT, previewPlanText, type ImportedPlan, type ImportedRow } from '../shared/planImport'
import { displayWeightStringToKg, kgToDisplayWeight, type WeightUnits } from '../shared/weightUnits'
import { MAX_DONE_SETS_PER_EXERCISE, MAX_SET_REPS, MAX_SET_WEIGHT_KG } from '../shared/workoutLimits'
import type { TemplateDay, TemplateExercise } from '../lib/templateService'
import type { Exercise } from '../data/exercises'
import { pluralize } from '../lib/pluralize'
import BottomSheet from './BottomSheet'

import { EXAMPLE_PLAN_TEXT as example } from '../shared/examplePlan'

export type DraftExercise = TemplateExercise & { _id?: string; detail?: string | null; check?: string | null; unmatched?: ImportedRow['unmatched'] }
export type DraftDay = Omit<TemplateDay, 'exercises'> & { _id: string; exercises: DraftExercise[] }

function summary(days: number, rows: number) {
  return `${days} ${pluralize(days, 'day', 'days')} · ${rows} ${pluralize(rows, 'exercise', 'exercises')}`
}

export function PlanText({ backLabel, text, setText, units, exercises, loading, onRetry, onReview, onBack }: {
  text: string
  setText: (value: string) => void
  onRetry?: () => void
  units: WeightUnits
  exercises: Exercise[]
  loading: boolean
  onReview: (text: string, plan: ImportedPlan) => void
  backLabel: string
  onBack: () => void
}) {
  const { plan, hint } = useMemo(() => previewPlanText(text, exercises.map(ex => ({
    exerciseId: ex.id, exerciseSource: 'user', name: ex.name, muscles: ex.muscles,
  })), units), [text, exercises, units])
  return (
    <div className="plan-import">
      <header><button onClick={onBack}><ArrowLeft size={20} />{backLabel}</button></header>
      <h1>Paste a plan</h1>
      <p>Copy your routine from notes, a spreadsheet or a message.</p>
      {onRetry && <p role="alert">Could not load your exercises. <button onClick={onRetry}>Try again</button></p>}
      <div className="plan-text-label">
        <label htmlFor="plan-text">Plan text</label>
        <button onClick={() => setText(example)}>Use example</button>
      </div>
      <textarea id="plan-text" value={text} onChange={event => setText(event.target.value)} maxLength={20000}
        spellCheck={false} placeholder={'Push\nBench Press 4 × 6\nOverhead Press 3 × 8'} />
      <p role="status">{plan ? summary(plan.days.length, plan.days.reduce((n, d) => n + d.rows.length, 0))
        + (plan.skipped.length ? ` · ${plan.skipped.length} skipped` : '') : text.trim() && (hint ?? 'Add an exercise on a separate line.')}</p>
      <footer><button className="today-primary" disabled={loading || !plan} onClick={() => plan && onReview(text, plan)}>Review plan</button></footer>
    </div>
  )
}

export function PlanReview({ days, selected, units, name, skipped, onBack, onDay, onMatch, onRename, onEdit, onRemove, onSave, saving, error }: {
  days: DraftDay[]
  selected: number
  units: WeightUnits
  name: string
  skipped: ImportedPlan['skipped']
  onBack: () => void
  onDay: (index: number) => void
  onMatch: (index: number, row: DraftExercise) => void
  onRename: (name: string, day: string) => void
  onEdit: (index: number, exercise: DraftExercise) => void
  onRemove: (index: number) => void
  onSave: () => void
  saving: boolean
  error: string | null
}) {
  const [edit, setEdit] = useState<number | 'rename' | null>(null)
  const current = days[selected]!
  const unmatched = days.flatMap((day, index) => day.exercises.filter(row => row.unmatched).map(row => ({ index, row })))
  const next = unmatched[0]
  const row = typeof edit === 'number' ? current.exercises[edit] : null
  const total = days.reduce((n, d) => n + d.exercises.length, 0)
  return (
    <div className="plan-import">
      <header>
        <button onClick={onBack} disabled={saving}><ArrowLeft size={20} />Plan text</button>
        <button onClick={() => setEdit('rename')} disabled={saving}>Rename</button>
      </header>
      <h1>{name}</h1>
      <p>{summary(days.length, total)}</p>
      {days.length > 1 && <nav className="review-days" aria-label="Plan days">
        {days.map((day, index) => <button key={day._id} id={`template-day-tab-${day._id}`}
          aria-current={index === selected ? 'page' : undefined} onClick={() => onDay(index)}>{day.name}</button>)}
      </nav>}
      {current.exercises.map((exercise, index) => (
        <button className="review-row" key={exercise._id} disabled={saving}
          onClick={() => exercise.unmatched ? onMatch(selected, exercise) : setEdit(index)}>
          <span>{exercise.name}
            {exercise.check && <small>{CHECK_HINT} · {exercise.check}</small>}
            {exercise.detail && <small>{exercise.detail}</small>}
            {exercise.unmatched?.reason === 'duplicate' && <small>Already in this day</small>}
          </span>
          <span>{exercise.sets} × {exercise.targetReps}
            {exercise.targetWeight > 0 && <small>{kgToDisplayWeight(exercise.targetWeight, units)} {units}</small>}
          </span>
          <ChevronRight size={16} aria-hidden />
        </button>
      ))}
      {skipped.length > 0 && <details>
        <summary>{skipped.length} skipped · Review text</summary>
        {skipped.map((item, index) => <p key={index}>{item.line} · {item.reason}</p>)}
      </details>}
      <footer>
        {error && <p role="alert">{error}</p>}
        {next ? <button className="today-primary" onClick={() => onMatch(next.index, next.row)}>
          {unmatched.length === 1 && next.row.name.length < 27 ? `Match “${next.row.name}”` : `Match ${unmatched.length} ${pluralize(unmatched.length, 'exercise', 'exercises')}`}
        </button> : <button type="submit" className="today-primary" disabled={saving || !total} onClick={onSave}>
          {saving ? 'Saving…' : error ? 'Try again' : 'Save plan'}
        </button>}
      </footer>
      <AnimatePresence>
        {edit === 'rename' && <BottomSheet key="rename" title="Rename plan" onClose={() => setEdit(null)}>
          <form className="review-edit" onSubmit={event => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            const value = String(data.get('name')).trim()
            if (value.length < 2) return
            onRename(value, String(data.get('day')).trim())
            setEdit(null)
          }}>
            <label>Plan name<input name="name" defaultValue={name} required minLength={2} maxLength={120} /></label>
            <label>Day name<input name="day" defaultValue={current.name} required maxLength={80} /></label>
            <button className="today-primary">Apply</button>
          </form>
        </BottomSheet>}
        {row && typeof edit === 'number' && <BottomSheet key="row" title={row.name} onClose={() => setEdit(null)}>
          <form className="review-edit" onSubmit={event => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            const weight = String(data.get('weight'))
            onEdit(edit, { ...row, sets: Number(data.get('sets')), targetReps: Number(data.get('reps')),
              targetWeight: Number(weight) === kgToDisplayWeight(row.targetWeight, units) ? row.targetWeight : Number(displayWeightStringToKg(weight, units)) })
            setEdit(null)
          }}>
            <label>Sets<input name="sets" type="number" inputMode="numeric" min={1} max={MAX_DONE_SETS_PER_EXERCISE} defaultValue={row.sets} required /></label>
            <label>Target reps<input name="reps" type="number" inputMode="numeric" min={0} max={MAX_SET_REPS} defaultValue={row.targetReps} /></label>
            <label>Starting weight ({units})<input name="weight" type="number" inputMode="decimal" min={0} max={kgToDisplayWeight(MAX_SET_WEIGHT_KG, units)} step="any"
              defaultValue={kgToDisplayWeight(row.targetWeight, units) || ''} /></label>
            <button type="button" onClick={() => { onRemove(edit); setEdit(null) }}>Remove exercise</button>
            <button className="today-primary">Apply</button>
          </form>
        </BottomSheet>}
      </AnimatePresence>
    </div>
  )
}
