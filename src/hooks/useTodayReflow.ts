import { useLayoutEffect, useRef } from 'react'
import { rowsStart, springAt, TODAY_MOTION } from '../shared/motion'
import type { TodayChoice } from '../store/dashboardStore'

const { leave, settle, enter, reveal } = TODAY_MOTION
const easing = `cubic-bezier(${TODAY_MOTION.ease.join(',')})`
// The least room between two names on the move: the padding of one row.
const GAP = 4
const STEP = 15

interface Glide { animation: Animation; x: number; v: number; delay: number }

// Keyframes of one spring from `x` px away at `v` px/s, so the browser can run it off the main thread.
function glide(row: HTMLElement, x: number, v: number, delay: number): Glide {
  const frames = Array.from({ length: settle / STEP + 1 }, (_, index) => ({
    transform: `translateY(${index * STEP === settle ? 0 : Math.round(springAt(x, v, TODAY_MOTION.rows, index * STEP / 1000).x * 100) / 100}px)`,
  }))
  return { animation: row.animate(frames, { delay, duration: settle, fill: 'backwards' }), x, v, delay }
}

function speedOf(moving: Glide | undefined) {
  const t = moving ? Number(moving.animation.currentTime ?? 0) - moving.delay : 0
  return moving && t > 0 && t < settle ? springAt(moving.x, moving.v, TODAY_MOTION.rows, t / 1000).v : 0
}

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
  const before = useRef<Map<string, { center: number; cut: boolean; opacity: number; v: number }> | null>(null)
  const moving = useRef(new Map<string, Glide>())
  const start = useRef(-Infinity)

  function captureRows() {
    const plan = planRef.current
    if (reduced || !plan || typeof plan.animate !== 'function') return
    if (!plan.querySelector('.train-fill-group')) {
      before.current = new Map([...rowsOf(plan)].map(([key, { center, cut, opacity }]) => [key, { center, cut, opacity, v: speedOf(moving.current.get(key)) }]))
    }
  }

  useLayoutEffect(() => {
    const plan = planRef.current
    const previous = before.current
    before.current = null
    moving.current.clear()
    if (reduced || !plan || !previous?.size || plan.querySelector('.train-fill-group')) return

    const animations: Animation[] = []
    const rows = [...rowsOf(plan)].flatMap(([key, now]) => {
      const was = previous.get(key)
      return was ? [{ ...now, key, from: was.center, v: was.v, opacity: was.opacity, turned: was.cut !== now.cut }] : []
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
    const now = performance.now()
    start.current = rowsStart(now, start.current, rows.some(item => hidden.has(item) && !unseen(item)))
    for (const item of rows) {
      const { row, key, center, cut, from, v, opacity } = item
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
        if (Math.abs(dy) > 0.5 || Math.abs(v) > 1) {
          const slide = glide(row, dy, v, start.current - now)
          moving.current.set(key, slide)
          animations.push(slide.animation)
        }
      }
    }
    return () => animations.forEach(animation => animation.cancel())
  }, [choice, reduced])

  return { planRef, captureRows }
}
