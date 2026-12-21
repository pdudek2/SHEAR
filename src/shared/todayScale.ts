import type { CutPick } from './sessionCut'

export const MAX_BUDGET = 240

export function todayScale(minimum: number, full: number, selected: number) {
  const values = [...new Set([minimum, ...[20, 30].filter(m => m > minimum && m < full), full])]
  if (!values.includes(selected)) {
    const shorter = values.slice(0, -1)
    if (!shorter.length || selected > full) values.push(selected)
    else {
      const closest = shorter.reduce((a, b) => Math.abs(a - selected) <= Math.abs(b - selected) ? a : b)
      values[values.indexOf(closest)] = selected
    }
  }
  return values.sort((a, b) => a - b)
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
