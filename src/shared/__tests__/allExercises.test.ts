import { counted, muscleReport } from '../muscles'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatAverageBasis, formatBestSet, formatCountChange, formatPercentChange, formatSetChange, progressExtras, summarizeAllExercises, workoutVolume, type ProgressSessionLite } from '../progress'
import { catalogueHistory, catalogueLift, chartPoints, changeCounts, classify, initialView, liftChart, liftDetail, visibleLifts } from '../results'
import { getWeekDates } from '../week'

const report = (summary: ReturnType<typeof summarizeAllExercises>) => muscleReport(summary, null, null)
const at = (date: string) => new Date(`${date}T18:00:00`).getTime()
// Wednesday; with 30 days the full weeks are those starting Oct 26, Nov 2 and Nov 9.
const anchor = new Date('2026-11-18T12:00:00').getTime()
const established = at('2026-01-01')

function session(fields: Partial<ProgressSessionLite> & Pick<ProgressSessionLite, 'workoutId' | 'exerciseId' | 'finishedAt'>): ProgressSessionLite {
  return {
    id: `${fields.workoutId}-${fields.exerciseId}`, exerciseSource: 'global', totalVolume: 0, totalSets: 3, bestSetWeight: 0,
    bestSetReps: 0, exerciseName: fields.exerciseId, muscleGroups: [], category: null, ...fields,
  }
}

const sessions = [
  session({ workoutId: 'w0a', exerciseId: 'assisted-pull-up', finishedAt: at('2026-10-05'), bestSetWeight: 40, bestSetReps: 8, leastAssisted: { weight: 30, reps: 8 }, totalVolume: 900 }),
  session({ workoutId: 'w0b', exerciseId: 'squat', finishedAt: at('2026-10-12'), bestSetWeight: 100, bestSetReps: 5, totalVolume: 2000, totalSets: 4 }),
  session({ workoutId: 'w1', exerciseId: 'assisted-pull-up', finishedAt: at('2026-10-27'), bestSetWeight: 40, bestSetReps: 8, leastAssisted: { weight: 25, reps: 8 }, totalVolume: 1000 }),
  session({ workoutId: 'w1', exerciseId: 'my-thrust', exerciseSource: 'user', finishedAt: at('2026-10-27'), bestSetWeight: 50, bestSetReps: 4, totalVolume: 600, muscleGroups: ['glutes', 'hamstrings'], category: 'legs' }),
  session({ workoutId: 'w1', exerciseId: 'my-bike', exerciseSource: 'user', finishedAt: at('2026-10-27'), totalSets: 1, muscleGroups: ['quads'], category: 'cardio' }),
  // The stored muscles are stale; the catalogue says quads, then glutes.
  session({ workoutId: 'w2', exerciseId: 'squat', finishedAt: at('2026-11-03'), bestSetWeight: 100, bestSetReps: 5, totalVolume: 2000, totalSets: 4, muscleGroups: ['legs'] }),
  session({ workoutId: 'w3', exerciseId: 'squat', finishedAt: at('2026-11-10'), bestSetWeight: 100, bestSetReps: 6, totalVolume: 2400, totalSets: 4, muscleGroups: ['legs'] }),
  session({ workoutId: 'w3', exerciseId: 'pull-up', finishedAt: at('2026-11-10'), bestSetReps: 10 }),
  session({ workoutId: 'w4', exerciseId: 'squat', finishedAt: at('2026-11-17'), bestSetWeight: 105, bestSetReps: 3, totalVolume: 1500, totalSets: 4 }),
]

