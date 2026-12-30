import { Fragment, type MouseEventHandler, type CSSProperties, type ReactNode } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { ArrowRight, Check, ChevronRight } from 'lucide-react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import type { NextSessionRecommendation } from '../shared/nextSessionRecommendation'
import { EASE, FADE, SPRING, TODAY_MOTION } from '../shared/motion'
import type { CutPlan } from '../shared/sessionCut'
import type { weekMeasure } from '../shared/week'
import { sessionBlocks, templateStartWeight } from '../shared/workoutDisplay'
import { templateExerciseKey, type TemplateExercise, type TemplateExerciseHistoryMap, type WorkoutTemplate } from '../lib/templateService'
import { kgStringToDisplayWeight } from '../lib/weightUnits'
import { pluralize } from '../lib/pluralize'
import { weekCountLabel } from '../lib/workoutCopy'
import type { Units } from '../lib/userProfile'
import { useWorkoutStore, type ActiveWorkout } from '../store/workoutStore'
import { workoutMove } from '../shared/workoutPress'
import { chooseExercise, resumeRows } from '../shared/workoutSelection'

interface Row {
  key: string
  name: string
  // The current set, on a second line under the name, so the numbers column keeps its width.
  note?: string
  countLabel?: string
  sets: ReactNode
  kg: string | null
  state?: 'done' | 'cut'
  // Without it the row is not a link: a cut exercise, or a preview.
  onOpen?: MouseEventHandler<HTMLButtonElement>
}
interface Group { key: string; members: Row[] }

const weightLabel = (kg: number | string, units: Units) => (Number(kg) > 0 ? `${kgStringToDisplayWeight(String(kg), units)} ${units}` : null)

function CutLine({ cut, today, preview }: { cut: Row[]; today?: boolean; preview?: boolean }) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  if (reduced) return cut.length > 0 ? <i className="train-fill-seam" aria-hidden="true" /> : null
  const transition = today
    ? { duration: TODAY_MOTION.line / 1000, delay: TODAY_MOTION.enter / 1000, ease: TODAY_MOTION.ease }
    : { type: 'spring' as const, ...SPRING.layout, delay: FADE.out }
  return (
    <AnimatePresence initial={!!preview} mode="popLayout">
      {cut.length > 0 && (
        <motion.i
          key={cut.map((item) => item.key).join('|')}
          className="train-fill-seam"
          aria-hidden="true"
          style={{ originX: 0 }}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1, transition }}
          exit={today
            ? { scaleX: 0, transition: { duration: TODAY_MOTION.shift / 1000 } }
            : { opacity: 0, transition: { duration: FADE.out, ease: EASE.out } }}
        />
      )}
    </AnimatePresence>
  )
}

// Rows grow when the day is short; sets × reps and the weight stand in two columns shared by every row.
function Rows({ kept, cut, preview, today }: { today?: boolean; kept: (Row | Group)[]; cut: Row[]; preview?: boolean }) {
  const row = (item: Row, letter?: string) => {
    const cells = (
      <>
        <span className="train-fill-name">{letter && <span className="train-fill-letter">{letter}</span>}{item.name}{item.note && <b className="train-fill-note">{item.note}</b>}</span>
        <span className="train-fill-sets" role={item.countLabel ? 'img' : undefined} aria-label={item.countLabel}>{item.sets}</span>
        <span className="train-fill-kg">{item.kg}</span>
        {item.state === 'done'
          ? <><Check size={16} aria-hidden="true" /><span className="sr-only">Done</span></>
          : item.onOpen && <ChevronRight size={16} aria-hidden="true" />}
      </>
    )
    return item.onOpen ? (
      <button key={item.key} type="button" aria-label={item.countLabel ? [letter, item.name, item.countLabel, item.kg].filter(Boolean).join(' ') : undefined} className="train-fill-row" data-today-row={today ? item.key : undefined} data-state={item.state} onClick={item.onOpen}>
        {cells}
      </button>
    ) : (
      <div key={item.key} className="train-fill-row" data-today-row={today ? item.key : undefined} data-state={item.state}>
        {cells}
      </div>
    )
  }
  const rows = kept.reduce((sum, item) => sum + ('members' in item ? item.members.length : 1), cut.length)
  // What the row height is worked out from: every row, the struck ones among them, the group headings.
  const counts = { '--rows': rows, '--cut': cut.length, '--heads': kept.filter((item) => 'members' in item).length } as CSSProperties
  return (
    <MotionConfig reducedMotion="user">
      <div className="train-fill" data-long-day={today && rows >= 8 ? true : undefined} data-preview={preview || undefined} style={counts}>
        {[...kept.map((item) => {
          if (!('members' in item)) return row(item)
          // The session's marking of a pair or circuit: its kind and a letter per member.
          const kind = item.members.length === 2 ? 'Superset' : 'Circuit'
          return (
            <div key={item.key} className="train-fill-group" role="group" aria-label={kind}>
              <p className="workout-group-title" aria-hidden="true"><strong>{kind}</strong></p>
              {item.members.map((member, position) => row(member, String.fromCharCode(65 + position)))}
            </div>
          )
        }),
        <CutLine key="seam" cut={cut} today={today} preview={preview} />,
        ...cut.map((item) => row(item))]}
      </div>
    </MotionConfig>
  )
}

