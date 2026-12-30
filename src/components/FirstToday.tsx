import { useMemo, useState, type ReactNode } from 'react'
import { AnimatePresence } from 'framer-motion'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { workoutMove } from '../shared/workoutPress'
import { starterPlanInput, importPlanText } from '../shared/planImport'
import { readLandingPlan } from '../lib/landingPlanStorage'
import { useAuthStore } from '../store/authStore'
import { useProfileStore } from '../store/profileStore'
import { useStarterPlan } from '../hooks/useStarterPlan'
import BottomSheet from './BottomSheet'

export function StarterChoice({ starter }: { starter: ReturnType<typeof useStarterPlan> }) {
  const [preview, setPreview] = useState(false)
  const [index, setIndex] = useState(0)
  const [plan] = useState(starterPlanInput)
  return (
    <>
      <button className="first-route" onClick={() => setPreview(true)} aria-haspopup="dialog">
        <span>Try a starter plan<small>{plan.name} · {plan.days.length} days</small></span><ChevronRight size={18} />
      </button>
      <AnimatePresence>
        {preview && <BottomSheet title={plan.name} onClose={() => { if (!starter.saving) setPreview(false) }}>
          <nav className="review-days" aria-label="Starter days">
            {plan.days.map((day, i) => <button key={i} aria-current={i === index ? 'page' : undefined} onClick={() => setIndex(i)}>{day.name}</button>)}
          </nav>
          {plan.days[index]!.exercises.map(exercise => (
            <div className="review-row" key={exercise.exerciseId}>
              {exercise.name}<span>{exercise.sets} × {exercise.targetReps}</span>
            </div>
          ))}
          <button className="today-primary" onClick={() => void starter.create()} disabled={starter.saving}>
            {starter.saving ? 'Adding…' : 'Use this plan'}
          </button>
        </BottomSheet>}
      </AnimatePresence>
    </>
  )
}

export default function FirstToday({ onCreated, onEmpty, opening, result }: {
  result?: ReactNode
  onCreated: () => void
  onEmpty: () => void
  opening: boolean
}) {
  const navigate = useNavigate()
  const profile = useProfileStore(state => state.profile)
  const starter = useStarterPlan(onCreated)
  const uid = useAuthStore(state => state.user?.uid)
  const text = useMemo(() => uid ? readLandingPlan(uid) : null, [uid])
  const landing = text && importPlanText(text, [], profile?.units)
  return (
    <section className="first-today">
      {result ?? <header>
        <h1 className="train-title">Hi, {profile?.displayName || 'athlete'}</h1>
        <p>How do you want to start?</p>
      </header>}
      {(!result || landing) && <>
        <h2>Use your own plan</h2>
        <p>{landing ? 'The plan you pasted is ready. Check it, then save it.' : 'From notes, a spreadsheet or another app.'}</p>
      </>}
      <button className={result ? 'first-route' : 'today-primary'} onClick={() => navigate('/templates/new', {
        state: { returnTo: '/dashboard', planText: landing ? text : '', pasted: landing || null, ownerUid: uid },
      })}>{landing ? 'Save your pasted plan' : 'Paste a plan'}{result && <ChevronRight size={18} />}</button>
      <StarterChoice starter={starter} />
      <button className="first-route" onClick={() => navigate('/templates/new', { state: { returnTo: '/dashboard' } })}>
        <span>Build a plan<small>Choose your own exercises</small></span><ChevronRight size={18} />
      </button>
      {!result && <button className="first-empty" onClick={workoutMove(onEmpty, 'train')} disabled={opening}>
        {opening ? 'Opening workout…' : 'Start empty workout'}<ArrowRight size={21} />
      </button>}
    </section>
  )
}
