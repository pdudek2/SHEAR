import { fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TodayChoice } from '../../store/dashboardStore'
import { TODAY_MOTION } from '../../shared/motion'
import { useTodayReflow } from '../useTodayReflow'

interface Shown { key: string; center: number; cut?: boolean; opacity?: number; height?: number }
const choice = {} as TodayChoice
const moves = new Map<string, Keyframe[][]>()
const timings = new Map<string, KeyframeAnimationOptions>()
let playedMs = 0
let nowMs = 0

function List({ rows, pick, group, week }: { rows: Shown[]; pick: TodayChoice; group?: boolean; week?: number }) {
  const { planRef, captureRows } = useTodayReflow(pick, false)
  return (
    <div ref={planRef}>
      <button type="button" onClick={captureRows} />
      {group && <div className="train-fill-group" />}
      {rows.map((row) => <div key={row.key} data-today-row={row.key} data-center={row.center} data-state={row.cut ? 'cut' : undefined} style={{ opacity: row.opacity ?? 1 }}><span className="train-fill-name" data-height={row.height ?? 24} /></div>)}
      {week !== undefined && <div className="train-strip" data-center={week - 15} data-height={30} />}
    </div>
  )
}

// `before` is what stands on the screen when the time is picked, `after` the list React lays out for it.
function change(before: Shown[], after: Shown[], group = false, week: [number?, number?] = []) {
  const view = render(<List rows={before} pick={choice} group={group} week={week[0]} />)
  fireEvent.click(view.container.querySelector('button')!)
  view.rerender(<List rows={after} pick={{ ...choice }} group={group} week={week[1]} />)
}
const slide = (key: string) => (moves.get(key) ?? []).flat().map((frame) => Number(/translateY\((.+?)(?:px)?\)/.exec(String(frame.transform))![1]))
const frames = (key: string) => (moves.get(key) ?? []).flat()
const hides = (key: string) => frames(key).some((frame) => frame.opacity === 0)
const hidden = (rows: Shown[]) => rows.map((row) => row.key).filter(hides)
const startOf = (rows: Shown[], key: string) => rows.find((row) => row.key === key)!.center
  + Number(/translateY\((.+)px\)/.exec(String(frames(key).find((frame) => 'transform' in frame)?.transform))?.[1] ?? 0)

beforeEach(() => {
  moves.clear()
  timings.clear()
  playedMs = nowMs = 0
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs)
  HTMLElement.prototype.animate = vi.fn(function (this: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) {
    const key = this.dataset.todayRow ?? this.className
    moves.set(key, [...moves.get(key) ?? [], frames])
    timings.set(key, timing)
    return { cancel: vi.fn(), get currentTime() { return playedMs } } as unknown as Animation
  }) as unknown as HTMLElement['animate']
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { top: Number(this.dataset.center ?? 0), height: Number(this.dataset.height ?? 0) } as DOMRect
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
})