describe('summarizeAllExercises', () => {
  const summary = summarizeAllExercises(sessions, 30, anchor, established)

  it('averages full weeks without assisted volume and draws the current week apart', () => {
    expect(summary.weeks.map(({ volume, current }) => [volume, current])).toEqual([[600, false], [2000, false], [2400, false], [1500, true]])
    expect(summary.trainingWeeks).toBe(3)
    expect(summary.averageVolume).toBeCloseTo(5000 / 3)
    // The full weeks before the range since the first workout: Oct 5 (assisted only, 0) and Oct 12 (2000).
    // Oct 19 straddles the range start, so it belongs to neither period.
    expect(summary.averageDelta).toBeCloseTo(200 / 3)
    expect([summary.comparable, summary.workouts, summary.previousWorkouts]).toEqual([true, 4, 2])
  })

  it('compares the same steady weeks as no change, whatever happens in the week across the range start', () => {
    const steady = ['2026-09-22', '2026-09-29', '2026-10-06', '2026-10-13', '2026-10-27', '2026-11-03', '2026-11-10']
      .map((date, index) => session({ workoutId: `s${index}`, exerciseId: 'squat', finishedAt: at(date), totalVolume: 1000 }))
    expect(summarizeAllExercises(steady, 30, anchor).averageDelta).toBe(0)
    const spike = session({ workoutId: 'spike', exerciseId: 'squat', finishedAt: at('2026-10-20'), totalVolume: 10_000 })
    expect(summarizeAllExercises([...steady, spike], 30, anchor).averageDelta).toBe(0)
  })

  it('still compares workouts when there is no volume to compare', () => {
    const bodyweight = ['2026-09-22', '2026-09-29', '2026-10-06', '2026-10-13', '2026-10-27', '2026-11-03']
      .map((date, index) => session({ workoutId: `b${index}`, exerciseId: 'pull-up', finishedAt: at(date), bestSetReps: 8 }))
    const summary = summarizeAllExercises(bodyweight, 30, anchor, established)
    expect([summary.comparable, summary.averageDelta, summary.workouts, summary.previousWorkouts]).toEqual([true, null, 2, 4])
  })

  it('counts sets per muscle per training week, the first muscle whole and the others half, without cardio', () => {
    expect(report(summary).average).toBe(true)
    expect(Object.fromEntries(report(summary).rows.map(({ muscle, sets }) => [muscle, Math.round(sets * 1000) / 1000]))).toEqual({
      quads: 2.667, glutes: 2.333, back: 2, biceps: 1, hamstrings: 0.5,
    })
    // Round once, after dividing by every full training week.
    const calves = session({ workoutId: 'w3', exerciseId: 'my-calf', exerciseSource: 'user', finishedAt: at('2026-11-10'), totalSets: 1, muscleGroups: ['calves'], category: 'legs' })
    expect(counted(report(summarizeAllExercises([...sessions, calves], 30, anchor)).rows.find(row => row.muscle === 'calves')!.sets)).toBe('0.3')
  })

  it('selects local Monday, preserves half sets and keeps zero weeks selectable', () => {
    const monday = new Date(2026, 10, 16).getTime()
    const rows = [
      session({ workoutId: 'old', exerciseId: 'squat', finishedAt: monday - 1 }),
      session({ workoutId: 'a', exerciseId: 'bench-press', finishedAt: monday, totalSets: 4 }),
      session({ workoutId: 'b', exerciseId: 'bench-press', exerciseSource: 'user', muscleGroups: [], finishedAt: monday }),
    ]
    const data = summarizeAllExercises(rows, 30, anchor)
    const shoulder = muscleReport(data, 'shoulders', monday)
    expect(shoulder.count).toEqual({ primary: 0, assisting: 2, sets: 2 })
    expect(shoulder.lifts.map(l => [l.row.key, l.ids])).toEqual([['global:bench-press', ['a']]])
    expect(shoulder.rows.map(row => [row.label, row.sets])).toEqual([['Chest', 4], ['Shoulders', 2], ['Triceps', 2]])
    expect(muscleReport(data, 'shoulders', data.weeks[0]!.weekStart)).toMatchObject({ count: { sets: 0 }, lifts: [] })
    expect(muscleReport(data, 'shoulders', null).bars.map(b => b.sets)).toEqual([0, 2])
  })

  it('shows each exercise best set and its change in kg, or in reps when the weight held', () => {
    expect(summary.exercisesCompared).toBe(true)
    const rows = Object.fromEntries(summary.exercises.map((row) => [row.key, [row.sessions, row.best, row.change]]))
    expect(summary.exercises[0]!.key).toBe('global:squat')
    expect(rows['global:squat']).toEqual([3, { weight: 105, reps: 3 }, { unit: 'kg', value: 5, reps: -2 }])
    expect(rows['global:pull-up']).toEqual([1, { weight: 0, reps: 10 }, null])
    // Less assistance is the better set.
    expect(rows['global:assisted-pull-up']).toEqual([1, { weight: 25, reps: 8 }, null])
    expect(rows['user:my-thrust']).toEqual([1, { weight: 50, reps: 4 }, null])

    const reps = summarizeAllExercises([...sessions, session({ workoutId: 'w5', exerciseId: 'squat', finishedAt: at('2026-10-23'), bestSetWeight: 105, bestSetReps: 1 })], 30, anchor)
    expect(reps.exercises.find(({ key }) => key === 'global:squat')!.change).toEqual({ unit: 'reps', value: 2 })

    const assisted = summarizeAllExercises(sessions, 90, anchor).exercises.find(row => row.assisted)!
    expect(classify(assisted)).toBe('Improved')
    const mixed = [
      { ...assisted, key: 'reps', assisted: false, change: { unit: 'reps' as const, value: 3 } },
      { ...assisted, key: 'load', assisted: false, change: { unit: 'kg' as const, value: 2.5 } },
      assisted,
      summary.exercises.find(row => row.sessions === 1)!,
    ]
    expect(visibleLifts(mixed, { ...initialView, sort: 'Biggest gain' }).map(row => row.key))
      .toEqual([assisted.key, 'load', 'reps', mixed[3]!.key])
    expect(liftDetail(assisted, 'load', 'lbs').value).toBe('55.1 lbs assist × 8')
    expect(liftChart(assisted, 'volume', 'lbs').trend).toEqual([66.1, 55.1])
    const squat = summary.exercises.find(row => row.exerciseId === 'squat')!
    expect(liftChart(squat, 'load', 'lbs').trend).toEqual([220.5, 220.5, 231.5])
    const volume = liftDetail(squat, 'volume', 'lbs')
    expect(volume.trend).toEqual([4409.2, 5291.1, 3306.9])
    expect(volume.sessions.map(s => [s.date, s.value])).toEqual([
      ['Nov 17', '3,306.9 lbs'], ['Nov 10', '5,291.1 lbs'], ['Nov 3', '4,409.2 lbs'],
    ])
    for (const { label, count } of changeCounts(summary.exercises)) {
      expect(visibleLifts(summary.exercises, { ...initialView, filter: label })).toHaveLength(count)
    }
    expect(assisted.change).toEqual({ unit: 'kg', value: -5 })
    expect(assisted.history.every(point => point.totalVolume === 0)).toBe(true)
    const shown = (key: string, units: 'kg' | 'lbs') => {
      const row = summary.exercises.find((entry) => entry.key === key)!
      return [formatBestSet(row.best, units), formatSetChange(row.change, units)]
    }
    expect(shown('global:squat', 'kg')).toEqual(['105 × 3', '+5 kg · −2 reps'])
    expect(shown('global:squat', 'lbs')).toEqual(['231.5 × 3', '+11 lbs · −2 reps'])
    expect(shown('global:pull-up', 'kg')).toEqual(['10 reps', ''])
    expect(shown('global:assisted-pull-up', 'kg')).toEqual(['25 × 8', ''])
    expect([formatSetChange({ unit: 'reps', value: 2 }, 'kg'), formatSetChange({ unit: 'reps', value: -1 }, 'kg'), formatSetChange({ unit: 'kg', value: 0 }, 'kg')]).toEqual(['+2 reps', '−1 rep', 'same'])
    expect([formatCountChange(2), formatCountChange(-3), formatCountChange(0)]).toEqual(['+2', '−3', 'same'])
    expect([formatPercentChange(6.4), formatPercentChange(-12.6), formatPercentChange(-0.3)]).toEqual(['+6%', '−13%', '0%'])
  })

  it('compares the endpoints within the range and merges repeated lifts only within their workout', () => {
    const lift = (id: string, day: number, weight: number, reps: number) => session({
      workoutId: id, exerciseId: 'bench-press', finishedAt: anchor - day * 86400000, bestSetWeight: weight, bestSetReps: reps,
    })
    const log = [lift('last', 0, 85, 6), lift('old', 38, 40, 4), lift('middle', 4, 90, 8), lift('first', 10, 70, 10), lift('first', 10, 80, 8)]
    const row = summarizeAllExercises(log, 30, anchor).exercises[0]!
    expect(classify(row)).toBe('Improved')
    const detail = liftDetail(row, 'load', 'kg')
    expect(detail.sessions[0]?.difference).toBe('−5 kg · −2 reps')
    expect(detail.sessions[2]?.totalSets).toBe(6)
    expect(row.sessions).toBe(3)
    expect(row.best).toEqual({ weight: 85, reps: 6 })
    expect(formatSetChange(row.change, 'kg')).toBe('+5 kg · −2 reps')
    expect(summarizeAllExercises(log, 3, anchor).exercises[0]?.change).toBeNull()

    const renamed = summarizeAllExercises([
      { ...lift('last', 0, 85, 6), exerciseSource: 'user', exerciseName: '  ' },
      { ...lift('middle', 4, 90, 8), exerciseSource: 'user', exerciseName: '' },
      { ...lift('middle', 4, 80, 8), exerciseSource: 'user', exerciseName: ' My press ' },
      { ...lift('first', 10, 70, 10), exerciseSource: 'user', exerciseName: 'Original press' },
      { ...lift('last', 0, 40, 4), exerciseName: '' },
    ], 30, anchor)
    expect(renamed.exercises.find(item => item.exerciseSource === 'user')).toMatchObject({
      exerciseName: 'My press', sessions: 3, best: { weight: 85, reps: 6 },
    })
    expect(renamed.exercises.find(item => item.exerciseSource === 'global')?.exerciseName).toBe('Bench Press')
    const blank = { ...lift('last', 0, 85, 6), exerciseSource: 'user' as const, exerciseName: '' }
    const earlier = summarizeAllExercises([
      blank,
      { ...lift('old', 39, 125, 10), exerciseSource: 'user', exerciseName: 'Archive press' },
      { ...lift('first', 48, 80, 8), exerciseSource: 'user', exerciseName: 'Early name' },
      { ...lift('other', 32, 90, 8), exerciseName: 'Bench Press' },
    ], 30, anchor)
    expect(earlier.exercises).toMatchObject([{
      exerciseName: 'Archive press', sessions: 1, best: { weight: 85, reps: 6 }, change: null,
    }])
    const unknown = summarizeAllExercises([blank], 30, anchor)
    expect(unknown.exercises[0]?.exerciseName).toBeTruthy()
    expect(unknown.exercises[0]?.exerciseName).not.toBe('Bench Press')

    const anniversary = summarizeAllExercises([
      { ...lift('earlier', 365, 65, 6), finishedAt: at('2025-11-18') },
      lift('latest', 0, 85, 6),
    ], 365, anchor).exercises[0]!
    const year = liftDetail(anniversary, 'load', 'kg')
    expect(year.start).toContain('2025')
    expect(year.end).toContain('2026')
    expect(year.difference).toContain(year.start)
    expect(year.sessions.map(item => item.date)).toEqual([year.end, year.start])
  })

  it('picks the nearest session inside a scaled chart, even when adjacent points share a touch target', () => {
    const flat = chartPoints(Array(300).fill(100), true)
    for (const [width, height] of [[360, 136], [280, 136], [768, 210]] as const) {
      const scale = Math.min(width / 360, height / 136)
      for (const index of [0, 1, 150, 298, 299]) {
        const x = width / 2 + (280 * index / 299 - 120) * scale
        expect(flat.select(x, height / 2, width, height)).toBe(index)
      }
      expect(flat.select(width / 2, 0, width, height)).toBeNull()
    }
    const alternating = chartPoints(Array.from({ length: 60 }, (_, i) => i % 2 ? 110 : 90), true)
    expect(alternating.select(64, 121, 360, 136)).toBe(0)
    expect(alternating.select(64, 15, 360, 136)).toBe(1)
    expect(alternating.select(0, 0, 0, 0)).toBeNull()
  })

  it('distinguishes a capped catalogue result from a complete workout history', () => {
    const rows = Array.from({ length: 300 }, (_, index) => {
      const weight = index < 299 ? 100 : 75
      const id = String(index)
      return {
        id, workoutId: id, startedAt: anchor - (index + 0.5) * 86_400_000, label: null,
        bestSetWeight: weight, bestSetReps: 5, totalSets: 1, totalVolume: weight * 5, sets: [{ weight, reps: 5 }],
      }
    })
    const lifetime = (totalSessions?: number) => catalogueHistory('bench-press', 'global', rows,
      totalSessions === undefined ? null : { totalSessions, maxWeight: 100, maxReps: 5 }, 'kg')
    const range = (days: number, totalSessions?: number) =>
      catalogueLift('bench-press', 'global', 'Bench Press', null, rows, days, totalSessions === undefined ? null : { totalSessions }, anchor)!

    expect(lifetime()).toContain('300+')
    expect(lifetime(299)).toContain('300+')
    expect(lifetime(305)).toMatch(/^305 sessions total/)
    for (const count of [undefined, 299, 305]) {
      const year = range(365, count)
      expect(year.change).toBeNull()
      for (const metric of ['load', 'volume'] as const) {
        const detail = liftDetail(year, metric, 'kg')
        expect(detail.difference).toMatch(/latest 300 sessions/i)
        expect(detail.trend).toHaveLength(300)
        expect(detail.sessions[298]?.difference).toContain('+')
      }
      expect(range(90, count).change).toEqual({ unit: 'reps', value: 0 })
    }
    expect(range(365, 300).change).toEqual({ unit: 'kg', value: 25 })
  })

  it('does not invent reps for old documents without them', () => {
    const old = session({ workoutId: 'old', exerciseId: 'squat', finishedAt: at('2026-10-23'), bestSetWeight: 105, bestSetReps: undefined })
    const withOld = summarizeAllExercises([...sessions, old], 30, anchor)
    expect(withOld.exercises.find(({ key }) => key === 'global:squat')!.change).toBeNull()
    expect(formatBestSet({ weight: 100, reps: null }, 'kg')).toBe('100 kg')
  })

  it('has no average or change in the first week and counts this week instead', () => {
    const first = summarizeAllExercises([session({ workoutId: 'n1', exerciseId: 'squat', finishedAt: at('2026-11-17'), bestSetWeight: 60, bestSetReps: 5, totalVolume: 900, totalSets: 2 })], 90, anchor)
    expect(first.weeks).toEqual([expect.objectContaining({ volume: 900, current: true })])
    expect([first.averageVolume, first.averageDelta, report(first).average, first.exercisesCompared]).toEqual([null, null, false, false])
    expect(report(first).rows).toMatchObject([{ muscle: 'quads', sets: 2 }, { muscle: 'glutes', sets: 1 }])
  })

  it('gives no change with fewer than two full weeks before the range', () => {
    const late = sessions.filter(({ finishedAt }) => finishedAt >= at('2026-10-20'))
    expect(summarizeAllExercises(late, 30, anchor).averageDelta).toBeNull()
  })
})

