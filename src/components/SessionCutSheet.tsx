import { useEffect, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import BottomSheet from './BottomSheet'
import { CutList } from './TrainList'
import type { ActiveWorkout } from '../store/workoutStore'
import type { ExerciseMeta } from '../shared/nextSessionRecommendation'
import { CUT_STEP_MS, cutChoice, cutSheet, finishByClock, planCut, type CutChoice, type CutPick } from '../shared/sessionCut'
import { pluralize } from '../lib/pluralize'

const minutes = (sec: number) => Math.round(sec / 60)
const clockLabel = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

// „Shorten”: the time left, a preview of the rest and one tap that cuts it (Specyfikacja — skrócenie w trakcie sesji).
export default function SessionCutSheet({ session, userExercises, disabled, onCut, onFinish, onClose }: {
  session: ActiveWorkout
  userExercises: ReadonlyMap<string, ExerciseMeta>
  disabled: boolean
  onCut: (choice: CutChoice, now: number) => void
  onFinish: () => void
  onClose: () => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const [asked, setPick] = useState<CutPick>(null)
  const [straight, setStraight] = useState(true)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [])

  const { shorter, pick, canMerge, choice, passed, plan } = cutSheet(session, asked, !straight, now, userExercises)
  const base = planCut(session, { leftMin: null, clock: false, straight: false }, now, userExercises)
  const remaining = minutes(base.result.fullEstimateSec)
  const clockAt = finishByClock(pick, now, base.result.fullEstimateSec)

  function apply() {
    // eslint-disable-next-line react-hooks/purity -- read at the tap; the compiler takes this handler for render code
    const time = Date.now()
    const cut = cutChoice(pick, choice.straight, time)
    // A finish time that ran out since the preview would cut every open set; show that instead.
    if (cut.leftMin! < 1) { setNow(time); return }
    onCut(cut, time)
    onClose()
  }

  return (
    <BottomSheet
      title="Shorten"
      description={<span className="tabular-nums">~{remaining} min of work left · {base.openBefore} {pluralize(base.openBefore, 'set', 'sets')}</span>}
      onClose={onClose}
    >
      <div className="session-cut">
        {passed ? (
          <p className="train-dock-line" role="status">That time has passed.</p>
        ) : plan && !plan.changed && plan.result.fits ? (
          <p className="train-dock-line" role="status"><strong>You have time.</strong> The rest takes ~{minutes(plan.result.estimateSec)} min.</p>
        ) : plan && plan.openAfter === 0 ? (
          <p className="train-dock-line" role="status"><strong>Nothing more fits.</strong> Finish here.</p>
        ) : plan && !plan.result.fits ? (
          <p className="train-dock-line" role="status">
            <strong>Doesn’t fit in {choice.leftMin} min.</strong> The shortest finish takes ~{minutes(plan.result.estimateSec)} min.
          </p>
        ) : plan ? (
          <p className="train-dock-line" role="status">
            <strong>~{minutes(plan.result.estimateSec)} min</strong>{' · '}{plan.openAfter} of {plan.openBefore} sets left{' · '}Same weights
          </p>
        ) : null}

        {!plan && !passed && (
          <div className="session-cut-scope">
            {session.exercises.map(({ name, sets, clientId }, index) => (
              <div key={clientId ?? index}><span>{name}</span><span>{sets.length} {pluralize(sets.length, 'set', 'sets')}</span></div>
            ))}
            <p>Counts include logged sets. Weights stay the same.</p>
          </div>
        )}
        {plan?.changed && plan.openAfter > 0 && <CutList session={session} plan={plan} />}

        {canMerge && (
          <label className="train-time-switch">
            <span>Supersets</span>
            <input type="checkbox" role="switch" checked={!straight} onChange={(event) => setStraight(!event.target.checked)} />
          </label>
        )}

        {shorter.length > 0 && <div className="train-dock-time" role="radiogroup" aria-label="Time left">
          {[...shorter].reverse().map((left) => (
            <button key={left} type="button" role="radio" aria-checked={pick?.kind === 'left' && pick.min === left} onClick={() => setPick({ kind: 'left', min: left })}>
              {left} min
            </button>
          ))}
        </div>}
        <div className="session-cut-clock" data-active={pick?.kind === 'clock' || undefined}>
          <span>Finish by</span>
          <button type="button" aria-label="Five minutes earlier" onClick={() => setPick({ kind: 'clock', at: clockAt - CUT_STEP_MS })}>
            <Minus size={16} aria-hidden="true" />
          </button>
          <button type="button" className="tabular-nums" aria-pressed={pick?.kind === 'clock'} onClick={() => setPick({ kind: 'clock', at: clockAt })}>
            {clockLabel(clockAt)}
          </button>
          <button type="button" aria-label="Five minutes later" onClick={() => setPick({ kind: 'clock', at: clockAt + CUT_STEP_MS })}>
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
        {/* The time controls and the button stay put under the thumb; what changes grows above them. */}
        <div className="train-dock-actions">
          {plan && !plan.result.fits && plan.openAfter > 0 && (
            <button type="button" className="workout-set-panel-action" data-quiet disabled={disabled} onClick={() => { onClose(); onFinish() }}>Finish</button>
          )}
          <button type="button" className="workout-set-panel-action" onClick={apply} disabled={disabled || !plan?.changed}>
            {!pick ? 'Choose a time' : plan?.changed && plan.openAfter === 0 ? 'End here' : 'Shorten the rest'}
          </button>
        </div>
      </div>
    </BottomSheet>
  )
}