describe('useTodayReflow', () => {
  const full = [{ key: 'squat', center: 20 }, { key: 'hip', center: 70 }, { key: 'leg', center: 120 }]
  const first = [{ key: 'squat', center: 20 }, { key: 'hip', center: 78, cut: true }, { key: 'leg', center: 122, cut: true }]
  const passed = [{ key: 'squat', center: 20 }, { key: 'leg', center: 70 }, { key: 'hip', center: 128, cut: true }]

  it('keeps every name visible while the order stays the same, both ways', () => {
    change(full, first)
    expect(moves.has('squat')).toBe(false)
    expect(slide('hip')[0]).toBe(-8)
    expect(slide('hip').at(-1)).toBe(0)
    // Nothing has to fade first, so the rows answer at once.
    expect(timings.get('hip')!.delay).toBe(0)
    expect(hidden(full)).toEqual([])

    moves.clear()
    change(first, full)
    expect(slide('hip')[0]).toBe(8)
    expect(hidden(full)).toEqual([])
  })

  it('hides only the row that changes sides past another name', () => {
    const last = { key: 'squats', center: 170 }
    const lastCut = { key: 'squats', center: 172, cut: true }
    change([...full, last], [...passed, lastCut])
    expect(hidden([...full, last])).toEqual(['hip'])

    moves.clear()
    change([...passed, lastCut], [...full, last])
    expect(hidden([...full, last])).toEqual(['hip'])
  })

  it('starts the rows under a name that now wraps clear of its second line', () => {
    const wrapped = [{ key: 'squat', center: 20 }, { key: 'hip', center: 73, height: 51 }, { key: 'leg', center: 126 }]
    change([{ key: 'squat', center: 20 }, { key: 'hip', center: 73, cut: true }, { key: 'leg', center: 110, cut: true }], wrapped)
    expect(hidden(wrapped)).toEqual([])
    expect(startOf(wrapped, 'leg') - 12).toBeGreaterThan(startOf(wrapped, 'hip') + 25.5)
  })

  it('brings a half faded row straight back once nothing passes it', () => {
    change([full[0]!, { key: 'leg', center: 118 }, { key: 'hip', center: 74, cut: true, opacity: 0.4 }], full)
    expect(hidden(full)).toEqual([])
    expect(frames('hip')).toContainEqual({ opacity: 0.4 })
  })

  it('does not hide more names with every quick change', () => {
    // Leg Extension waits unseen where the last list put it while Hip Thrust is still on its way.
    const away = { key: 'leg', center: 66, opacity: 0 }
    change([full[0]!, away, { key: 'hip', center: 82, cut: true }], full)
    expect(hidden(full)).toEqual(['leg'])

    // Unseen and still level with the name that passes it, it does not show through that name.
    moves.clear()
    change([full[0]!, { key: 'hip', center: 82, cut: true }, { ...away, center: 90, cut: true }], full)
    expect(hidden(full)).toEqual(['leg'])
  })

  it('moves the week under the list in step with its rows, never up through them', () => {
    change(full, first, false, [167, 169.5])
    expect(slide('train-strip')[0]).toBe(-2.5)

    const short = full.map((row, index) => ({ ...row, center: 20 + index * 30, cut: index > 0 }))
    for (const week of [167, 152]) {
      moves.clear()
      change(full, short, false, [week, 120])
      expect(slide('train-strip')[0]).toBe(week - 120)
    }

    moves.clear()
    change(full, [full[0]!, full[1]!, { ...full[2]!, center: 130, height: 51 }], false, [152, 190])
    expect(190 + Number(/\((.+)px/.exec(String(frames('train-strip')[0]!.transform))![1]) - 15).toBeGreaterThan(120 + 25.5)
  })

  it('turns a row back from where it is, still moving, and waits for a fading name only from rest', () => {
    const view = render(<List rows={full} pick={choice} />)
    const go = (rows: Shown[]) => {
      moves.clear()
      fireEvent.click(view.container.querySelector('button')!)
      view.rerender(<List rows={rows} pick={{ ...choice }} />)
    }
    const at = (rows: Shown[], centers: Record<string, number>) => {
      for (const row of rows) view.container.querySelector<HTMLElement>(`[data-today-row=${row.key}]`)!.dataset.center = String(centers[row.key] ?? row.center)
    }
    go(passed)
    expect(hidden(passed)).toEqual(['hip'])
    expect(timings.get('leg')!.delay).toBe(TODAY_MOTION.shift)

    // Leg Press is halfway up when the longer time comes back.
    playedMs = nowMs = TODAY_MOTION.shift + 40
    at(passed, { leg: 95 })
    go(full)
    expect(timings.get('leg')!.delay).toBe(0)
    const [from, next] = slide('leg')
    expect(from).toBe(95 - 120)
    // It was going up, so it still goes up for a moment before it turns.
    expect(next).toBeLessThan(from!)
    expect(slide('leg').at(-1)).toBe(0)
  })

  it('leaves a list with a superset or circuit still', () => {
    change(full, first, true, [167, 169.5])
    expect(moves.size).toBe(0)
  })
})
