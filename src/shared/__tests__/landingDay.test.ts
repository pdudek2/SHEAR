import { describe, expect, it } from 'vitest'
import { EXAMPLE_DAY, landingDays, landingToday } from '../landingDay'
import { buildNextSessionRecommendation } from '../nextSessionRecommendation'
import { parsePlanText } from '../planText'
import { CUT_LEFT_MIN, offeredMinutes } from '../sessionCut'

const minutes = (sec: number) => Math.round(sec / 60)
// The example day as a saved plan before its first workout, with supersets off as Train starts.
const inApp = (budgetMin: number | null) => buildNextSessionRecommendation(
  { name: 'Example', days: [{ name: EXAMPLE_DAY.name, exercises: EXAMPLE_DAY.exercises.map((exercise) => ({ ...exercise, targetReps: exercise.reps, targetWeight: exercise.weight })) }] },
  0, null, [], Date.now(), 'kg', { budgetMin, straight: true },
).compression

describe('landing day', () => {
  it('shortens the example Upper day as Train does at each time it offers: nothing grouped, one exercise cut, then sets', () => {
    const at = (budget: number | null) => landingToday(EXAMPLE_DAY, budget)
    for (const budget of [null, ...CUT_LEFT_MIN]) expect(at(budget)).toEqual(inApp(budget))
    expect(CUT_LEFT_MIN.every((budget) => at(budget).blocks.every((block) => block.items.length === 1))).toBe(true)
    expect([null, 30, 20].map((budget) => minutes(at(budget).estimateSec))).toEqual([69, 30, 20])
    expect(at(30).sets).toEqual([2, 2, 0, 2, 1, 1, 1])
    expect(at(20).sets).toEqual([2, 1, 0, 1, 1, 0, 0])
    expect([15, 10].map((budget) => at(budget).fits)).toEqual([true, false])
    expect(offeredMinutes(at)).toEqual([30, 20, 15])
  })

  it('reads a pasted plan into days, keeping lines the catalogue does not know', () => {
    const days = landingDays(parsePlanText('Push\nWyciskanie na ławce 3x5 @100\nMy machine press 3x10\nFrench press 3x12 30\n\nPull\nPodciąganie 4x6'))
    expect(days.map((day) => [day.name, day.exercises.map((exercise) => [exercise.name, exercise.sets, exercise.exerciseSource])])).toEqual([
      ['Push', [['Bench Press', 3, 'global'], ['My machine press', 3, 'user'], ['French press', 3, 'user']]],
      ['Pull', [['Pull-up', 4, 'global']]],
    ])
    const [line] = landingDays(parsePlanText('My machine press 3x10, french press 3x12 30'))
    expect(new Set(line!.exercises.map((exercise) => exercise.exerciseId)).size).toBe(2)
    const push = days[0]!
    expect(landingToday(push, null).estimateSec).toBeGreaterThan(landingToday({ ...push, exercises: push.exercises.slice(0, 1) }, null).estimateSec)
  })
})
