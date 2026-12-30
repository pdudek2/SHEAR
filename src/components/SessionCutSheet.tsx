import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, ArrowRightLeft } from 'lucide-react'
import BottomSheet from './BottomSheet'
import { TimeEditor, TimeScale } from './TimeControl'
import { CutList } from './TrainList'
import type { ActiveWorkout } from '../store/workoutStore'
import type { ExerciseMeta } from '../shared/nextSessionRecommendation'
import { addsWork, cutChoice, cutClock, cutPoints, cutSheet, remainingMinutes, type CutChoice, type CutPick } from '../shared/sessionCut'
import { pluralize } from '../lib/pluralize'
import './SessionCutSheet.css'

const REVIEW_MS = 300
const clockLabel = (at: number) => new Date(at).toTimeString().slice(0, 5)
const setCount = (count: number) => `${count} ${pluralize(count, 'set', 'sets')}`

interface Asked { pick: CutPick; grouped: boolean }

// The time left in a running workout: what stays of the open sets, and one tap that takes the rest away.
export default function SessionCutSheet({ session, userExercises, disabled, onCut, onFinish, onDiscard, onClose }: {
  session: ActiveWorkout
  userExercises: ReadonlyMap<string, ExerciseMeta>
  disabled: boolean
  onCut: (choice: CutChoice, now: number) => void
  onFinish: () => void
  onDiscard: () => void
  onClose: () => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const [asked, setAsked] = useState<Asked>({ pick: null, grouped: false })
  const [clock, setClock] = useState(false)
  // `turn` tells one opening from the last, which may still be on its way out with its own text.
  const [editor, setEditor] = useState({ open: false, turn: 0 })
  const { pick, grouped } = asked
  const sheet = cutSheet(session, pick, grouped, now, userExercises)
  const { base, plan, choice, passed, stop, mismatch, logged, action, alternative } = sheet

  const tick = useEffectEvent((time: number) => {
    if (!editor.open && plan && addsWork(plan, cutSheet(session, pick, grouped, time, userExercises).plan)) return
    setNow(time)
  })
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [])

  // The times and the height come from the workout as it was opened, so neither moves under the thumb.
  const [opened] = useState(() => ({
    shorter: sheet.shorter,
    full: remainingMinutes(base.result.fullEstimateSec),
    rows: base.before.filter((sets, index) => sets > base.done[index]!).length,
  }))
  const { full } = opened
  const selected = choice.leftMin ?? full
  const label = (min: number) => clock ? clockLabel(min === selected && pick?.kind === 'clock' ? pick.at : cutClock(min, now)) : String(min)
  const pickOf = (min: number, byClock = clock): CutPick => min === full ? null : byClock ? { kind: 'clock', at: cutClock(min, now) } : { kind: 'left', min }

  function choose(next: CutPick, from = asked) {
    setNow(Date.now)
    setAsked({ pick: next, grouped: from.grouped && cutSheet(session, next, true, now, userExercises).canMerge })
  }

  // A preview that changed on its own (the clock, a set from another device) is not what a tap already on its way meant.
  const seen = useRef({ key: sheet.key, asked })
  const reviewUntil = useRef(0)
  useLayoutEffect(() => {
    if (seen.current.key !== sheet.key && seen.current.asked === asked) reviewUntil.current = performance.now() + REVIEW_MS
    seen.current = { key: sheet.key, asked }
  }, [sheet.key, asked])

  const edit = () => setEditor({ open: true, turn: editor.turn + 1 })
  const closeEditor = () => setEditor({ ...editor, open: false })

  function run(event: MouseEvent, kind: typeof action | 'discard') {
    if (event.timeStamp < reviewUntil.current) return
    if (kind === 'edit') { edit(); return }
    if (kind === 'cut' || kind === 'save') {
      // eslint-disable-next-line react-hooks/purity -- read at the tap; the compiler takes this handler for render code
      const time = Date.now()
      const fresh = cutSheet(session, pick, grouped, time, userExercises)
      if (fresh.key !== sheet.key) { setNow(time); return }
      if (kind === 'cut') onCut(fresh.choice, time)
      else onFinish()
    } else if (kind === 'discard') onDiscard()
    onClose()
  }

  const alternate = alternative && (
    <button type="button" className="session-cut-alternate" data-danger={alternative === 'discard' || undefined} disabled={disabled} onClick={(event) => run(event, alternative)}>
      {sheet.alternateLabel}
    </button>
  )
  const merge = sheet.canMerge && !stop && (
    <label className="train-time-switch">
      Supersets
      <input type="checkbox" role="switch" checked={grouped} onChange={(event) => setAsked({ pick, grouped: event.target.checked })} />
    </label>
  )
  const left = plan?.openAfter ?? base.openBefore

  return (
    <>
      <BottomSheet
        title={stop ? 'Nothing more fits' : 'Adjust time'}
        description={stop ? `${logged} of ${setCount(base.openBefore + logged)} logged` : (
          <>
            {logged ? `${setCount(logged)} logged` : 'No sets logged'}{' · '}
            {mismatch ? <span data-warning>Minimum ~{sheet.minutes} min</span> : `~${sheet.minutes} min of work`}
          </>
        )}
        suspended={editor.open}
        onClose={onClose}
      >
        <div className="session-cut" style={{ '--open': opened.rows } as CSSProperties}>
          <div className="session-cut-total" role="status" data-warning={passed || undefined}>
            {passed ? 'That time has passed.'
              : stop ? <span className="sr-only">Nothing more fits</span>
                : plan && !plan.changed && plan.result.fits ? <b>{left === 1 ? '1 set fits' : `All ${left} sets fit`}</b>
                  : (
                    <>
                      <span>Remaining sets</span>
                      <strong>
                        {left !== base.openBefore && <><small aria-hidden="true">{base.openBefore}</small><ArrowRight size={18} aria-hidden="true" /></>}
                        <b key={left}>{left}</b>
                      </strong>
                    </>
                  )}
          </div>
          <motion.div className="session-cut-rows" layoutScroll>
            {stop ? (
              <div className="cut-list">
                {session.exercises.map(({ clientId, name }, index) => base.done[index]! > 0 && (
                  <div key={clientId ?? index} className="cut-row"><span>{name}</span><span className="cut-count">{setCount(base.done[index]!)}</span></div>
                ))}
              </div>
            ) : <CutList session={session} plan={plan ?? base} />}
          </motion.div>
          {/* The scale and the button stay put under the thumb; what changes grows above them. */}
          <div className="session-cut-dock">
            {merge && alternate}
            <div className="today-mode">
              <button type="button" aria-label={clock ? 'Finish by, switch to time available' : 'Time available, switch to finish time'}
                onClick={() => {
                  setClock(!clock)
                  choose(pick === null || passed ? null : pickOf(selected, !clock))
                }}>
                {clock ? 'Finish by' : 'Time available'} <ArrowRightLeft size={15} aria-hidden="true" />
              </button>
              {merge || alternate}
            </div>
            <TimeScale name="Time left" basis={String(full)} points={cutPoints(opened.shorter, full, choice.leftMin)} selected={selected} choice={asked} clock={clock}
              label={label}
              onSelect={(min) => choose(pickOf(min))}
              onEdit={edit}
              onPreview={(min, from) => min === null ? setAsked(from) : choose(pickOf(min), from)} />
            <button type="button" className="workout-set-panel-action" disabled={action === 'choose' || (disabled && (action === 'cut' || action === 'save'))} onClick={(event) => run(event, action)}>
              {sheet.label}
            </button>
          </div>
        </div>
      </BottomSheet>
      <AnimatePresence>
        {editor.open && (
          <TimeEditor key={editor.turn} now={now} clock={clock} initial={label(selected)} title={clock ? 'Finish by' : 'Time available'} action="Preview changes" steps
            describe={(value, at) => {
              const min = cutChoice(value, true, at).leftMin!
              return min < 1 ? null : value.kind === 'clock' ? `${min} min left` : `Finish by ${clockLabel(cutClock(min, at))}`
            }}
            onClose={closeEditor}
            onApply={(value) => {
              choose(value.kind === 'left' ? pickOf(value.min) : value)
              closeEditor()
            }} />
        )}
      </AnimatePresence>
    </>
  )
}