export function TodayList({ template, dayIndex, today, best, units, onOpen }: {
  template: WorkoutTemplate
  dayIndex: number
  // Null shows the day as written in the plan.
  today: NextSessionRecommendation | null
  // The last best set per exercise; null while it loads, so no weight is shown yet.
  best: TemplateExerciseHistoryMap | null
  units: Units
  // Without it the list is a preview: no links.
  onOpen?: (exercise: TemplateExercise) => void
}) {
  const exercises = template.days[dayIndex]?.exercises ?? []
  const blocks = today?.compression.blocks ?? exercises.map((exercise, index) => ({ items: [{ index, sets: exercise.sets }] }))
  const toRow = (index: number, sets: number): Row | null => {
    const exercise = exercises[index]
    if (!exercise) return null
    const changed = sets > 0 && sets < exercise.sets
    return {
      key: `${exercise.exerciseSource}:${exercise.exerciseId}:${index}`,
      name: exercise.name,
      countLabel: changed ? `${sets} of ${exercise.sets} sets, ${exercise.targetReps} reps` : undefined,
      sets: changed ? (
        <span aria-hidden="true"><span className="today-previous-sets">{exercise.sets}</span><b>{sets}</b> × {exercise.targetReps}</span>
      ) : `${exercise.sets} × ${exercise.targetReps}`,
      kg: best ? weightLabel(templateStartWeight(exercise, best.get(templateExerciseKey(exercise.exerciseId, exercise.exerciseSource))), units) : null,
      state: sets === 0 ? 'cut' : undefined,
      onOpen: sets > 0 && onOpen ? () => onOpen(exercise) : undefined,
    }
  }
  const kept = blocks.flatMap((block): (Row | Group)[] => {
    const live = block.items.filter((item) => item.sets > 0)
    const members = live.flatMap((item) => toRow(item.index, item.sets) ?? [])
    return members.length > 1 ? [{ key: `group:${members[0]!.key}`, members }] : members
  })
  const cut = blocks.flatMap((block) => block.items.filter((item) => item.sets === 0))
    .sort((a, b) => a.index - b.index)
    .flatMap((item) => toRow(item.index, 0) ?? [])
  return <Rows today={!!onOpen} kept={kept} cut={cut} preview={!onOpen} />
}

