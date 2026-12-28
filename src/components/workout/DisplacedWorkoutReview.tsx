import { useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { toast } from 'sonner'
import { workoutTitle } from '../../lib/workoutCopy'
import { kgStringToDisplayWeight, type WeightUnits } from '../../shared/weightUnits'
import type { DisplacedWorkout } from '../../store/workoutStore'
import ConfirmDialog from '../ConfirmDialog'
import { Button } from '../ui'

interface Props {
  draft: DisplacedWorkout
  units: WeightUnits
  onReload: () => Promise<boolean>
}

export default function DisplacedWorkoutReview({ draft, units, onReload }: Props) {
  const [confirming, setConfirming] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = draft.reason === 'pending'
  const title = workoutTitle(draft.session)
  const exercises = draft.session.exercises.map(exercise => ({
    name: exercise.name,
    sets: exercise.sets.map(set => ({
      values: `${set.weight ? kgStringToDisplayWeight(set.weight, units) + ' ' + units : '—'} × ${set.reps || '—'}`,
      status: set.done ? 'Logged' : 'Not logged',
    })),
  }))

  async function copy() {
    const lines = exercises.map(exercise => [
      exercise.name, ...exercise.sets.map((set, i) => `${i + 1}. ${set.values} · ${set.status}`),
    ].join('\n'))
    try {
      await navigator.clipboard.writeText([title, ...lines].join('\n\n'))
      toast.success('Local workout copied')
    } catch {
      toast.error('Could not copy. Select the workout text to copy it manually.')
    }
  }

  async function loadLatest() {
    setConfirming(false)
    setFailed(false)
    setLoading(true)
    if (!await onReload()) {
      setLoading(false)
      setFailed(true)
    }
  }

  return (
    <section className="mx-auto max-w-lg py-6" aria-labelledby="local-workout">
      <p className="eyebrow mb-2">Local copy</p>
      <h1 className="page-title" id="local-workout">
        {pending || draft.reason === 'changed' ? 'Workout changes need review' : draft.reason === 'closed' ? 'Workout closed elsewhere' : 'A different workout is active'}
      </h1>
      <p className="my-4" role="alert">
        {pending
          ? 'An earlier Finish or Discard is still pending. Copy these changes before checking its result.'
          : 'These changes couldn’t sync. Keep this tab open or copy your workout before loading the latest version.'}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={() => void copy()}>Copy workout</Button>
        <Button type="button" variant="ghost" loading={loading} onClick={() => setConfirming(true)}>Use latest</Button>
      </div>
      {failed && <p className="mt-3" role="alert">Could not load the latest workout. Your copy is still here.</p>}
      <div className="mt-8 select-text wrap-anywhere">
        <h2 className="section-title">{title}</h2>
        {exercises.map((exercise, index) => (
          <div className="mt-5" key={index}>
            <h3 className="font-semibold">{exercise.name}</h3>
            <ol>
              {exercise.sets.map((set, i) => (
                <li className="flex items-center justify-between gap-2 border-b py-2 tabular-nums" key={i} style={{ borderColor: 'var(--border)' }}>
                  <span>{i + 1}. {set.values}</span>
                  <span className="text-sm" style={{ color: 'var(--muted)' }}>{set.status}</span>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
      <AnimatePresence>
        {confirming && (
          <ConfirmDialog
            title="Use latest workout?"
            message={pending
              ? 'This removes your local edits and resumes the earlier request. A pending Finish may complete.'
              : 'This removes your local edits. Your workout on the other device will stay as it is.'}
            confirmLabel="Discard local edits"
            cancelLabel="Keep local edits"
            danger
            onConfirm={() => void loadLatest()}
            onCancel={() => setConfirming(false)}
          />
        )}
      </AnimatePresence>
    </section>
  )
}
