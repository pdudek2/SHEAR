import type { CompressionProposal, LaunchItem } from './compressionRecord'
import { todayLaunch, type NextSessionRecommendation } from './nextSessionRecommendation'
import { pickBudget, type CutPick } from './sessionCut'

export const MAX_BUDGET = 240

// `usual` is the day as suggested: the whole plan, or its lighter version after a break or a low check-in.
export function todayScale(minimum: number, full: number, selected: number, usual = full) {
  const values = [...new Set([minimum, ...[20, 30].filter(m => m > minimum && m < usual), usual, full])]
  if (!values.includes(selected)) {
    const shorter = values.filter(m => m !== usual && m !== full)
    if (!shorter.length || selected > full) values.push(selected)
    else {
      const closest = shorter.reduce((a, b) => Math.abs(a - selected) <= Math.abs(b - selected) ? a : b)
      values[values.indexOf(closest)] = selected
    }
  }
  return values.sort((a, b) => a - b)
}

// A drag along the scale takes over from a tap or the page's scroll once it is clearly sideways.
export const isScaleDrag = (dx: number, dy: number, slop: number) => Math.abs(dx) >= slop && Math.abs(dx) > Math.abs(dy)

// The point under the finger, `at` being the part of the scale's width to its left.
export const scalePoint = (at: number, count: number) => Math.max(0, Math.min(count - 1, Math.floor(at * count)))

// Up to the usual length the day is cut from its suggested version, above it from the whole plan.
export function todayPick(pick: NonNullable<CutPick>, now: number, usual: number, full: number): { pick: CutPick; fullSets: boolean } {
  const min = pickBudget(pick, now)!
  return { pick: pick.kind === 'left' && (min === usual || min >= full) ? null : pick, fullSets: min > usual }
}

export function finishTime(value: string, now: number): CutPick {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null
  const [hours, minutes] = value.split(':').map(Number)
  const date = new Date(now)
  date.setHours(hours!, minutes!, 0, 0)
  if (+date <= now) date.setDate(date.getDate() + 1)
  if (date.getHours() !== hours || (+date - now) > MAX_BUDGET * 60_000) return null
  return { kind: 'clock', at: +date }
}

export function proposalMode(plan: NextSessionRecommendation | null, budget: number | null): CompressionProposal['mode'] {
  return budget === null ? 'usual' : plan?.record?.mode ?? 'usual'
}

function sameWorkout(shown: LaunchItem[] | undefined, current: LaunchItem[]) {
  return shown?.length === current.length && current.every(({ dayExerciseIndex, sets, group }, index) => {
    const item = shown[index]!
    return item.dayExerciseIndex === dayExerciseIndex && item.sets === sets && item.group === group
  })
}

export function prepareTodayStart({ pick, at, shown, recommend, checkedIn, proposals }: {
  pick: CutPick
  at: number
  shown: LaunchItem[] | undefined
  recommend: (budget: number | null) => NextSessionRecommendation | null
  checkedIn: boolean
  proposals: CompressionProposal[]
}) {
  const budgetMin = pickBudget(pick, at)
  const plan = recommend(budgetMin)
  if (budgetMin !== null && !plan) {
    return { status: 'unavailable', message: 'Reconnect and reload the plan before starting with a time limit.' } as const
  }
  if (plan && (!plan.compression.fits || (pick?.kind === 'clock' && (pick.at <= at || !sameWorkout(shown, plan.launch))))) {
    return { status: 'review', message: 'Review the workout before starting.' } as const
  }
  const mode = proposalMode(plan, budgetMin)
  const last = proposals[proposals.length - 1]
  const history = last && last.mode !== mode ? [...proposals, { budgetMin, mode }].slice(-12) : proposals
  return { status: 'ready', plan, launch: todayLaunch(plan, checkedIn, { budgetMin, proposals: history }) } as const
}