describe('averages over the weeks with training', () => {
  const squat = (date: string, totalVolume = 9000) => session({ workoutId: date, exerciseId: 'squat', finishedAt: at(date), totalVolume, totalSets: 12, category: 'legs' })
  const run = (date: string) => session({ workoutId: date, exerciseId: 'treadmill', finishedAt: at(date), totalSets: 1, category: 'cardio' })
  const before = ['05-26', '06-02', '06-09', '06-16', '06-23', '06-30', '07-07', '07-14', '07-21', '07-28', '08-04', '08-11'].map((date) => squat(`2026-${date}`))

  it('does not spread the return from a break over the weeks away', () => {
    const back = summarizeAllExercises([...before, squat('2026-11-10')], 90, anchor, established)
    expect([back.averageVolume, back.headlineVolume, back.trainingWeeks, back.averageDelta]).toEqual([9000, 9000, 1, null])
    expect(back.weeks).toHaveLength(13)
    expect(report(back).rows[0]).toMatchObject({ muscle: 'quads', sets: 12 })
    expect(formatAverageBasis(back)).toBe('avg of 1 training\u00a0week')
    // The workout count still compares calendar periods.
    expect([back.comparable, back.workouts, back.previousWorkouts]).toEqual([true, 1, 12])

    const later = summarizeAllExercises([...before, squat('2026-11-03'), squat('2026-11-10')], 90, anchor, established)
    expect([later.trainingWeeks, later.averageDelta, formatAverageBasis(later)]).toEqual([2, 0, 'avg of 2 training\u00a0weeks'])
  })

  it('shows this week on the week of the return', () => {
    const back = summarizeAllExercises([...before, squat('2026-11-17', 6000)], 90, anchor, established)
    expect([back.averageVolume, back.headlineVolume, back.averageDelta, back.comparable, report(back).average]).toEqual([null, 6000, null, true, false])
    expect(formatAverageBasis(back)).toBe('this week so far')
  })

  it('has no headline without a training week to show', () => {
    for (const only of [squat('2026-10-20'), run('2026-11-17')]) {
      const none = summarizeAllExercises([only], 30, anchor)
      expect([none.headlineVolume, formatAverageBasis(none)]).toEqual([null, 'no full training week'])
    }
  })

  it('leaves cardio-only weeks out and keeps bodyweight weeks', () => {
    const lifts = [squat('2026-10-27'), squat('2026-11-10')]
    expect(summarizeAllExercises([...lifts, run('2026-11-03')], 30, anchor, established)).toMatchObject({ trainingWeeks: 2, averageVolume: 9000 })
    const bodyweight = session({ workoutId: 'body', exerciseId: 'pull-up', finishedAt: at('2026-11-03'), category: 'back' })
    expect(summarizeAllExercises([...lifts, bodyweight], 30, anchor, established)).toMatchObject({ trainingWeeks: 3, averageVolume: 6000 })
  })

  it('reads the same from a longer load as from twice the range', () => {
    const recent = [squat('2026-11-03'), squat('2026-11-10')]
    expect(summarizeAllExercises([...before, ...recent], 30, anchor)).toEqual(summarizeAllExercises(recent, 30, anchor))
  })
})

