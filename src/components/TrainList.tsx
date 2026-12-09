import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { Check, ChevronRight } from 'lucide-react'
import type { NextSessionRecommendation } from '../shared/nextSessionRecommendation'
import { BEAT, EASE, FADE, SPRING } from '../shared/motion'
import type { CutPlan } from '../shared/sessionCut'
import type { weekMeasure } from '../shared/week'
import { focusExerciseIndex, focusSetIndex, sessionBlocks, templateStartWeight } from '../shared/workoutDisplay'
import { templateExerciseKey, type TemplateExercise, type TemplateExerciseHistoryMap, type WorkoutTemplate } from '../lib/templateService'
import { kgStringToDisplayWeight } from '../lib/weightUnits'
import { pluralize } from '../lib/pluralize'
import { weekCountLabel } from '../lib/workoutCopy'
import type { Units } from '../lib/userProfile'
import type { ActiveWorkout } from '../store/workoutStore'

interface Row {
  key: string
  name: string
  // The current set, on a second line under the name, so the numbers column keeps its width.
  note?: string
  sets: ReactNode
  kg: string | null
  state?: 'done' | 'cut'
  // Without it the row is not a link: a cut exercise, or a preview.
  onOpen?: () => void
}
interface Group { key: string; members: Row[] }

const reflow = { layout: { type: 'spring', ...SPRING.layout, delay: BEAT.reflow } } as const
const weightLabel = (kg: number | string, units: Units) => (Number(kg) > 0 ? `${kgStringToDisplayWeight(String(kg), units)} ${units}` : null)

// Rows grow when the day is short; sets × reps and the weight stand in two columns shared by every row.
function Rows({ kept, cut, quiet, preview }: { kept: (Row | Group)[]; cut: Row[]; quiet?: boolean; preview?: boolean }) {
  // A row that becomes a link or stops being one is a new element; the layout id lets it still slide from where it was.
  const list = useId()
  const row = (item: Row, letter?: string) => {
    const cells = (
      <>
        <span className="train-fill-name">{letter && <span className="train-fill-letter">{letter}</span>}{item.name}{item.note && <b className="train-fill-note">{item.note}</b>}</span>
        <span className="train-fill-sets">{item.sets}</span>
        <span className="train-fill-kg">{item.kg}</span>
        {item.state === 'done'
          ? <><Check size={16} aria-hidden="true" /><span className="sr-only">Done</span></>
          : item.onOpen && <ChevronRight size={16} aria-hidden="true" />}
      </>
    )
    return item.onOpen ? (
      <motion.button layout="position" layoutId={list + item.key} transition={reflow} key={item.key} type="button" className="train-fill-row" data-state={item.state} onClick={item.onOpen}>
        {cells}
      </motion.button>
    ) : (
      <motion.div layout="position" layoutId={list + item.key} transition={reflow} key={item.key} className="train-fill-row" data-state={item.state}>
        {cells}
      </motion.div>
    )
  }
  const rows = kept.reduce((sum, item) => sum + ('members' in item ? item.members.length : 1), cut.length)
  // What the row height is worked out from: every row, the struck ones among them, the group headings.
  const counts = { '--rows': rows, '--cut': cut.length, '--heads': kept.filter((item) => 'members' in item).length } as CSSProperties
  return (
    <MotionConfig reducedMotion="user">
      <div className="train-fill" data-quiet={quiet || undefined} data-preview={preview || undefined} style={counts}>
        {/* One keyed list, so a row crossing the red line is the same element and slides instead of remounting. */}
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
        <AnimatePresence key="seam" initial={!!preview} mode="popLayout">
          {cut.length > 0 && (
            // A different cut is a new line, drawn once the rows have moved.
            <motion.i
              layout="position"
              key={cut.map((item) => item.key).join('|')}
              className="train-fill-seam"
              aria-hidden="true"
              style={{ originX: 0 }}
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1, transition: { type: 'spring', ...SPRING.layout, delay: BEAT.line } }}
              exit={{ opacity: 0, transition: { duration: FADE.out, ease: EASE.out } }}
              transition={reflow}
            />
          )}
        </AnimatePresence>,
        ...cut.map((item) => row(item))]}
      </div>
    </MotionConfig>
  )
}

