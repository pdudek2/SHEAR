import { useLayoutEffect, useRef } from 'react'
import { restLeftMs } from '../../shared/workoutDisplay'
import { canMove } from './setRoom'

interface Rest { startedAt: number; totalSec: number }

const scale = (part: number) => ({ transform: `scaleX(${part})` })

// Empties the line in one animation up to the moment the rest ends; added time first fills it up from where it is.
function runLine(line: HTMLElement, rest: Rest) {
  const leftMs = restLeftMs(rest, Date.now())
  const part = (afterMs: number) => (leftMs - afterMs) / (rest.totalSec * 1000)
  const shown = new DOMMatrixReadOnly(getComputedStyle(line).transform).a
  line.getAnimations().forEach((animation) => animation.cancel())
  if (!leftMs) return
  const fillMs = Math.min(200, leftMs / 2)
  const fills = canMove(line) && shown < part(fillMs)
  line.animate([
    ...(fills ? [{ ...scale(shown), easing: 'ease-out' }] : []),
    { ...scale(part(fills ? fillMs : 0)), offset: fills ? fillMs / leftMs : 0 },
    scale(0),
  ], { duration: leftMs, fill: 'forwards' })
}

export default function RestLine({ rest, now, className }: { rest: Rest; now: number; className: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const line = ref.current
    if (typeof line?.animate !== 'function') return
    const isRendered = () => line.checkVisibility?.() ?? true
    let rendered = isRendered()
    // The browser's animation clock can stop while the device sleeps, so the line starts over from the time left.
    const run = () => { if (!document.hidden && rendered) runLine(line, rest) }
    run()
    document.addEventListener('visibilitychange', run)
    // A bar under `display: none` has no size; its line stops there and starts over once it is back.
    const sized = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      if (rendered === isRendered()) return
      rendered = !rendered
      if (rendered) run()
      else line.getAnimations().forEach((animation) => animation.cancel())
    }) : null
    sized?.observe(line)
    return () => {
      document.removeEventListener('visibilitychange', run)
      sized?.disconnect()
    }
  }, [rest])

  return <div ref={ref} aria-hidden="true" className={className} style={scale(restLeftMs(rest, now) / (rest.totalSec * 1000))} />
}