describe('weeks in a time zone that skips midnight', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('keeps the Sunday of the change in its week on Progress and Home', () => {
    vi.stubEnv('TZ', 'America/Santiago')
    // Guards the test itself: in a worker thread Node ignores a TZ change.
    expect(new Date('2026-09-06T00:00:00').getHours()).toBe(1)
    const dates = ['2026-08-25', '2026-09-06', '2026-09-08']
    const squats = dates.map((date, index) => session({ workoutId: `t${index}`, exerciseId: 'squat', finishedAt: at(date), totalVolume: 3000 }))
    expect(summarizeAllExercises(squats, 30, at('2026-09-16')).weeks.map(({ volume }) => volume)).toEqual([3000, 3000, 3000, 0])
    expect(getWeekDates(new Date(at('2026-09-06')))[0]).toEqual(new Date('2026-08-31T00:00:00'))
  })
})

describe('workoutVolume', () => {
  it('handles saved global assistance from before exercise sources were recorded', () => {
    const sets = [{ weight: 30, reps: 8 }]
    expect(workoutVolume([{ exerciseId: 'assisted-pull-up', sets }, { sets }])).toBe(240)
  })

  it.each([
    ['global', 'bench-press', 720],
    ['global', 'assisted-pull-up', 0],
    ['user', 'assisted-pull-up', 720],
  ] as const)('counts %s %s as %i kg', (exerciseSource, exerciseId, volume) => {
    expect(workoutVolume([{ exerciseId, exerciseSource, sets: [{ weight: 30, reps: 8 }, { weight: 60, reps: 8 }] }])).toBe(volume)
  })
})