// The running workout: a thin bar of logged sets, then its exercises in session order with the current one on its next set.
export function TrainLive({ session, units, onOpen }: { session: ActiveWorkout; units: Units; onOpen: () => void }) {
  const sets = session.exercises.flatMap((exercise) => exercise.sets)
  const done = sets.filter((set) => set.done).length
  const selection = useWorkoutStore(state => state.selection)
  const { index: focus, sets: selected } = resumeRows(session, selection)
  // With every set logged the session's pointer rests on the last exercise, which is done, not current.
  const current = session.exercises[focus]?.sets.some((set) => !set.done) ? focus : -1
  const toRow = (index: number): Row => {
    const exercise = session.exercises[index]!
    const at = selected[index]!
    const next = exercise.sets[at]
    const count = exercise.sets.length
    return {
      key: exercise.clientId ?? `${exercise.exerciseSource}:${exercise.exerciseId}:${index}`,
      name: exercise.name,
      note: index === current ? `Set ${at + 1} of ${count}` : undefined,
      sets: next?.reps ? `${count} × ${next.reps}` : count ? `${count} ${pluralize(count, 'set', 'sets')}` : null,
      kg: next ? weightLabel(next.weight, units) : null,
      state: count > 0 && exercise.sets.every((set) => set.done) ? 'done' : undefined,
      onOpen: workoutMove(() => {
        const id = exercise.clientId
        if (id) useWorkoutStore.setState(state => ({ selection: chooseExercise(state.selection, session.sessionId, id) }))
        onOpen()
      }),
    }
  }
  const kept = sessionBlocks(session.exercises).map((block): Row | Group => (block.kind === 'single' ? toRow(block.index) : {
    key: `group:${block.group}`,
    members: block.indices.map(toRow),
  }))
  return (
    <>
      {sets.length > 0 && (
        <div className="train-sets-bar" role="progressbar" aria-label="Sets done" aria-valuemin={0} aria-valuemax={sets.length} aria-valuenow={done} aria-valuetext={`${done} of ${sets.length} ${pluralize(sets.length, 'set', 'sets')}`}>
          <i style={{ width: `${(done / sets.length) * 100}%` }} />
        </div>
      )}
      <Rows kept={kept} cut={[]} />
    </>
  )
}

// The open sets of a running workout, in its order: as they stand, or before and after a cut.
export function CutList({ session, plan }: { session: ActiveWorkout; plan: CutPlan }) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const open = session.exercises.flatMap((exercise, index) => {
    const had = plan.before[index]! - plan.done[index]!
    return had > 0 ? [{
      key: exercise.clientId ?? `${exercise.exerciseSource}:${exercise.exerciseId}:${index}`,
      name: exercise.name, had, left: Math.max(0, plan.after[index]! - plan.done[index]!), group: plan.groups[index], letter: '', kind: '',
    }] : []
  })
  const seen = new Set<string>()
  const rows = open.flatMap((row) => {
    const { group } = row
    const members = group && row.left > 0 ? open.filter((other) => other.group === group && other.left > 0) : []
    if (!group || members.length < 2) return [row]
    if (seen.has(group)) return []
    seen.add(group)
    const kind = members.length === 2 ? 'Superset' : 'Circuit'
    return members.map((member, at) => ({ ...member, letter: String.fromCharCode(65 + at), kind: at === 0 ? kind : '' }))
  })
  const order = rows.map(({ key, letter }) => key + letter).join('|')
  // One flat list keeps each row mounted, so grouping glides it to its place.
  return (
    <div className="cut-list">
      {rows.map(({ key, name, had, left, letter, kind }) => (
        <Fragment key={key}>
          {kind && <p className="cut-kind">{kind}</p>}
          <motion.div className="cut-row" layout={reduced ? false : 'position'} layoutDependency={order} transition={{ duration: 0.16, ease: EASE.out }} data-out={left === 0 || undefined}>
            <span>{letter && <i>{letter}</i>}{name}</span>
            {plan.changed ? (
              <span className="cut-count" role="img" aria-label={left === 0 ? `${had} ${pluralize(had, 'set', 'sets')}, out` : `${left} of ${had} ${pluralize(had, 'set', 'sets')}`}>
                {left !== had && <><small>{had}</small><ArrowRight size={14} aria-hidden="true" /></>}
                <b key={left}>{left || 'Out'}</b>
              </span>
            ) : <span className="cut-count">{had} {pluralize(had, 'set', 'sets')}</span>}
          </motion.div>
        </Fragment>
      ))}
    </div>
  )
}

// Train's week: the strip of days and one number, workouts against the goal.
export function TrainWeek({ week, goal }: { week: ReturnType<typeof weekMeasure>; goal: number }) {
  return (
    <div className="train-strip" role="group" aria-label="This week">
      <div className="train-days" aria-hidden="true">
        {week.days.map((day) => (
          <span key={day.label} data-done={day.workouts > 0} data-today={day.isToday} title={day.label}>
            {day.label.charAt(0)}
          </span>
        ))}
      </div>
      <span className="train-strip-count">{weekCountLabel(week.done, goal)}<span className="sr-only"> workouts</span></span>
    </div>
  )
}
