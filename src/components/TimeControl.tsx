import { useState, type ReactNode } from 'react'
import { Clock, Minus, Plus } from 'lucide-react'
import BottomSheet from './BottomSheet'
import { CUT_STEP_MS, finishByClock, type CutPick } from '../shared/sessionCut'
import type { NextSessionRecommendation } from '../shared/nextSessionRecommendation'
import { pluralize } from '../lib/pluralize'

const minutes = (sec: number) => Math.round(sec / 60)
const clockLabel = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const approx = (today: NextSessionRecommendation) => (today.calibration.source === 'none' ? '~' : '')
// "9 of 16 sets" once today's version drops sets, the plan's count otherwise.
function setsLabel(today: NextSessionRecommendation, plannedSets: number) {
  const kept = today.compression.sets.reduce((sum, sets) => sum + sets, 0)
  return `${kept < plannedSets ? `${kept} of ${plannedSets}` : plannedSets} ${pluralize(plannedSets, 'set', 'sets')}`
}

// The one time control: the same row on Train and in the session.
export function TimeControl({ value, action, onOpen }: { value: ReactNode; action: string; onOpen: () => void }) {
  return (
    <div className="time-control">
      <Clock size={16} aria-hidden="true" />
      <span className="time-control-value">{value}</span>
      <button type="button" className="time-control-action" onClick={onOpen} aria-haspopup="dialog">{action}</button>
    </div>
  )
}

// Train's dock: the time alone as the control, left of Start; its action stays in the spoken name.
export function TimeChip({ label, action, onOpen }: { label: string; action: string; onOpen: () => void }) {
  return (
    <button type="button" className="time-chip" onClick={onOpen} aria-haspopup="dialog" aria-label={`${label}, ${action}`}>
      <Clock size={16} aria-hidden="true" />
      <span>{label}</span>
    </button>
  )
}

// What Start launches today. `budgetMin` is the time picked, null for the usual day; `passed` marks a finish time
// already reached.
export function TrainTimeControl({ today, budgetMin, passed, onOpen }: {
  today: NextSessionRecommendation
  budgetMin: number | null
  passed: boolean
  onOpen: () => void
}) {
  const { compression } = today
  const label = passed ? 'Time passed' : budgetMin !== null && !compression.fits
    ? `${budgetMin} min`
    : `${approx(today)}${minutes(today.record ? compression.estimateSec : compression.fullEstimateSec)} min`
  // A day that is not the plan as written (a time, a break, a low check-in from an older app) is changed, not shortened.
  return <TimeChip label={label} action={today.record ? 'Change' : 'Shorten'} onOpen={onOpen} />
}

// The control's choices before a start: the session's times, and Full sets when a break or a low check-in took sets off.
export function TrainTimeSheet({ today, plannedSets, pick, minutesOffered, budgetMin, passed, grouped, canMerge, fullSets, startLabel, skipping, preview, onPick, onGrouped, onFullSets, onSkip, onStart, onClose }: {
  today: NextSessionRecommendation
  plannedSets: number
  pick: CutPick
  minutesOffered: number[]
  budgetMin: number | null
  passed: boolean
  grouped: boolean
  // Grouping into supersets would change today's version.
  canMerge: boolean
  fullSets: boolean
  startLabel: string
  skipping: boolean
  // Today's list without links, shown once the day differs from the plan.
  preview: ReactNode
  onPick: (pick: CutPick) => void
  onGrouped: (grouped: boolean) => void
  onFullSets: (fullSets: boolean) => void
  onSkip: () => void
  onStart: () => void
  onClose: () => void
}) {
  const [now] = useState(() => Date.now())
  const { compression } = today
  const full = minutes(compression.fullEstimateSec)
  const fullSetCount = today.exercises.reduce((sum, exercise) => sum + exercise.sets, 0)
  const clockAt = finishByClock(pick, now, compression.fullEstimateSec)
  const fits = budgetMin === null || compression.fits

  return (
    <BottomSheet
      title="Shorten"
      description={<span className="tabular-nums">{approx(today)}{full} min · {fullSetCount} {pluralize(fullSetCount, 'set', 'sets')}</span>}
      onClose={onClose}
    >
      <div className="session-cut">
        {passed ? (
          <p className="train-dock-line" role="status">That time has passed.</p>
        ) : !fits ? (
          <p className="train-dock-line" role="status">
            <strong>Doesn’t fit in {budgetMin} min.</strong> The shortest version takes {approx(today)}{minutes(compression.estimateSec)} min.
          </p>
        ) : today.record ? (
          <p className="train-dock-line" role="status">
            <strong>{approx(today)}{minutes(compression.estimateSec)} min</strong>{' · '}{setsLabel(today, plannedSets)}{' · '}Same weights
          </p>
        ) : null}

        {today.record && preview}

        {canMerge && (
          <label className="train-time-switch">
            <span>Supersets</span>
            <input type="checkbox" role="switch" checked={grouped} onChange={(event) => onGrouped(event.target.checked)} />
          </label>
        )}

        <div className="train-dock-time" role="radiogroup" aria-label="Time today">
          <button type="button" role="radio" aria-checked={pick === null} onClick={() => onPick(null)}>
            Usual
          </button>
          {minutesOffered.map((left) => (
            <button key={left} type="button" role="radio" aria-checked={pick?.kind === 'left' && pick.min === left} onClick={() => onPick({ kind: 'left', min: left })}>
              {left} min
            </button>
          ))}
        </div>
        <div className="session-cut-clock" data-active={pick?.kind === 'clock' || undefined}>
          <span>Finish by</span>
          <button type="button" aria-label="Five minutes earlier" onClick={() => onPick({ kind: 'clock', at: clockAt - CUT_STEP_MS })}>
            <Minus size={16} aria-hidden="true" />
          </button>
          <button type="button" className="tabular-nums" aria-pressed={pick?.kind === 'clock'} onClick={() => onPick({ kind: 'clock', at: clockAt })}>
            {clockLabel(clockAt)}
          </button>
          <button type="button" aria-label="Five minutes later" onClick={() => onPick({ kind: 'clock', at: clockAt + CUT_STEP_MS })}>
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
        {(today.breakDays !== null || today.tone === 'low') && (
          <label className="train-time-switch">
            <span>Full sets</span>
            <input type="checkbox" role="switch" checked={fullSets} onChange={(event) => onFullSets(event.target.checked)} />
          </label>
        )}
        <div className="train-dock-actions">
          {!fits && (
            <button type="button" className="workout-set-panel-action" data-quiet onClick={onSkip} disabled={skipping}>
              {skipping ? 'Skipping…' : 'Skip today'}
            </button>
          )}
          <button type="button" className="workout-set-panel-action" onClick={onStart}>{startLabel}</button>
        </div>
      </div>
    </BottomSheet>
  )
}
