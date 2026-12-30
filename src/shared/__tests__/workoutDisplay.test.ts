import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backLabel, backTarget, focusExerciseIndex, followRest, formatSessionLength, lastColumnLabel, nextGroupMember, parseRestChange, reconcileRest, restAfterSet, restClock, restJustEnded, restLeftMs, restoredRest, roundRows, sessionBlocks, setPairSpokenLabel, setPairLabel, trainingSinceLabel, upNextQueue } from '../workoutDisplay'
import type { Role } from '../compression'
import { chooseRow, leaveCorrection, panelRows, resumeRows } from '../workoutSelection'

it('keeps only unfinished choices in the same session and keeps the return label in step with the pair', () => {
  const sets = [{ clientId: '1', done: true }, { clientId: '2', done: false }, { clientId: '3', done: false }]
  const pair = { sessionId: 's', exercises: ['a', 'b'].map(clientId => ({ clientId, group: 'p', sets })) }
  const firstEdit = chooseRow(null, 's', 'b', '1', true)
  expect(panelRows(pair, 1, firstEdit).back).toEqual({ exerciseIndex: 0, setIndex: 1 })
  expect(resumeRows(pair, leaveCorrection(firstEdit)).index).toBe(0)
  const open = chooseRow(null, 's', 'a', '3', false)
  const edit = chooseRow(open, 's', 'b', '1', true)
  expect(resumeRows(pair, edit)).toEqual({ index: 0, sets: [2, 1] })
  expect(panelRows(pair, 1, edit)).toEqual({ currentSetIndex: 0, back: { exerciseIndex: 0, setIndex: 2 } })
  expect(panelRows(pair, 1, leaveCorrection(edit)).currentSetIndex).toBe(1)
  expect(panelRows(pair, 0, leaveCorrection(edit)).currentSetIndex).toBe(2)
  expect(panelRows({ ...pair, sessionId: 'next' }, 0, edit).currentSetIndex).toBe(1)
  const shortened = { ...pair, exercises: [{ clientId: 'a', sets: sets.slice(0, 2) }] }
  expect(panelRows(shortened, 0, open).currentSetIndex).toBe(1)
  const closed = { ...pair, exercises: [{ clientId: 'a', sets: sets.map(set => ({ ...set, done: true })) }] }
  expect(panelRows(closed, 0, open)).toEqual({ currentSetIndex: -1, back: null })
  const pickedB = chooseRow(open, 's', 'b', '3', false)
  const correctedA = chooseRow(pickedB, 's', 'a', '1', true)
  expect(panelRows(pair, 0, correctedA).back).toEqual({ exerciseIndex: 1, setIndex: 2 })
  expect(resumeRows(pair, leaveCorrection(correctedA))).toEqual({ index: 1, sets: [2, 2] })
})

it('dates training from the first workout when imported history is older than the account', () => {
  const account = new Date(2026, 3, 9).getTime()
  expect(trainingSinceLabel(account, new Date(2025, 10, 4).getTime())).toBe('Training since November 2025')
  expect(trainingSinceLabel(account, new Date(2026, 4, 1).getTime())).toBe('Training since April 2026')
  expect(trainingSinceLabel(account, null)).toBe('Training since April 2026')
})

const exercise = (done: number, total: number, group?: string) => ({ ...(group ? { group } : {}), sets: Array.from({ length: total }, (_, index) => ({ done: index < done })) })
// Walks a session set by set from focus to focus.
function walk(exercises: ReturnType<typeof exercise>[]): number[] {
  const order: number[] = []
  for (let guard = 0; guard < 50 && exercises.some((entry) => entry.sets.some((set) => !set.done)); guard++) {
    const index = focusExerciseIndex(exercises)
    order.push(index)
    exercises[index]!.sets.find((set) => !set.done)!.done = true
  }
  return order
}

