import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { motion, useReducedMotion } from 'framer-motion'
import { checkTarget, workoutMove } from '../../shared/workoutPress'
import { resumeGroup, type RowSelection } from '../../shared/workoutSelection'
import { MEMBER_LETTERS, setReference } from './sessionHelpers'
import { usePreviousSessions } from '../../hooks/usePreviousSessions'
import OverloadHint from '../OverloadHint'
import SetTick from './SetTick'
import type { TemplateExercise } from '../../lib/templateService'
import { TimeChip } from '../TimeControl'
import type { SessionHint } from '../../shared/progression'
import { ArrowRight, Check, ChevronRight, Ellipsis, Plus, X } from 'lucide-react'
import type { ActiveWorkout } from '../../store/workoutStore'
import type { Units } from '../../lib/userProfile'
import { pluralize } from '../../lib/pluralize'
import { planCut, remainingMinutes } from '../../shared/sessionCut'
import { groupRestSec } from '../../shared/compression'
import { sessionRoles, type ExerciseMeta } from '../../shared/nextSessionRecommendation'
import { roundRows, setPairLabel, setPairSpokenLabel } from '../../shared/workoutDisplay'

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`

export function HistoryRetry({ onRetry }: { onRetry: () => void }) {
  return <button type="button" className="session-history-retry min-h-11 text-sm" style={{ color: 'var(--muted)' }} onClick={onRetry}>History unavailable · Retry</button>
}

// Under the header: what is left, and the only way into Shorten. On Train's dock only the minutes, as a chip.
export function SessionTimeLine({ session, userExercises, chip = false, onOpen }: {
  session: ActiveWorkout
  userExercises: ReadonlyMap<string, ExerciseMeta>
  chip?: boolean
  onOpen: () => void
}) {
  const timeId = useId()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [])
  const base = planCut(session, { leftMin: null, clock: false, straight: false }, now, userExercises)
  if (base.openBefore === 0) return null
  const left = remainingMinutes(base.result.fullEstimateSec)
  const cut = session.compression?.cut
  const finishBy = new Date(now + base.result.fullEstimateSec * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (chip) return <TimeChip label={`~${left} min left`} action={cut ? 'Change' : 'Shorten'} onOpen={onOpen} />
  return (
    <button className="time-control" type="button" aria-haspopup="dialog" aria-describedby={timeId} aria-label={cut ? 'Change' : 'Shorten'} onClick={onOpen}>
      <span id={timeId} className="time-control-value">
        ~{left} min left
        {cut
          ? <span className="session-finish-by"><span className="sr-only"> · </span>finish by {finishBy}</span>
          : <span className="sr-only"> · {base.openBefore} {pluralize(base.openBefore, 'set', 'sets')}</span>}
      </span>
      <SlidersHorizontal size={18} aria-hidden="true" />
    </button>
  )
}

// One place in the list, closed or open. Its name stays the same button in both, so focus and the eye keep hold of it.
export function SessionItem({ name, kind, spoken, open, summary, upNext, finished, onOpen, more, blockRef, className, children }: {
  name: string
  kind?: string
  spoken?: string
  open: boolean
  summary: string
  upNext?: boolean
  finished?: boolean
  onOpen: () => void
  more?: ReactNode
  blockRef?: Ref<HTMLDivElement>
  className?: string
  children?: ReactNode
}) {
  return (
    <div ref={blockRef} className={['workout-item', open && 'workout-block', open && className].filter(Boolean).join(' ')}>
      <div className="workout-item-head">
        <div className="workout-item-heading" role={open ? 'heading' : undefined} aria-level={open ? 2 : undefined}>
          <button
            type="button"
            className={open ? 'workout-item-name' : 'workout-list-row'}
            data-next={(!open && upNext) || undefined}
            data-finished={(!open && finished) || undefined}
            aria-expanded={open}
            aria-disabled={open || undefined}
            tabIndex={open ? -1 : undefined}
            aria-label={open ? undefined : spoken}
            onClick={open ? undefined : workoutMove(onOpen)}
          >
            {!open && finished && <Check size={15} aria-hidden="true" />}
            <span className={`workout-item-title ${open ? 'workout-exercise-name' : 'workout-list-name'}`} data-long={name.length > 30 || undefined}>
              {name}
            </span>
            {!open && <small className="tabular-nums">{kind && <span className="workout-list-kind">{kind}</span>}{summary}</small>}
            {!open && !finished && (upNext ? <ArrowRight size={18} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />)}
          </button>
        </div>
        {open && more}
      </div>
      {open && <div className="workout-item-body">{children}</div>}
    </div>
  )
}

// The highlight behind the current row: one element, so it can travel from set to set.
export function SetMark() {
  const ref = useRef<HTMLDivElement>(null)
  const place = () => {
    const mark = ref.current
    const row = mark?.parentElement?.querySelector<HTMLElement>('.workout-set-row[data-current]')
    if (!mark) return
    mark.hidden = !row
    if (!row) return
    mark.style.top = `${row.offsetTop}px`
    mark.style.height = `${row.offsetHeight}px`
  }
  useLayoutEffect(place)
  useLayoutEffect(() => {
    const list = ref.current?.parentElement
    if (!list || typeof ResizeObserver === 'undefined') return
    const resized = new ResizeObserver(place)
    resized.observe(list)
    return () => resized.disconnect()
  }, [])
  return <div ref={ref} className="workout-set-mark" aria-hidden="true" />
}

interface GroupBlockProps extends GroupSetsProps {
  selection?: RowSelection | null
  open?: boolean
  upNext?: boolean
  blockRef?: Ref<HTMLDivElement>
}

export function GroupBlock({ open = true, upNext, onOpen, blockRef, selection, ...sets }: GroupBlockProps) {
  const { session, indices } = sets
  const members = indices.map((index) => session.exercises[index]!)
  const names = members.map((member) => member.name)
  const rounds = Math.max(...members.map((member) => member.sets.length))
  const doneRounds = Math.min(...members.map((member) => member.sets.filter((set) => set.done).length))
  const kind = members.length === 2 ? 'Superset' : 'Circuit'
  return (
    <section className="workout-group" data-open={open || undefined} aria-label={open ? kind : undefined}>
      <SessionItem
        name={open ? kind : names.join(' + ')}
        kind={open ? undefined : kind}
        spoken={`${kind}: ${names.join(' and ')}. Open`}
        open={open}
        summary={`${doneRounds ? `${doneRounds} of ${rounds}` : rounds} ${pluralize(rounds, 'round', 'rounds')}`}
        upNext={upNext}
        onOpen={() => onOpen?.(resumeGroup(session, indices, selection))}
        blockRef={blockRef}
      >
        <GroupSets {...sets} onOpen={onOpen} />
      </SessionItem>
    </section>
  )
}

interface GroupSetsProps {
  onOpen?: (index: number) => void
  session: ActiveWorkout
  indices: number[]
  currentIndex: number
  panelSet: number
  units: Units
  targets?: (TemplateExercise | undefined)[]
  userId?: string
  userExercises: ReadonlyMap<string, ExerciseMeta>
  inlinePanel?: ReactNode
  // The current member's progression hint, as its own ledger would show it.
  hint?: { suggestion: SessionHint; onApply: () => void; onDismiss: () => void } | null
  drawnSetId: string | null
  onSelect: (exerciseIndex: number, setIndex: number) => void
  onToggle: (exerciseIndex: number, setIndex: number) => void
  onRemove: (exerciseIndex: number) => void
  onRemoveSet: (exerciseIndex: number, setIndex: number) => void
  onAddRound: (indices: number[], button: HTMLButtonElement) => void
}

// Its members once, then every set in the order it is done, round by round.
function GroupSets({ session, indices, currentIndex, panelSet, units, targets, userId, userExercises, inlinePanel, hint, drawnSetId, onOpen, onSelect, onToggle, onRemove, onRemoveSet, onAddRound }: GroupSetsProps) {
  const members = indices.map((index) => session.exercises[index]!)
  const { sessions, retry } = usePreviousSessions(userId, members, session.sessionId)
  const references = indices.map((member, index) => setReference(sessions?.[index], sessions ? targets?.[member] : undefined, units))
  const labels = new Set(references.map(reference => reference.label))
  const column = labels.size === 1 ? references[0]!.label : labels.has('Target') ? 'Last / Target' : 'Last'
  const rows = roundRows(session.exercises, indices)
  const roles = sessionRoles(session.exercises, userExercises)
  const rest = groupRestSec(indices.map((index) => roles[index] ?? 'compound'), session.compression?.shortRest === true, false)
  const letter = (index: number) => MEMBER_LETTERS[indices.indexOf(index)] ?? '?'
  const reducedMotion = useReducedMotion()
  const shownSet = useRef<string | null>(null)
  const currentAt = rows.findIndex(({ member, setIndex }) => member === currentIndex && setIndex === panelSet)
  const hinted = session.exercises[currentIndex]
  // Only the desktop panel scrolls with the list. MobileSessionLayout measures the fixed panel.
  const followCurrent = (id: string) => (node: HTMLDivElement | null) => {
    if (!node || shownSet.current === id) return
    const opened = shownSet.current === null
    shownSet.current = id
    if (!opened) node.scrollIntoView?.({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' })
  }
  const panel = inlinePanel && (
    <motion.div key="set-panel" layout="position" transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}>
      {inlinePanel}
    </motion.div>
  )
  // Rows are keyed by their side of the panel: a row crosses it on remount, so the panel never moves and keeps focus.
  const side = (position: number) => (!panel ? '' : currentAt < 0 || position <= currentAt ? ':before' : ':after')
  const items: ReactNode[] = []
  rows.forEach(({ round, member, setIndex }, position) => {
    const exercise = session.exercises[member]!
    const set = exercise.sets[setIndex]!
    const current = position === currentAt
    const reference = references[indices.indexOf(member)]!
    const last = reference.value(setIndex)
    const label = `${round + 1}${letter(member)}`
    const roundEnd = rows[position + 1] !== undefined && rows[position + 1]!.round !== round
    const id = set.clientId ?? label
    items.push(
      <div key={`${id}${side(position)}`} ref={current && inlinePanel ? followCurrent(id) : undefined} className="workout-set-row" data-done={set.done || undefined} data-current={current || undefined}>
        <button type="button" className="workout-set-toggle" onClick={workoutMove(() => onToggle(member, setIndex), checkTarget(id, set))}
          aria-label={`${set.done ? 'Unmark' : 'Mark'} set ${label} for ${exercise.name}`}>
          {label}
          {set.done && !current && <SetTick size={13} draw={drawnSetId !== null && drawnSetId === set.clientId} />}
        </button>
        <button
          type="button"
          className="workout-set-values tabular-nums"
          onClick={() => onSelect(member, setIndex)}
          aria-pressed={current}
          aria-label={`${label}, ${exercise.name}: ${reference.label === 'Target' ? 'target' : 'last'} ${last}, today ${setPairSpokenLabel(set, units)}${set.done ? ', logged' : ''}`}
        >
          <span className="workout-set-previous">{labels.size > 1 && reference.label === 'Target' && <small>Target </small>}{last}</span>
          <span className="workout-set-today">{setPairLabel(set, units)}</span>
        </button>
        <button type="button" className="workout-set-remove" style={{ color: 'var(--muted-soft)' }} onClick={() => onRemoveSet(member, setIndex)}
          aria-label={`Remove set ${label} for ${exercise.name}`}>
          <X size={15} />
        </button>
      </div>,
    )
    if (current && panel) items.push(panel)
    if (roundEnd && rest > 0) items.push(<p key={`rest-${round}${side(position + 1)}`} className="workout-round-rest" aria-hidden="true"><span>rest {clock(rest)}</span></p>)
  })
  if (currentAt < 0 && panel) items.push(panel)

  return (
    <>
      {members.map((member, position) => {
        const index = indices[position]!
        const current = index === currentIndex
        return (
          <div key={member.clientId ?? position} className="workout-group-member" data-focused={current || undefined}>
            <div className="min-w-0 flex-1" role="heading" aria-level={3}>
              <button type="button" className="workout-group-pick" aria-pressed={current} tabIndex={current ? -1 : undefined}
                onClick={current ? undefined : workoutMove(() => onOpen?.(index))}>
                <span className="workout-group-letter" aria-hidden="true">{MEMBER_LETTERS[position]}</span>
                <span className="workout-group-name">{member.name}</span>
              </button>
            </div>
            <button type="button" className="workout-exercise-more" onClick={() => onRemove(index)} aria-label={`More for ${member.name}`}>
              <Ellipsis size={18} aria-hidden="true" />
            </button>
          </div>
        )
      })}
      {hint && hinted && hinted.sets.some((set) => !set.done) && (
        <OverloadHint hint={hint.suggestion} onApply={hint.onApply} onDismiss={hint.onDismiss} />
      )}
      <div className="workout-set-header" aria-hidden="true">
        <span>Set</span>
        <span>{column}</span>
        <span>Today · {units}</span>
        <span />
      </div>
      <div className="workout-set-list">{!inlinePanel && <SetMark />}{items}</div>
      {retry && <HistoryRetry onRetry={retry} />}
      <button type="button" className="workout-add-set w-full" onClick={(event) => onAddRound(indices, event.currentTarget)}>
        <span className="inline-flex items-center justify-center gap-2"><Plus size={15} strokeWidth={2.4} />Add round</span>
      </button>
    </>
  )
}