// The day Start launches: a changed set count in bold, cut exercises struck under the red line.
export function TodayList({ template, dayIndex, today, best, units, held = false, quiet, onOpen }: {
  template: WorkoutTemplate
  dayIndex: number
  // Null shows the day as written in the plan.
  today: NextSessionRecommendation | null
  // The last best set per exercise; null while it loads, so no weight is shown yet.
  best: TemplateExerciseHistoryMap | null
  units: Units
  // A held list keeps its shape while the Shorten sheet covers it, then rearranges once.
  held?: boolean
  quiet?: boolean
  // Without it the list is a preview: no links.
  onOpen?: (exercise: TemplateExercise) => void
}) {
  const exercises = template.days[dayIndex]?.exercises ?? []
  const blocks = today?.compression.blocks ?? exercises.map((exercise, index) => ({ items: [{ index, sets: exercise.sets }] }))
  const signature = blocks.map((block) => block.items.map((item) => `${item.index}:${item.sets}`).join('+')).join('|')
  const [shown, setShown] = useState({ signature, blocks })
  if (!held && shown.signature !== signature) setShown({ signature, blocks })

  const toRow = (index: number, sets: number): Row | null => {
    const exercise = exercises[index]
    if (!exercise) return null
    return {
      key: `${exercise.exerciseSource}:${exercise.exerciseId}:${index}`,
      name: exercise.name,
      sets: sets > 0 && sets < exercise.sets ? <><b>{sets}</b> × {exercise.targetReps}</> : `${exercise.sets} × ${exercise.targetReps}`,
      kg: best ? weightLabel(templateStartWeight(exercise, best.get(templateExerciseKey(exercise.exerciseId, exercise.exerciseSource))), units) : null,
      state: sets === 0 ? 'cut' : undefined,
      onOpen: sets > 0 && onOpen ? () => onOpen(exercise) : undefined,
    }
  }
  const kept = shown.blocks.flatMap((block): (Row | Group)[] => {
    const live = block.items.filter((item) => item.sets > 0)
    const members = live.flatMap((item) => toRow(item.index, item.sets) ?? [])
    return members.length > 1 ? [{ key: `group:${members[0]!.key}`, members }] : members
  })
  const cut = shown.blocks.flatMap((block) => block.items.filter((item) => item.sets === 0))
    .sort((a, b) => a.index - b.index)
    .flatMap((item) => toRow(item.index, 0) ?? [])
  return <Rows kept={kept} cut={cut} quiet={quiet} preview={!onOpen} />
}

// The running workout: a thin bar of logged sets, then its exercises in session order with the current one on its next set.
export function TrainLive({ session, units, onOpen }: { session: ActiveWorkout; units: Units; onOpen: () => void }) {
  const sets = session.exercises.flatMap((exercise) => exercise.sets)
  const done = sets.filter((set) => set.done).length
  const focus = focusExerciseIndex(session.exercises)
  // With every set logged the session's pointer rests on the last exercise, which is done, not current.
  const current = session.exercises[focus]?.sets.some((set) => !set.done) ? focus : -1
  const toRow = (index: number): Row => {
    const exercise = session.exercises[index]!
    const at = focusSetIndex(exercise.sets)
    const next = exercise.sets[at]
    const count = exercise.sets.length
    return {
      key: exercise.clientId ?? `${exercise.exerciseSource}:${exercise.exerciseId}:${index}`,
      name: exercise.name,
      note: index === current ? `Set ${at + 1} of ${count}` : undefined,
      sets: next?.reps ? `${count} × ${next.reps}` : count ? `${count} ${pluralize(count, 'set', 'sets')}` : null,
      kg: next ? weightLabel(next.weight, units) : null,
      state: count > 0 && exercise.sets.every((set) => set.done) ? 'done' : undefined,
      onOpen,
    }
  }
  const kept = sessionBlocks(session.exercises).map((block): Row | Group => (block.kind === 'single' ? toRow(block.index) : {
    key: `group:${block.group}`,
    members: block.indices.map(toRow),
  }))
  return (
    <>
      {sets.length > 0 && (
        <div className="train-sets-bar" role="progressbar" aria-label="Sets done" aria-valuemin={0} aria-valuemax={sets.length} aria-valuenow={done} aria-valuetext={`${done} of ${sets.length} sets`}>
          <i style={{ width: `${(done / sets.length) * 100}%` }} />
        </div>
      )}
      <Rows kept={kept} cut={[]} />
    </>
  )
}

// The rest of a running workout after a cut, in the Shorten sheet: open sets per exercise, what goes struck under the line.
export function CutList({ session, plan }: { session: ActiveWorkout; plan: CutPlan }) {
  const open = (index: number) => plan.after[index]! - plan.done[index]!
  const toRow = (index: number): Row => {
    const exercise = session.exercises[index]!
    const had = plan.before[index]! - plan.done[index]!
    const left = open(index)
    return {
      key: exercise.clientId ?? `${exercise.exerciseSource}:${exercise.exerciseId}:${index}`,
      name: exercise.name,
      sets: left > 0 && left < had ? <><b>{left}</b> {pluralize(left, 'set', 'sets')}</> : `${had} ${pluralize(had, 'set', 'sets')}`,
      kg: null,
      state: left > 0 ? undefined : 'cut',
    }
  }
  const seen = new Set<string>()
  const kept = session.exercises.flatMap((_, index): (Row | Group)[] => {
    if (open(index) <= 0) return []
    const group = plan.groups[index]
    if (!group) return [toRow(index)]
    if (seen.has(group)) return []
    seen.add(group)
    const members = session.exercises.flatMap((_, at) => (plan.groups[at] === group && open(at) > 0 ? [at] : []))
    return members.length < 2 ? [toRow(index)] : [{ key: `group:${group}`, members: members.map(toRow) }]
  })
  const cut = session.exercises.flatMap((_, index) => (open(index) <= 0 && plan.before[index]! > plan.done[index]! ? [toRow(index)] : []))
  return <Rows kept={kept} cut={cut} preview />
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
