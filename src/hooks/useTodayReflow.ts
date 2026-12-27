import { useLayoutEffect, useRef } from 'react'
import { TODAY_MOTION } from '../shared/motion'
import type { TodayChoice } from '../store/dashboardStore'

const { leave, shift, travel, enter, reveal } = TODAY_MOTION
const easing = `cubic-bezier(${TODAY_MOTION.ease.join(',')})`

function rowsOf(plan: HTMLElement) {
  const top = plan.getBoundingClientRect().top
  const rows = new Map<string, { row: HTMLElement; center: number; cut: boolean; opacity: number }>()
  for (const row of plan.querySelectorAll<HTMLElement>('[data-today-row]')) {
    const rect = row.getBoundingClientRect()
    rows.set(row.dataset.todayRow!, {
      row, center: rect.top + rect.height / 2 - top,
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
    for (const [key, { row, center, cut }] of rowsOf(plan)) {
      const was = previous.get(key)
      if (!was) continue
      const dy = was.center - center
      if (was.opacity < 1 || (was.cut && !cut)) {
        animations.push(row.animate([
          { transform: `translateY(${cut ? 5 : -4}px)`, opacity: 0, visibility: 'hidden' },
          { transform: 'translateY(0)', opacity: 1, visibility: 'visible' },
        ], { delay: enter, duration: reveal, easing, fill: 'backwards' }))
      } else if (!was.cut && cut) {
        // A row changing sides only crosses the other names while invisible.
        const duration = enter + reveal
        animations.push(row.animate([
          { transform: `translateY(${dy}px)`, opacity: 1 },
          { transform: `translateY(${dy + 4}px)`, opacity: 0, offset: leave / duration },
          { transform: 'translateY(5px)', opacity: 0, offset: enter / duration, easing },
          { transform: 'translateY(0)', opacity: 1 },
        ], { duration }))
      } else if (Math.abs(dy) > 0.5) {
        animations.push(row.animate(
          [{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
          { delay: shift, duration: travel, easing, fill: 'backwards' },
        ))
      }
    }
    return () => animations.forEach(animation => animation.cancel())
  }, [choice, reduced])

  return { planRef, captureRows }
}