describe('progressExtras', () => {
  it('falls back on old documents and finds the set with the least assistance', () => {
    expect(progressExtras({}, 'squat', 'global')).toEqual({ category: 'legs' })
    expect(progressExtras({}, 'treadmill', 'global')).toEqual({ category: 'cardio' })
    expect(progressExtras({}, 'treadmill', 'user')).toEqual({ category: null })
    expect(progressExtras({ bestSetWeight: 100, sets: [{ weight: 90, reps: 10 }, { weight: 100, reps: 6 }, { weight: 100, reps: 8 }] }, 'squat', 'global')).toEqual({ bestSetReps: 8, category: 'legs' })
    expect(progressExtras({ bestSetReps: 6, category: 'legs', sets: [{ weight: 10, reps: 5 }] }, 'squat', 'global')).toEqual({ bestSetReps: 6, category: 'legs' })
    const sets = [{ weight: 40, reps: 8 }, { weight: 25, reps: 6 }, { weight: 25, reps: 7 }, { weight: 20, reps: 0 }, { weight: 'x', reps: 9 }]
    expect(progressExtras({ sets }, 'assisted-pull-up', 'global').leastAssisted).toEqual({ weight: 25, reps: 7 })
    const unassisted = [...sets, { weight: 0, reps: 2 }, { weight: 0, reps: 1 }]
    expect(progressExtras({ sets: unassisted }, 'assisted-pull-up', 'global').leastAssisted).toEqual({ weight: 0, reps: 2 })
    expect(progressExtras({ sets: unassisted }, 'assisted-pull-up', 'user').leastAssisted).toBeUndefined()
  })
})

