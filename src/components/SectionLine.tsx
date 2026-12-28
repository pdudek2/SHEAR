import { useLayoutEffect, useRef } from 'react'
import { useReducedMotion } from 'framer-motion'
import { omegaOf, SPRING, springAt } from '../shared/motion'

const omega = omegaOf(SPRING.layout)
const DURATION = 480
const STEP = 16

// The way of each line: `x0`, `v0` from its place `to` at the time `at`. Kept outside React, because the tabs of the next
// page are other elements, and read from the clock, because a page rendering holds up every frame that could be measured.
interface Way { to: number; x0: number; v0: number; at: number; lines: number }
const ways = new Map<string, Way>()

// The underline of the chosen tab, rendered inside it. It sets off from where the line of the same `id` was, at its speed.
export default function SectionLine({ id }: { id: string }) {
  const ref = useRef<HTMLElement>(null)
  const reduced = useReducedMotion()

  useLayoutEffect(() => {
    const line = ref.current!
    const tabs = line.parentElement!.parentElement!
    const to = line.getBoundingClientRect().left - tabs.getBoundingClientRect().left
    const now = performance.now()
    const last = ways.get(id)
    const { x, v } = last ? springAt(last.x0, last.v0, omega, (now - last.at) / 1000) : { x: 0, v: 0 }
    const way: Way = { to, x0: last ? last.to + x - to : 0, v0: v, at: now, lines: (last?.lines ?? 0) + 1 }
    ways.set(id, way)
    const moving = !reduced && Math.abs(way.x0) + Math.abs(way.v0) / omega > 0.5 && typeof line.animate === 'function'
    if (reduced) Object.assign(way, { x0: 0, v0: 0 })
    const animation = moving ? line.animate(Array.from({ length: DURATION / STEP + 1 }, (_, index) => ({
      transform: `translateX(${Math.round(springAt(way.x0, way.v0, omega, index * STEP / 1000).x * 100) / 100}px)`,
    })), DURATION) : null
    return () => {
      animation?.cancel()
      const left = ways.get(id)
      if (!left) return
      left.lines -= 1
      // With no line in the same commit the tabs are gone, and the next ones start in place.
      queueMicrotask(() => { if (left.lines === 0 && ways.get(id) === left) ways.delete(id) })
    }
  }, [id, reduced])

  return <i ref={ref} className="section-line" />
}