it('shows a running workout in minutes, then hours and minutes', () => {
  const start = 1_000_000
  const at = (minutes: number, seconds = 0) => formatSessionLength(start, start + minutes * 60_000 + seconds * 1000)
  expect(at(0, 40)).toBe('0m')
  expect(at(10, 12)).toBe('10m')
  expect(at(59, 59)).toBe('59m')
  expect(at(60)).toBe('1h')
  expect(at(65)).toBe('1h 5m')
  expect(formatSessionLength(start, start - 5_000)).toBe('0m')
})

it('names the Last column by the day of the session it shows', () => {
  const nov23 = new Date(2026, 10, 23, 18).getTime()
  expect(lastColumnLabel([nov23])).toBe('Nov 23')
  expect(lastColumnLabel([nov23, new Date(2026, 10, 23, 9).getTime()])).toBe('Nov 23')
  expect(lastColumnLabel([nov23, new Date(2026, 10, 20).getTime()])).toBe('Last')
  expect(lastColumnLabel([null])).toBe('Last')
  expect(lastColumnLabel([nov23, undefined])).toBe('Last')
})

describe('session flow', () => {
  it('runs a session without groups exercise by exercise, as before', () => {
    expect(walk([exercise(0, 2), exercise(0, 1)])).toEqual([0, 0, 1])
    expect(upNextQueue([exercise(0, 2), exercise(0, 1), exercise(0, 1), exercise(0, 1)], 2)).toEqual([3, 0, 1])
  })

  it('runs a pair and a 3/3/2 circuit in rounds and skips a member without a set', () => {
    expect(walk([exercise(0, 2), exercise(0, 2, 'g1'), exercise(0, 2, 'g1')])).toEqual([0, 0, 1, 2, 1, 2])
    expect(walk([exercise(0, 3, 'g1'), exercise(0, 3, 'g1'), exercise(0, 2, 'g1')])).toEqual([0, 1, 2, 0, 1, 2, 0, 1])
    expect(upNextQueue([exercise(1, 3, 'g1'), exercise(0, 3, 'g1'), exercise(0, 2, 'g1')], 1)).toEqual([2, 0])
  })

  it('keeps a pair together when an earlier exercise still has open sets', () => {
    // After a cut the pair was reached out of order: Squat still has two open sets.
    const afterA1 = [exercise(2, 4), exercise(1, 2, 'g1'), exercise(0, 2, 'g1')]
    // Train and a reopened session point where the session went: B, then the pair's next round, then back to Squat.
    expect(focusExerciseIndex(afterA1)).toBe(2)
    expect(focusExerciseIndex([exercise(2, 4), exercise(1, 2, 'g1'), exercise(1, 2, 'g1')])).toBe(1)
    expect(focusExerciseIndex([exercise(2, 4), exercise(2, 2, 'g1'), exercise(2, 2, 'g1')])).toBe(0)
    // Two pairs started: the one logged last keeps the turn.
    const logged = (at: number[], total: number, group: string) => ({ group, sets: Array.from({ length: total }, (_, index) => ({ done: index < at.length, completedAt: at[index] })) })
    expect(focusExerciseIndex([logged([1], 2, 'g1'), logged([], 2, 'g1'), logged([2], 2, 'g2'), logged([], 2, 'g2')])).toBe(3)
    expect(focusExerciseIndex([logged([3], 2, 'g1'), logged([], 2, 'g1'), logged([2], 2, 'g2'), logged([], 2, 'g2')])).toBe(1)
    expect(nextGroupMember(afterA1, 1)).toBe(2)
    expect(nextGroupMember([exercise(2, 4), exercise(1, 2, 'g1'), exercise(1, 2, 'g1')], 2)).toBe(1)
    expect(nextGroupMember([exercise(0, 1), exercise(2, 2, 'g1'), exercise(2, 2, 'g1')], 1)).toBeNull()
    expect(nextGroupMember([exercise(0, 2), exercise(0, 2)], 0)).toBeNull()
  })

  it('goes back from an edited logged set to the set whose turn it is', () => {
    // 1A logged and opened again: 1B is still open, so Back goes there, not to 2A.
    expect(backTarget([exercise(1, 3, 'g1'), exercise(0, 3, 'g1')], 0)).toEqual({ exerciseIndex: 1, setIndex: 0 })
    expect(backTarget([exercise(1, 3, 'g1'), exercise(1, 3, 'g1')], 1)).toEqual({ exerciseIndex: 0, setIndex: 1 })
    expect(backTarget([exercise(1, 3), exercise(0, 3)], 0)).toEqual({ exerciseIndex: 0, setIndex: 1 })
    expect(backTarget([exercise(3, 3, 'g1'), exercise(3, 3, 'g1')], 0)).toBeNull()
    expect(backLabel(0, 'B')).toBe('Back to 1B')
    expect(backLabel(1, null)).toBe('Back to set 2')
  })

  it('never shows extra time when logging again before the next timer tick', () => {
    const rest = { startedAt: 1_000, totalSec: 180 }
    expect(restLeftMs(rest, 950)).toBe(180_000)
    expect(restLeftMs(rest, 2_000)).toBe(179_000)
    expect(restLeftMs(rest, 181_001)).toBe(0)
  })

  it('changes the countdown once a second, on the second, up to the moment the rest ends', () => {
    const rest = { startedAt: 1_000, totalSec: 90 }
    const shown: string[] = []
    let now = 1_340
    for (;;) {
      const { finished, text, nextMs } = restClock(rest, now)
      shown.push(text)
      if (finished) break
      now += nextMs
    }
    expect(now).toBe(91_000)
    expect(shown).toHaveLength(91)
    expect(shown.slice(0, 2)).toEqual(['1:30', '1:29'])
    expect(shown.slice(-3)).toEqual(['0:02', '0:01', '0:00'])
    expect(restClock({ ...rest, totalSec: 120 }, 61_000).text).toBe('1:00')
  })

  describe('following the clock', () => {
    const rest = { startedAt: 1_000, totalSec: 90 }
    const END = 91_000
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })
    const follow = (at: number, shownAt = at, otherwiseMs: number | null = null) => {
      vi.setSystemTime(at)
      const reads: number[] = []
      return { reads, ...followRest(rest, shownAt, (now) => reads.push(now), otherwiseMs) }
    }

    it('reads on the second and stops at the end', () => {
      const { reads } = follow(END - 2_400)
      vi.advanceTimersByTime(10_000)
      expect(reads).toEqual([END - 2_000, END - 1_000, END])
      expect(vi.getTimerCount()).toBe(0)
    })

    it('ends when the rest runs out between the screen and the first look at the clock', () => {
      const { reads } = follow(END, END - 1)
      vi.advanceTimersByTime(0)
      expect(reads).toEqual([END])
      expect(vi.getTimerCount()).toBe(0)
    })

    it.each(['a timer that fires early', 'a return to the app'])('ends after %s just before the end', (how) => {
      const { reads, readNow } = follow(END - 500)
      vi.spyOn(Date, 'now').mockReturnValue(END).mockReturnValueOnce(END - 1)
      if (how === 'a return to the app') readNow()
      vi.advanceTimersByTime(1_000)
      expect(reads).toEqual([END - 1, END])
    })

    it('reads nothing once the screen shows the end, or it is stopped', () => {
      follow(END + 5_000)
      expect(vi.getTimerCount()).toBe(0)
      const { stop } = follow(END - 500)
      stop()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('goes on every second after the end for a clock that shows more than the rest', () => {
      const { reads, stop } = follow(END - 300, END - 300, 1_000)
      vi.advanceTimersByTime(2_300)
      expect(reads).toEqual([END, END + 1_000, END + 2_000])
      stop()
    })
  })

  it('buzzes for a rest that ends now, not for one that ended while the app was away', () => {
    const rest = { startedAt: 1_000, totalSec: 90 }
    expect(restJustEnded(rest, 90_999)).toBe(false)
    expect(restJustEnded(rest, 91_004)).toBe(true)
    expect(restJustEnded(rest, 95_000)).toBe(false)
  })

  it('brings back the rest after the latest logged set when the app was killed', () => {
    const roles: Role[] = ['main', 'isolation']
    const at = 1_000_000
    const logged = [{ sets: [{ done: true, completedAt: at - 60_000 }, { done: true, completedAt: at }, { done: false }] }, { sets: [{ done: false }] }]
    expect(restoredRest(logged, roles, false, at + 30_000)).toEqual({ startedAt: at, totalSec: 180 })
    expect(restoredRest(logged, roles, false, at + 181_000)).toBeNull()
    expect(restoredRest([{ sets: [{ done: true }] }], roles, false, at)).toBeNull()
    // Inside an open round there is no rest to bring back.
    expect(restoredRest([{ group: 'g1', sets: [{ done: true, completedAt: at }, { done: false }] }, { group: 'g1', sets: [{ done: false }, { done: false }] }], ['isolation', 'isolation'], false, at + 1000)).toBeNull()
  })

  it('recovers Skip from a previous web version and ignores an incomplete local duration', () => {
    expect(parseRestChange('{"sessionId":"a","at":1200}')).toEqual({ sessionId: 'a', startedAt: 1200, totalSec: 0 })
    expect(parseRestChange('{"sessionId":"a","startedAt":1200,"totalSec":0}')).toEqual({ sessionId: 'a', startedAt: 1200, totalSec: 0 })
    expect(parseRestChange('{"sessionId":"a","startedAt":1200,"totalSec":-1}')).toBeNull()
    expect(parseRestChange('{"sessionId":"a","startedAt":1200}')).toBeNull()
    expect(parseRestChange('{"sessionId":')).toBeNull()
  })

  it('brings back a rest from a newer snapshot after a cached one, but keeps a rest this device started', () => {
    const roles: Role[] = ['main', 'isolation']
    const at = 1_000_000
    const snapshot = (...times: number[]) => ({ sessionId: 's1', exercises: [{ sets: times.map((completedAt) => ({ done: true, completedAt })).concat({ done: false } as never) }, { sets: [{ done: false }] }] })
    // The cache still has the set logged five minutes ago; the server copy has one logged ten seconds ago.
    const cached = reconcileRest(null, null, snapshot(at - 300_000), roles, false, at)
    expect(cached.rest).toBeNull()
    const fresh = reconcileRest(cached.rest, cached.checked, snapshot(at - 300_000, at - 10_000), roles, false, at)
    expect(fresh.rest).toEqual({ sessionId: 's1', startedAt: at - 10_000, totalSec: 180 })
    // The added minute still runs after the original 180 s. A new log or a different session ignores it.
    const extra = { sessionId: 's1', startedAt: at - 190_000, totalSec: 240 }
    const before = snapshot(extra.startedAt)
    expect(reconcileRest(null, null, before, roles, false, at, extra).rest).toEqual(extra)
    expect(reconcileRest(null, null, before, roles, false, at + 50_000, extra).rest).toBeNull()
    expect(reconcileRest(null, cached.checked, snapshot(extra.startedAt, at), roles, false, at, extra).rest?.totalSec).toBe(180)
    expect(reconcileRest(null, null, { ...before, sessionId: 's2' }, roles, false, at, extra).rest).toBeNull()
    const skipped = { ...extra, startedAt: at, totalSec: 0 }
    expect(reconcileRest(null, cached.checked, snapshot(at), roles, false, at, skipped).rest).toBeNull()
    expect(reconcileRest(null, null, { sessionId: 's1', exercises: [{ sets: [{ done: true, completedAt: at }] }] }, roles, false, at, { ...extra, startedAt: at }).rest).toBeNull()
    // Logged here with +30 s: the same snapshot again changes nothing, and a later Skip is not undone.
    const added = { sessionId: 's1', startedAt: at - 10_000, totalSec: 210 }
    expect(reconcileRest(added, fresh.checked, snapshot(at - 300_000, at - 10_000), roles, false, at).rest).toBe(added)
    expect(reconcileRest(null, fresh.checked, snapshot(at - 300_000, at - 10_000), roles, false, at).rest).toBeNull()
    const local = { sessionId: 's1', startedAt: at + 5_000, totalSec: 180 }
    const logged = reconcileRest(local, fresh.checked, snapshot(at - 300_000, at - 10_000, at + 5_003), roles, false, at + 6_000)
    expect(logged.rest).toBe(local)
    // Undo of that set after a Skip: the earlier set's rest stays skipped.
    expect(reconcileRest(null, logged.checked, snapshot(at - 300_000, at - 10_000), roles, false, at + 7_000).rest).toBeNull()
  })

  it('lists the session in plan order with each pair as one block, its sets in rounds', () => {
    const list = [exercise(0, 4), exercise(0, 3), exercise(0, 2, 'g1'), exercise(0, 3, 'g1'), exercise(0, 1, 'g2')]
    expect(sessionBlocks(list)).toEqual([{ kind: 'single', index: 0 }, { kind: 'single', index: 1 }, { kind: 'group', group: 'g1', indices: [2, 3] }, { kind: 'single', index: 4 }])
    expect(roundRows(list, [2, 3]).map(({ member, setIndex }) => `${member}:${setIndex}`)).toEqual(['2:0', '3:0', '2:1', '3:1', '3:2'])
    // A cut can leave another exercise between the members; the block keeps the pair together.
    expect(sessionBlocks([exercise(0, 2), exercise(0, 2, 'g1'), exercise(0, 2), exercise(0, 2, 'g1')])).toEqual([{ kind: 'single', index: 0 }, { kind: 'group', group: 'g1', indices: [1, 3] }, { kind: 'single', index: 2 }])
  })

  it('shows a set with nothing entered as a dash, and any entered value as weight × reps', () => {
    expect(setPairLabel({ weight: '', reps: '' }, 'kg')).toBe('—')
    expect(setPairLabel({ weight: '', reps: '8' }, 'kg')).toBe('— × 8')
    expect(setPairLabel({ weight: '0', reps: '8' }, 'kg')).toBe('0 × 8')
    expect(setPairSpokenLabel({ weight: '', reps: '8' }, 'kg')).toBe('no weight × 8')
    expect(setPairSpokenLabel({ weight: '100', reps: '5' }, 'kg')).toBe('100 × 5')
    expect(setPairLabel({ weight: '100', reps: '5' }, 'kg')).toBe('100 × 5')
  })

  it('rests by role, not after a set that leaves its round open, and by the group after a round', () => {
    const roles: Role[] = ['main', 'compound', 'isolation', 'isolation']
    const straight = [exercise(1, 4), exercise(1, 3), exercise(1, 3), exercise(0, 3)]
    expect([0, 1, 2].map((index) => restAfterSet(straight, index, roles, false))).toEqual([180, 120, 90])
    expect(restAfterSet(straight, 2, roles, true)).toBe(60)
    const pair = [exercise(0, 4), exercise(0, 3), exercise(1, 3, 'g1'), exercise(0, 3, 'g1')]
    expect(restAfterSet(pair, 2, roles, false)).toBe(0)
    pair[3] = exercise(1, 3, 'g1')
    expect([restAfterSet(pair, 3, roles, false), restAfterSet(pair, 3, roles, true)]).toEqual([90, 60])
    const withMain = [exercise(1, 2, 'g1'), exercise(1, 2, 'g1')]
    expect(restAfterSet(withMain, 1, ['main', 'compound'], true)).toBe(120)
    // The partner has no third set, so the third set rests like a straight set.
    expect(restAfterSet([exercise(3, 3, 'g1'), exercise(2, 2, 'g1'), exercise(0, 1)], 0, ['isolation', 'isolation', 'isolation'], false)).toBe(90)
    expect(restAfterSet([exercise(3, 3, 'g1'), exercise(2, 2, 'g1')], 0, ['isolation', 'isolation'], false)).toBe(0)
    expect(restAfterSet([exercise(4, 4)], 0, ['main'], false)).toBe(0)
  })
})