describe('summarizeAllExercises on a young account', () => {
  // Squat every Monday, Wednesday and Friday from `first`, 6,000 kg each: a full week is 18,000 kg.
  const steady = (first: string, days: number) => Array.from({ length: days }, (_, day) => new Date(new Date(`${first}T18:00:00`).getTime() + day * 86_400_000))
    .filter((date) => [1, 3, 5].includes(date.getDay()) && date.getTime() < anchor)
    .map((date) => session({ workoutId: `y${date.getTime()}`, exerciseId: 'squat', finishedAt: date.getTime(), bestSetWeight: 100, bestSetReps: 8, totalVolume: 6000, totalSets: 4 }))

  it('never counts the week of the first workout as a training week', () => {
    // First workout on Friday Nov 6: its week has one workout, the full week after it three.
    const young = steady('2026-11-06', 12)
    const summary = summarizeAllExercises(young, 30, anchor, young[0]!.finishedAt)
    expect([summary.averageVolume, summary.trainingWeeks]).toEqual([18000, 1])
    expect(report(summary).rows[0]).toMatchObject({ muscle: 'quads', sets: 12 })
    const unknown = summarizeAllExercises([...young].reverse(), 30, anchor, null)
    expect([unknown.averageVolume, unknown.trainingWeeks]).toEqual([18000, 1])
    expect(report(unknown).rows).toEqual(report(summary).rows)
    // With only that week behind it, the headline is this week so far rather than a partial week's average.
    const first = steady('2026-11-13', 5)
    const only = summarizeAllExercises(first, 30, anchor, first[0]!.finishedAt)
    expect([only.averageVolume, only.headlineVolume, report(only).average]).toEqual([null, 6000, false])
  })

  it('compares best sets and the weekly average without the first week, and workout counts only over a covered period', () => {
    // 45 days of the same training: one training week before the range once the first is left out.
    const young = steady('2026-10-05', 44)
    const summary = summarizeAllExercises(young, 30, anchor, young[0]!.finishedAt)
    expect([summary.comparable, summary.averageDelta, summary.exercisesCompared]).toEqual([false, null, true])
    const unknown = summarizeAllExercises(young, 30, anchor, null)
    expect([unknown.comparable, unknown.averageDelta, unknown.exercisesCompared]).toEqual([false, null, true])
    expect(unknown.workouts).toBe(summary.workouts)
    expect(summary.exercises.map(({ change }) => change)).toEqual([{ unit: 'reps', value: 0 }])
    // About 8 weeks: three training weeks before the range, so the average compares, the workout count still does not.
    const older = steady('2026-09-25', 60)
    const eight = summarizeAllExercises(older, 30, anchor, older[0]!.finishedAt)
    expect([eight.comparable, eight.averageDelta]).toEqual([false, 0])
    // Training from before the period before compares workout counts as usual.
    expect(summarizeAllExercises(young, 30, anchor, at('2026-09-01')).comparable).toBe(true)
  })
})

