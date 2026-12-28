import { useLayoutEffect, useRef } from 'react'
import { TODAY_MOTION } from '../shared/motion'
import type { TodayChoice } from '../store/dashboardStore'

const { leave, shift, travel, enter, reveal } = TODAY_MOTION
const easing = `cubic-bezier(${TODAY_MOTION.ease.join(',')})`
// The least room between two names on the move: the padding of one row.
const GAP = 4

// The day's rows and the week that stands under them.
function rowsOf(plan: HTMLElement) {
  const top = plan.getBoundingClientRect().top
  const rows = new Map<string, { row: HTMLElement; center: number; half: number; cut: boolean; opacity: number }>()
  for (const row of plan.querySelectorAll<HTMLElement>('[data-today-row], .train-strip')) {
    const rect = row.getBoundingClientRect()
    rows.set(row.dataset.todayRow ?? 'week', {
      row, center: rect.top + rect.height / 2 - top,
      half: (row.querySelector('.train-fill-name') ?? row).getBoundingClientRect().height / 2,
      cut: row.dataset.state === 'cut', opacity: Number(getComputedStyle(row).opacity),
    })
  }
  return rows
}

export function useTodayReflow(choice: TodayChoice, reduced: boolean) {
  const planRef = useRef<HTMLDivElement>(null)
  const before = useRef<ReturnType<typeof rowsOf> | null>(null)

  function captureRows() {
    const plan = planRef.current
    if (reduced || !plan || typeof plan.animate !== 'function') return
    if (!plan.querySelector('.train-fill-group')) before.current = rowsOf(plan)
  }

  useLayoutEffect(() => {
    const plan = planRef.current
    const previous = before.current
    before.current = null
    if (reduced || !plan || !previous?.size || plan.querySelector('.train-fill-group')) return

    const animations: Animation[] = []
    const rows = [...rowsOf(plan)].flatMap(([key, now]) => {
      const was = previous.get(key)
      return was ? [{ ...now, from: was.center, opacity: was.opacity, turned: was.cut !== now.cut }] : []
    })
    // Rows slide in step, so names that start apart in list order stay apart. A row that changes sides past a visible
    // name hides on the way; one already fading stays hidden only while another name is in its way.
    const hidden = new Set(rows.filter((item, index) => rows.some((other, at) => {
      if (at === index) return false
      const apart = at < index ? item.from - other.from : other.from - item.from
      return item.opacity < 1 ? apart < item.half + other.half + GAP : item.turned && other.opacity === 1 && apart < 0
    })))
    const unseen = (item: typeof rows[number]) => hidden.has(item) && (item.opacity < 1 || !item.cut)
    // A name takes its new lines at once, so the rows under it start clear of them.
    let bottom = -Infinity
    for (const item of rows.filter(item => !unseen(item)).sort((a, b) => a.from - b.from)) {
      item.from = Math.max(item.from, bottom + GAP + item.half)
      bottom = item.from + item.half
    }
    for (const item of rows) {
      const { row, center, cut, from, opacity } = item
      const dy = from - center
      if (unseen(item)) {
        animations.push(row.animate([
          { transform: `translateY(${cut ? 5 : -4}px)`, opacity: 0, visibility: 'hidden' },
          { transform: 'translateY(0)', opacity: 1, visibility: 'visible' },
        ], { delay: enter, duration: reveal, easing, fill: 'backwards' }))
      } else if (hidden.has(item)) {
        const duration = enter + reveal
        animations.push(row.animate([
          { transform: `translateY(${dy}px)`, opacity: 1 },
          { transform: `translateY(${dy + 4}px)`, opacity: 0, offset: leave / duration },
          { transform: 'translateY(5px)', opacity: 0, offset: enter / duration, easing },
          { transform: 'translateY(0)', opacity: 1 },
        ], { duration }))
      } else {
        if (opacity < 1) animations.push(row.animate([{ opacity }, { opacity: 1 }], { duration: reveal }))
        if (Math.abs(dy) > 0.5) animations.push(row.animate(
          [{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
          { delay: shift, duration: travel, easing, fill: 'backwards' },
        ))
      }
    }
    return () => animations.forEach(animation => animation.cancel())
  }, [choice, reduced])

  return { planRef, captureRows }
}