describe('comparisons over a load cut at its limit', () => {
  // Two exercises per workout, newest first. With 30 days the period before starts on Saturday Sep 19, its first full week on Monday Sep 21.
  const log = ['11-10', '11-03', '10-27', '10-13', '10-06', '09-29', '09-22', '09-20', '09-15'].flatMap((date) => ['squat', 'bench-press']
    .map((exerciseId) => session({ workoutId: date, exerciseId, finishedAt: at(`2026-${date}`), totalVolume: date === '09-22' ? 4000 : 1000 })))
  const read = (kept: number, truncated: boolean) => {
    const { comparable, averageDelta, workouts, averageVolume } = summarizeAllExercises(log.slice(0, kept), 30, anchor, at('2026-01-01'), truncated ? log[kept].finishedAt : null)
    return { count: comparable, percent: averageDelta && Math.round(averageDelta), workouts, averageVolume }
  }
  const current = { workouts: 3, averageVolume: 2000 }

  it('keeps visible sessions but leaves a week cut mid-workout out of the volume and muscle averages', () => {
    const summary = summarizeAllExercises(log.slice(0, 5), 30, anchor, at('2026-01-01'), log[5].finishedAt)
    expect(summary.workouts).toBe(3)
    expect(summary.weeks.map(week => week.volume)).toEqual([2000, 2000, 0])
    expect(summary.averageVolume).toBe(2000)
    expect(summary.trainingWeeks).toBe(2)
    expect(muscleReport(summary, 'chest', null).count.primary).toBe(3)
  })

  it.each([
    ['nothing cut', 18, false, { count: true, percent: -43 }],
    ['inside a workout before the compared period', 17, true, { count: true, percent: -43 }],
    ['inside a workout before the first compared full week', 15, true, { count: false, percent: -43 }],
    ['inside a workout of a compared week', 13, true, { count: false, percent: null }],
    ['between two workouts', 12, true, { count: false, percent: null }],
    ['after the last missing day of the previous period', 16, true, { count: true, percent: -43 }],
    ['after the last missing day before the full weeks', 14, true, { count: false, percent: -43 }],
    ['at the start of the range', 6, true, { count: false, percent: null }],
  ])('compares only what was read in full: %s', (_, kept, truncated, compared) => {
    expect(read(kept, truncated)).toEqual({ ...current, ...compared })
  })
})
