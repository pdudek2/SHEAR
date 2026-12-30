import { describe, expect, it } from 'vitest'
import fixture from '../__fixtures__/notionUpperLower.json'
import foreignPlans from '../__fixtures__/foreignPlans.json'
import { exercises, createExerciseMatcher, normalizeExerciseName, searchExercises } from '../../../data/exercises'
import { matchExerciseName } from '../exerciseMatch'
import { importPlanText } from '../planImport'
import { parsePlanText, planToText, resolvedPlan, type PlanTextInput } from '../planText'
import { STARTER_PLAN_TEXT } from '../starterPlan'

const one = (line: string) => {
  const plan = parsePlanText(line)
  expect(plan.days).toHaveLength(1)
  return plan.days[0]!.exercises[0]!
}
const matchedId = (line: string) => {
  const exercise = one(line)
  return exercise.match.status === 'matched' ? exercise.match.exercise.exerciseId : exercise.match.status
}

describe('parsePlanText: set notation', () => {
  it.each([
    ['Squat 3x5', 3, 5, 0],
    ['Squat 3×5', 3, 5, 0],
    ['Squat 3 x 5', 3, 5, 0],
    ['Przysiad 4x8 55 kg', 4, 8, 55],
    ['Squat 3x5 @80', 3, 5, 80],
    ['Squat 3x5 80kg', 3, 5, 80],
    ['Squat 3x8-12', 3, 12, 0],
    ['Squat 5/5/5', 3, 5, 0],
    ['Wznosy bokiem 3x10 12,5 kg', 3, 10, 12.5],
    ['Squat 3x5 @225 lbs', 3, 5, 102.06],
    ['Squat 3X5 100 LB', 3, 5, 45.36],
    ['- Squat 3x5', 3, 5, 0],
    ['2) Squat 3x5', 3, 5, 0],
    ['Face pull 3x15 10 kg // nie zrobilem', 3, 15, 10],
    ['Squat 3x5 - 100kg', 3, 5, 100],
    ['Bench press 4x8 – 60 kg', 4, 8, 60],
    ['Squat 3x5 - 100', 3, 5, 100],
    ['Squat 3x8-12 60kg', 3, 12, 60],
    ['Squat 100kg 3x5', 3, 5, 100],
    ['Bench press 60 kg x 8 x 4', 4, 8, 60],
    ['Bench Press: 3 sets x 8-10 reps', 3, 10, 0],
    ['Squat 3 sets of 5', 3, 5, 0],
    ['Barbell Row - 4 sets, 10 reps', 4, 10, 0],
    ['Deadlift 5 reps x 3 sets', 3, 5, 0],
    ['Przysiad 3 serie po 8 powtórzeń 60 kg', 3, 8, 60],
    ['Pull-ups: 3 x AMRAP', 3, 0, 0],
    ['Squat 3x5 @80%', 3, 5, 0],
    ['Bench press 3x8 RPE 8', 3, 8, 0],
    ['Deadlift 3x5 @ RPE 8', 3, 5, 0],
    ['Barbell row 3x10, 90s rest', 3, 10, 0],
    ['Overhead press 3x8 rest 2 min', 3, 8, 0],
    ['Squat 3x5 rest 2min30', 3, 5, 0],
    ['Przysiad 3x5 przerwa 2min30', 3, 5, 0],
    ['Squat 3x5 2min30', 3, 5, 0],
    ['Squat 3x5 2 min 80kg', 3, 5, 80],
    ['Bench press 3x8 (min. 60 kg)', 3, 8, 60],
    ['Bench press 3x8 min 60 kg', 3, 8, 60],
    ['Bench press 3 sets, 90s rest, 8 reps', 3, 8, 0],
    ['Bench press 4 serie, 90 s przerwy, 8-12 powtórzeń', 4, 12, 0],
    ['Squat 3x5 100kg RPE 8', 3, 5, 100],
    ['Squat 5x5 @ 75% 1RM', 5, 5, 0],
    ['Squat 3x5 5RM', 3, 5, 0],
    ['Bench press 3x6-15', 3, 15, 0],
    ['Bench press 3x8 tempo 3/1/1', 3, 8, 0],
    ['Bench press 3x8 2/0/2 tempo', 3, 8, 0],
    ['Squat 5 reps x 3 sets 100kg', 3, 5, 100],
    ['Barbell row 10 reps, 3 sets', 3, 10, 0],
    ['Bench 225x5x3', 3, 5, 225],
    ['Dips 3 sets to failure', 3, 0, 0],
    ['Squat 3x5 100 RPE 8', 3, 5, 100],
    ['Squat 3x5 @8 RPE', 3, 5, 0],
    ['DB shoulder press 3X12 @ 50S', 3, 12, 50],
    ['[11/9/26, 8:03 PM] Coach: Squat 3x5 100kg', 3, 5, 100],
  ])('%s → %i × %i @ %f', (line, sets, reps, weight) => {
    expect(one(line)).toMatchObject({ sets, targetReps: reps, targetWeight: weight, simplified: false })
  })

  it('folds mixed groups into one prescription and says so', () => {
    expect(one('Biceps 1x6 15kg, 2x10 12,5 kg')).toMatchObject({ sets: 3, targetReps: 10, targetWeight: 12.5, simplified: true })
    expect(one('Wyciskanie szeroko 1x10, 1x8, 2x9 57,5kg')).toMatchObject({ sets: 4, targetReps: 9, targetWeight: 57.5, simplified: true })
    expect(one('Wiosłowanie 2x12 25kg 2x8 35 kg')).toMatchObject({ sets: 4, targetReps: 8, targetWeight: 35, simplified: true })
    expect(one('Ściąganie drążka 1x8 42,5, 2x10 42,5 kg')).toMatchObject({ sets: 3, targetReps: 10, targetWeight: 42.5 })
    expect(one('Leg press 4x8 2x8 82 kg 2x8 91 kg')).toMatchObject({ sets: 4, targetReps: 8, targetWeight: 91 })
    expect(one('Leg press skośny 2x8 110kg, 1x10 130kg, 1x15 130 kg')).toMatchObject({ sets: 4, targetReps: 8, targetWeight: 110 })
    expect(one('Squat 2x5, 1x5 100 kg')).toMatchObject({ sets: 3, targetReps: 5, targetWeight: 100, simplified: false })
    expect(one('Bench press 2 sets of 12 reps, 1 set of 8 reps')).toMatchObject({ sets: 3, targetReps: 12, targetWeight: 0, simplified: true })
    expect(one('Bench press 3 sets: 10, 8, 6')).toMatchObject({ sets: 3, targetReps: 10, targetWeight: 0, simplified: true })
    expect(one('Deadlift 405x3, 365x5x2')).toMatchObject({ sets: 3, targetReps: 5, targetWeight: 365, simplified: true })
    expect(one('Incline bench 4 sets: 60x12, 70x10, 80x8, 90x6')).toMatchObject({ sets: 4, targetReps: 6, targetWeight: 90 })
    expect(one('OHP 65% x5, 75% x5, 85% x5+')).toMatchObject({ sets: 3, targetReps: 5, targetWeight: 0 })
  })

  it('marks a row whose numbers were read by a guess, and leaves plain rows unmarked', () => {
    const check = (line: string) => one(line).check !== null
    expect(['Squat 30x5', 'Push-ups 50x3', 'Bench 225x5x3', 'DB curl 3x12 25s', 'Dumbbell curl 3x12 2x12.5kg', 'Leg press 4x12 3 plates', 'Squat 4/8/80', 'Squat 3x5 - 100', 'Squat 3x5-100', 'Bench press 3 sets: 8, 6', 'Squat 3x5 week 2', 'Dumbbell curl 3x12 2x10kg', 'Squat 100 3x5',
      'Squat warm up 2x5 then 3x5 100kg'].filter((line) => !check(line))).toEqual([])
    expect(['Squat 3x5', 'Bench press 5x5x100', 'A1 Bench press 3x8', 'RDL 3x8 80 tempo 3/1/1', 'Squat 3x5 100 tempo 3010', 'Squat 3x5 - 100kg', 'Squat 3x5 100', 'Bench press 4x8 60 kg', 'Squat 3x5 @80%', 'Biceps 1x6 15kg, 2x10 12,5 kg',
      'Lateral raise 3x12-15 (light)', 'Pull-ups: 3 x AMRAP'].filter(check)).toEqual([])
    expect(one('Squat warm up 2x5 then 3x5 100kg')).toMatchObject({ name: 'Squat', sets: 3, targetReps: 5, targetWeight: 100 })
    expect(one('Squat 3x5 100kg\nSquat 3x5 week 2').check).toBe('Squat 3x5 week 2')
  })

  it('reads share text of other apps: the exercise line, then its sets, warm-ups left out', () => {
    const plan = parsePlanText('Squat (Barbell)\nSet 1: 135 lbs x 8 [Warm-up]\nSet 2: 225 lbs x 5\nSet 3: 225 lbs x 5\n\nBench Press (Barbell)\nW: 40 kg × 10\nSet 1: 80 kg × 8\nSet 2: 80 kg × 7')
    expect(plan.days[0]!.exercises.map((exercise) => [exercise.match.status === 'matched' && exercise.match.exercise.name, exercise.sets, exercise.targetReps, exercise.targetWeight]))
      .toEqual([['Squat', 2, 5, 102.06], ['Bench Press', 2, 8, 80]])
    expect(plan.skipped.map((entry) => [entry.line, entry.reason])).toEqual([[2, 'warmUp'], [7, 'warmUp']])
    // A set the plan cannot hold is listed, and the sets after it stay with their exercise, which then asks for a look.
    const odd = parsePlanText('Squat (Barbell)\nSet 1: 100 kg x 5\nSet 2: 5000 kg x 5\nSet 3: 100 kg x 5\nBench\nSet 1: 80 kg x 8')
    expect(odd.days[0]!.exercises.map((exercise) => [exercise.name, exercise.sets, exercise.check])).toEqual([['Squat (Barbell)', 2, 'Set 2: 5000 kg x 5'], ['Bench', 1, null]])
    expect(odd.skipped).toEqual([expect.objectContaining({ line: 3, reason: 'outOfRange' })])
  })

  it('reads a pasted table: columns by their header, a day column, and the usual order when there is no header', () => {
    const read = (text: string, units: 'kg' | 'lbs' = 'kg') => {
      const plan = parsePlanText(text, [], units)
      return plan.days.map((day) => [day.name, ...day.exercises.map((exercise) => `${exercise.name} ${exercise.sets}x${exercise.targetReps} ${exercise.targetWeight}${exercise.check ? ' ?' : ''}`)])
    }
    expect(read('Exercise name\tReps\tSets\tWeight [kg]\tRPE\tNotes\nSquat\t5\t3\t100\t8\ttop set 2\nChin-up\tmax\t3\tBW\t\t\nLunge\t10/side\t3\t20\t\t\textra', 'lbs'))
      .toEqual([['Day 1', 'Squat 3x5 100', 'Chin-up 3x0 0', 'Lunge 3x10 20']])
    // A weight cell that is not a plain number is a guess; RPE in it is no weight; "Set" numbers the sets, one row each.
    expect(read('Exercise\tSets\tReps\tWeight\nPull-up\t3\t8\tBW+10\nLeg curl\t3\t12\tRPE 8\nPress\t3\t5\t20/25/30'))
      .toEqual([['Day 1', 'Pull-up 3x8 10 ?', 'Leg curl 3x12 0', 'Press 3x5 30 ?']])
    expect(read('Exercise\tSet\tWeight\tReps\nSquat\t1\t100\t5\nSquat\t2\t100\t5\nSquat\t3\t100\t5')).toEqual([['Day 1', 'Squat 3x5 100']])
    expect(read('Dzień\tĆwiczenie\tSerie\tPowtórzenia\tCiężar [kg]\nDzień A\tPrzysiad\t4\t8\t80\nDzień A\tWyciskanie na ławce\t4\t8-10\t62,5\nDzień B\tMartwy ciąg\t3\t5\t120'))
      .toEqual([['Dzień A', 'Przysiad 4x8 80', 'Wyciskanie na ławce 4x10 62.5'], ['Dzień B', 'Martwy ciąg 3x5 120']])
    expect(read('## Push\n| Exercise | Sets | Reps | Weight |\n|---|---|---|---|\n| Bench press | 5 | 5 | 90 kg |\n| Incline dumbbell press | 3 | 10 | 2×26 kg |'))
      .toEqual([['Push', 'Bench press 5x5 90', 'Incline dumbbell press 3x10 26 ?']])
    expect(read('Squat\t5\t5\t100\nBench press\t10\t3\t60\nRow\t3\t10\t50\t8')).toEqual([['Day 1', 'Squat 5x5 100', 'Bench press 10x3 60 ?', 'Row 3x10 50 ?']])
    // Without a header the text cell next to the numbers is the name, a text cell before it the day, a label or bullet neither.
    expect(read('Mon\tSquat\t3\t5\t100\nMon\tBench press\t3\t8\t60\nWed\tDeadlift\t3\t5\t120')).toEqual([['Mon', 'Squat 3x5 100', 'Bench press 3x8 60'], ['Wed', 'Deadlift 3x5 120']])
    expect(read('A1\tSquat\t3\t5\t100\n1.\tBench press\t3x8\nLower\tReverse hyper\t3\t12\t40')).toEqual([['Day 1', 'Squat 3x5 100', 'Bench press 3x8 0'], ['Lower', 'Reverse hyper 3x12 40']])
    // A day title inside the sheet keeps the header; a row the columns cannot read is listed, not turned into a day.
    const titled = parsePlanText('Exercise\tReps\tSets\tWeight (kg)\tLast week\nSquat\t5\t3\t100\t97.5\nPull\nBarbell row\t8\t4\t60\t\nPull-up\t\tmax reps\tbodyweight\t\nLunge\t10/10\t3\t20\t', [], 'lbs')
    expect(titled.days.map((day) => [day.name, ...day.exercises.map((exercise) => `${exercise.sets}x${exercise.targetReps} ${exercise.targetWeight}${exercise.check ? ' ?' : ''}`)]))
      .toEqual([['Day 1', '3x5 100 ?'], ['Pull', '4x8 60', '3x10 20 ?']])
    expect(titled.skipped.filter((entry) => entry.reason !== 'comment').map((entry) => [entry.line, entry.reason])).toEqual([[5, 'outOfRange']])
    // "Set" counts the sets unless the rows number them; "W" in a numbered table is a warm-up set.
    expect(read('Exercise\tSet\tReps\tWeight\nSquat\t3\t10\t100')).toEqual([['Day 1', 'Squat 3x10 100']])
    expect(read('Exercise\tSet\tWeight\tReps\nDeadlift\t1\t140\t5\nSquat\tW\t60\t5\nSquat\t1\t100\t5\nSquat\t2\t100\t5')).toEqual([['Day 1', 'Deadlift 1x5 140', 'Squat 2x5 100']])
    // A header that calls the exercise column "Workout", and a second column of one kind.
    expect(read('Workout\tReps\tSets\tWeight (kg)\nSquat\t3\t4\t100\n\nExercise\tSets\tReps min\tReps max\nBench press\t3\t8\t12', 'lbs')).toEqual([['Day 1', 'Squat 4x3 100', 'Bench press 3x8 0 ?']])
    // A header ends with its table: the next table, or an ordinary line with pipes, is not read through it.
    expect(read('Exercise|Reps|Sets|Weight (kg)\nSquat|5|3|100\n\nBench press\t3\t8\t60', 'lbs')).toEqual([['Day 1', 'Squat 3x5 100', 'Bench press 3x8 27.22']])
    // Cells that carry their own notation, a lone pipe and a single tab are ordinary lines.
    expect(read('Exercise | Sets x Reps | Weight\nBench press | 3x8 | 60 kg')).toEqual([['Day 1', 'Bench press 3x8 60']])
    expect(read('Bench\t3x8\nSquat 3x5 | heavy')).toEqual([['Day 1', 'Bench 3x8 0', 'Squat 3x5 0']])
    const limits = parsePlanText(`Exercise\tSets\tReps\tWeight\nSquat\t3\t5\t5000\n${Array.from({ length: 21 }, (_, index) => `Lift ${index}\t3\t5\t50`).join('\n')}`)
    expect([limits.days[0]!.exercises.length, limits.skipped.filter((entry) => entry.reason !== 'comment').map((entry) => [entry.line, entry.reason])])
      .toEqual([20, [[2, 'outOfRange'], [23, 'tooManyExercises']]])
  })

  it('reads a weight without a unit in the user\'s units', () => {
    const weights = (units: 'kg' | 'lbs') => parsePlanText('Squat 3x5 225\nBench 3x8 @135\nRow 3x10 60 kg', [], units).days[0]!.exercises.map((exercise) => exercise.targetWeight)
    expect(weights('lbs')).toEqual([102.06, 61.23, 60])
    expect(weights('kg')).toEqual([225, 135, 60])
  })

  it('keeps the words around the sets as a note', () => {
    expect(one('Łydki 3x15 24 kg na łydkę').note).toBe('na łydkę')
    expect(one('Leg press 3x10 80 kg leg press ziemny')).toMatchObject({ name: 'Leg press', note: 'leg press ziemny' })
    expect(one('3x5 Squat')).toMatchObject({ name: 'Squat', note: null })
    expect(one('Squat 100kg 3x5')).toMatchObject({ name: 'Squat', note: null })
    expect(one('Squat 3x5 - 100kg')).toMatchObject({ name: 'Squat', note: null })
    expect(one('Lat pulldown 3x12 RIR 2').note).toBe('RIR 2')
    expect(one('Squat 3x5 @80%').note).toBe('@80%')
    expect(one('Przysiad 4x5 100 kg (90s rest)')).toMatchObject({ targetWeight: 100, note: '90s rest' })
  })
})

describe('parsePlanText: days, title and skipped lines', () => {
  it('reads headers in several styles, a plan title and an implicit first day', () => {
    const plan = parsePlanText('Upper / Lower\n\n## Upper:\nBench 3x8\n\nDzień 2 –\n• Squat 3x5\n\nLOWER\nLeg curl 3x10 // later\n')
    expect(plan.name).toBe('Upper / Lower')
    expect(plan.days.map((day) => day.name)).toEqual(['Upper', 'Dzień 2', 'LOWER'])
    expect(parsePlanText('Squat 3x5\nPush\nBench 3x5').days.map((day) => day.name)).toEqual(['Day 1', 'Push'])
  })

  it('reads a list of names without sets as a plan with 4×8 to check', () => {
    const plan = parsePlanText('Day 1\nSquat\nLeg curl\n\nDay 2\nBench press\nRow')
    expect(plan.days.map((day) => [day.name, day.exercises.map((exercise) => [exercise.name, exercise.match.status, exercise.sets, exercise.targetReps, exercise.targetWeight, exercise.check])]))
      .toEqual([
        ['Day 1', [['Squat', 'matched', 4, 8, 0, 'Squat'], ['Leg curl', 'matched', 4, 8, 0, 'Leg curl']]],
        ['Day 2', [['Bench press', 'matched', 4, 8, 0, 'Bench press'], ['Row', 'unknown', 4, 8, 0, 'Row']]],
      ])
    expect(plan.name).toBeNull()
    const titled = parsePlanText('My split\n\nUpper\nBench press\nOut odwodziciel\nDay 2\nSquat')
    expect(titled.name).toBe('My split')
    expect(titled.days.map((day) => [day.name, day.exercises.map((exercise) => exercise.name)]))
      .toEqual([['Upper', ['Bench press', 'Out odwodziciel']], ['Day 2', ['Squat']]])
    expect(parsePlanText('Squat\nDeadlift').days).toEqual([expect.objectContaining({ name: 'Day 1', exercises: [expect.objectContaining({ name: 'Squat' }), expect.objectContaining({ name: 'Deadlift' })] })])
    expect(parsePlanText('Monday\nTuesday\nRest').days).toEqual([])
  })

  it('keeps the days of a names-only split, with or without blank lines and headings', () => {
    const days = (text: string) => parsePlanText(text).days.map((day) => [day.name, day.exercises.map((exercise) => [exercise.name, exercise.match.status])])
    // The paste sheet's own example without its numbers.
    expect(days('Upper\nBench press\nPull-up\n\nLower\nSquat')).toEqual([
      ['Upper', [['Bench press', 'matched'], ['Pull-up', 'matched']]], ['Lower', [['Squat', 'matched']]],
    ])
    const ppl = [['Push', [['Bench press', 'matched'], ['Overhead press', 'matched']]], ['Pull', [['Pull-up', 'matched'], ['Barbell row', 'matched']]], ['Legs', [['Squat', 'matched']]]]
    expect(days('Push\nBench press\nOverhead press\n\nPull\nPull-up\nBarbell row\n\nLegs\nSquat')).toEqual(ppl)
    expect(days('Push\nBench press\nOverhead press\nPull\nPull-up\nBarbell row\nLegs\nSquat')).toEqual(ppl)
    expect(days('## Push\nBench press\n## Pull\nPull-up')).toEqual([['Push', [['Bench press', 'matched']]], ['Pull', [['Pull-up', 'matched']]]])
    expect(days('Chest\nBench press\nBack\nPull-up\nLegs\nSquat').map(([name]) => name)).toEqual(['Chest', 'Back', 'Legs'])
    expect(days('Upper:\nBench press\nLower:\nSquat')).toEqual([['Upper', [['Bench press', 'matched']]], ['Lower', [['Squat', 'matched']]]])
    // A typo is only a suggestion, and an exact exercise name is never a calendar day.
    const typo = parsePlanText('Day 1\nSquat\nPower').days[0]!.exercises[1]!
    expect([typo.name, typo.match.status]).toEqual(['Power', 'unknown'])
    expect(days('Day 1\nSquat\ndzień dobry')).toEqual([['Day 1', [['Squat', 'matched'], ['dzień dobry', 'matched']]]])
    expect(days('Day 1\nLeg curls\nSquat')).toEqual([['Day 1', [['Leg curls', 'matched'], ['Squat', 'matched']]]])
    expect(days('Day 1\nLeg presses\nSquat')[0]![1]![0]).toEqual(['Leg presses', 'matched'])
  })

  it('reads names without numbers as 4×8 only when no line has numbers, and lists the other lines as not added', () => {
    // The paste sheet says so: leave the numbers out of every line, or write them on every line.
    const mixed = parsePlanText('Squat 5x5\nBench press 5x5\nPlank\nFace pull')
    expect(mixed.days.map((day) => [day.name, day.exercises.map((exercise) => exercise.name)])).toEqual([['Day 1', ['Squat', 'Bench press']]])
    expect(mixed.skipped.map(({ line, reason }) => [line, reason])).toEqual([[3, 'emptyDay'], [4, 'emptyDay']])
    expect(parsePlanText('Push\nBench press 4x8\nOverhead press\nTricep pushdown\n\nPull\nPull-up\nBarbell row 4x8').skipped.map(({ line }) => line)).toEqual([3, 4, 6])
    expect(parsePlanText('Day 1\nSquat\nBench press 3x8 60kg\nDeadlift').skipped.map(({ line }) => line)).toEqual([4])
  })

  it('reads decorated day names, misspelt exercises and colon lists the way they are meant', () => {
    const days = (text: string) => parsePlanText(text).days.map((day) => [day.name, day.exercises.map((exercise) => exercise.name)])
    expect(days('Upper A\nBench press\nLower A\nSquat\nUpper B\nOverhead press\nLower B\nDeadlift')).toEqual([
      ['Upper A', ['Bench press']], ['Lower A', ['Squat']], ['Upper B', ['Overhead press']], ['Lower B', ['Deadlift']],
    ])
    expect(days('Chest & Triceps\nBench press\nBack & Biceps\nPull-up')).toEqual([['Chest & Triceps', ['Bench press']], ['Back & Biceps', ['Pull-up']]])
    expect(days('Klatka i triceps\nBench press\nPlecy i biceps\nPull-up').map(([name]) => name)).toEqual(['Klatka i triceps', 'Plecy i biceps'])
    expect(days('Push day\nBench press\nPull day\nPull-up\nLeg day\nSquat').map(([name]) => name)).toEqual(['Push day', 'Pull day', 'Leg day'])
    expect(days('Push (chest, shoulders)\nBench press\nPull (back)\nPull-up').map(([name]) => name)).toEqual(['Push (chest, shoulders)', 'Pull (back)'])
    expect(days('Cardio\nTreadmill\nLegs\nSquat').map(([name]) => name)).toEqual(['Cardio', 'Legs'])
    // A misspelt exercise is a row to confirm, never a day.
    const typo = parsePlanText('Dedlift\nSquat\nBench press').days
    expect(typo.map((day) => [day.name, day.exercises.map((exercise) => [exercise.name, exercise.match.status])]))
      .toEqual([['Day 1', [['Dedlift', 'unknown'], ['Squat', 'matched'], ['Bench press', 'matched']]]])
    expect(typo[0]!.exercises[0]!.match).toMatchObject({ suggestions: [expect.objectContaining({ exerciseId: 'deadlift' })] })
    expect(days('Day 1\nSquat\n\nDedlift\nBench press')).toEqual([['Day 1', ['Squat', 'Dedlift', 'Bench press']]])
    // A colon after an exercise name makes a day only above plain exercise lines; a comment does not count.
    expect(days('Squat:\nBench press:\nDeadlift:')).toEqual([['Day 1', ['Squat', 'Bench press', 'Deadlift']]])
    expect(days('Squat:\nBack squat\nLeg press\nBench press:\nIncline bench press').map(([name]) => name)).toEqual(['Squat', 'Bench press'])
    expect(days('Day 1\nSquat // heavy:\nBench press')).toEqual([['Day 1', ['Squat', 'Bench press']]])
  })

  it('reads a names-only list only when no line with numbers was rejected, and caps a day', () => {
    expect(parsePlanText('Squat (Barbell)\nW: 60 kg x 10').days).toEqual([])
    expect(parsePlanText('Squat\nBench press 3x5 5000 kg').days).toEqual([])
    const names = exercises.slice(0, 22).map((exercise) => exercise.name)
    const capped = parsePlanText(names.join('\n'))
    expect(capped.days[0]!.exercises).toHaveLength(20)
    expect(capped.skipped.map(({ line, reason }) => [line, reason])).toEqual([[21, 'tooManyExercises'], [22, 'tooManyExercises']])
  })

  it('puts every line somewhere: a day, an exercise or a skipped line with a reason', () => {
    const text = 'Plan\nWeek 1\nPush\nBench 3x5\n// only a comment\nSquat 3x5 5000 kg\nExtras\n'
    const plan = parsePlanText(text)
    expect(plan.name).toBe('Plan')
    expect(plan.skipped.map(({ line, reason }) => [line, reason])).toEqual([[2, 'emptyDay'], [5, 'comment'], [6, 'outOfRange'], [7, 'emptyDay']])
    expect(plan.days).toEqual([expect.objectContaining({ name: 'Push', line: 3 })])
    const noted = parsePlanText('Push\nSuperset:\nBench 3x8\nRest 2 min between sets\nDips 3x10\nNotes')
    expect(noted.days.map((day) => [day.name, day.exercises.length])).toEqual([['Push', 2]])
    expect(noted.skipped.map(({ line, reason }) => [line, reason])).toEqual([[2, 'comment'], [4, 'comment'], [6, 'comment']])
  })

  it('keeps at most 14 days and 20 exercises a day, and marks a repeated exercise', () => {
    const days = Array.from({ length: 15 }, (_, index) => `Day ${index + 1}\nSquat 3x5`).join('\n')
    const plan = parsePlanText(days)
    expect(plan.days).toHaveLength(14)
    expect(plan.skipped.filter((entry) => entry.reason === 'tooManyDays')).toHaveLength(2)
    const long = parsePlanText(Array.from({ length: 21 }, (_, index) => `Custom ${index} 3x5`).join('\n'))
    expect(long.days[0]!.exercises).toHaveLength(20)
    expect(long.skipped).toEqual([expect.objectContaining({ line: 21, reason: 'tooManyExercises' })])
    const repeated = parsePlanText('Squat 3x5\nBench 3x8\nPrzysiad 2x8')
    expect(repeated.days[0]!.exercises.map((exercise) => exercise.duplicate)).toEqual([false, false, true])
    expect(resolvedPlan(repeated)).toBeNull()
  })

  it('folds the same exercise on the next line into one row and leaves warm-ups out', () => {
    const rows = (text: string) => {
      const plan = parsePlanText(text)
      return [plan.days[0]!.exercises.map((exercise) => [exercise.sets, exercise.targetReps, exercise.targetWeight, exercise.simplified]), plan.skipped.map((entry) => [entry.line, entry.reason])]
    }
    expect(rows('Squat 3x5\nPrzysiad 2x8')).toEqual([[[5, 5, 0, true]], []])
    expect(rows('Squat 2x10 40kg\nSquat 3x5 100kg')).toEqual([[[3, 5, 100, false]], [[1, 'warmUp']]])
    expect(rows('Squat 1x10 20kg\nSquat 1x8 24kg\nSquat 3x5 100kg')).toEqual([[[3, 5, 100, false]], [[1, 'warmUp'], [2, 'warmUp']]])
    expect(rows('Squat 3x5 100kg\nSquat 2x12 60kg')).toEqual([[[5, 5, 100, true]], []])
    // A name read by a typo guess is another exercise until the user says otherwise: no folding, no warm-up.
    expect(rows('French press 3x12 30kg\nBench press 4x5 90kg')).toEqual([[[3, 12, 30, false], [4, 5, 90, false]], []])
    expect(rows('Bench press 4x5 90kg\nFrench press 3x12 30kg')).toEqual([[[4, 5, 90, false], [3, 12, 30, false]], []])
    const variants = parsePlanText('Leg press (single leg) 3x12 50kg\nLeg press 3x10 120kg')
    expect(variants.days[0]!.exercises.map((exercise) => [exercise.sets, exercise.duplicate])).toEqual([[3, false], [3, true]])
    expect(variants.skipped).toEqual([])
    expect(rows('Warm-up\nWarm-up: Squat 2x10\nSquat 1x8 60kg (warm-up)\nRozgrzewka przysiad 1x5\nSquat 3x5 100kg + 2 warm-up sets'))
      .toEqual([[[3, 5, 100, false]], [[1, 'comment'], [2, 'warmUp'], [3, 'warmUp'], [4, 'warmUp']]])
  })

  it('does not read a date as sets', () => {
    expect(parsePlanText('Trening 10/04/2026\nSquat 3x5').days.map((day) => day.name)).toEqual(['Trening 10/04/2026'])
    const dated = parsePlanText('Week 1/2\nMon 10/11\nSquat 8/8\n12/11\nBiceps 8/8\nTydzień 2/4')
    expect(dated.days.map((day) => [day.name, day.exercises.map((exercise) => exercise.name)])).toEqual([['Mon 10/11', ['Squat']], ['12/11', ['Biceps']]])
    expect(dated.skipped.map((entry) => [entry.line, entry.reason])).toEqual([[6, 'emptyDay']])
    expect(dated.name).toBe('Week 1/2')
    expect(parsePlanText('Push\nBench 3x8\nMoje cwiczenie 10/8\nDips 3x10').days.map((day) => day.exercises.length)).toEqual([3])
    expect(parsePlanText('WEEK 1/4\nMON 11/10 – PUSH\nBench 3x5').days.map((day) => day.name)).toEqual(['MON 11/10 – PUSH'])
    const first = parsePlanText('Push\nCable woodchop 12/10\nBench press 3x8')
    expect([first.name, first.days.map((day) => [day.name, day.exercises.length])]).toEqual([null, [['Push', 2]]])
  })
})

describe('parsePlanText: several exercises in one line', () => {
  const read = (text: string) => {
    const plan = parsePlanText(text)
    return [
      ...plan.days.map((day) => `${day.name}: ${day.exercises.map((row) => `${row.match.status === 'matched' ? row.match.exercise.name : `? ${row.name}`} ${row.sets}x${row.targetReps}`
        + `${row.targetWeight ? ` ${row.targetWeight}` : ''}${row.check ? ' (check)' : ''}`).join(', ')}`),
      ...plan.skipped.map((entry) => `${entry.reason}: ${entry.source}`),
    ]
  }

  it.each([
    ['B: Barbell Row 3x10 40 kg, Deadlift 3x5 80 kg', ['B: Barbell Row 3x10 40, Deadlift 3x5 80']],
    ['pon – przysiad 60 3x8 (ostatnia tylko 6), ławka 45 8/8/7, wiosło hantlem 18 na rękę 3x10, plank 2x ok. 40 s',
      ['pon: Squat 3x8 60 (check), Bench Press 3x8 45 (check), Dumbbell Row 3x10 18 (check)', 'measured: plank 2x ok. 40 s']],
    ['Pon: przysiad 3x8 60kg, ławka 3x8 45kg. Śr: martwy ciąg 3x5 80kg', ['Pon: Squat 3x8 60, Bench Press 3x8 45', 'Śr: Deadlift 3x5 80']],
    ['Mon - Upper: Bench press 4x6, Dips 3x8 | Tue - Lower: Squat 4x6, Leg curl 3x12', ['Mon - Upper: Bench Press 4x6, Dips 3x8', 'Tue - Lower: Squat 4x6, Leg Curl 3x12']],
    ['Push: Bench press 4x8; Dips 3x10\nPull: Barbell row 4x8; Pull-ups 3x8', ['Push: Bench Press 4x8, Dips 3x10', 'Pull: Barbell Row 4x8, Pull-up 3x8']],
    ['1. Squat 3x5 100kg 2. Bench press 3x8 20 3. Deadlift 1x5', ['Day 1: Squat 3x5 100, Bench Press 3x8 20, Deadlift 1x5']],
    ['A1 Bench press 3x10 60kg / A2 Barbell row 3x10 50kg', ['Day 1: Bench Press 3x10 60, Barbell Row 3x10 50']],
    ['T1 Bench press 1x8 65%, 3x4 85%; T2 Squat 5x3 70%', ['Day 1: Bench Press 4x4, Squat 5x3']],
    ['3x10 squat, 3x8 bench press 3x5 deadlift', ['Day 1: Squat 3x10, Bench Press 3x8, Deadlift 3x5']],
    ['Squat 3 sets of 5, bench press 3 sets: 10, 8, 6', ['Day 1: Squat 3x5, Bench Press 3x10']],
    ['Rozgrzewka 10 min, przysiad 3x5 100kg, treadmill 20 min', ['Day 1: Squat 3x5 100', 'comment: Rozgrzewka 10 min', 'measured: treadmill 20 min']],
    // A name the library does not know, or one without sets, is asked about or listed; its numbers never move.
    ['Squat 3x5 100kg, zercher hold 3x5 60kg, Deadlift', ['Day 1: Squat 3x5 100, ? zercher hold 3x5 60', 'outOfRange: Deadlift']],
    ['Squat 3x5 100kg slow eccentric 2x8 80kg', ['Day 1: Squat 5x5 100 (check)']],
    ['Maszyna 12 3x8', ['Day 1: ? Maszyna 12 3x8 (check)']],
    // One exercise with several set groups stays one.
    ['Squat 1x5 @ 140kg, back-off 3x8 @ 115kg, rest 3 min', ['Day 1: Squat 4x8 115']],
    ['Squat 3x5 100kg, focus on depth, 2x5 80kg', ['Day 1: Squat 5x5 100']],
    ['Lat pulldown 3x10 / pull-ups', ['Day 1: Lat Pulldown 3x10']],
    ['Warm-up: bike 5 min, push-ups 2x10', ['warmUp: Warm-up: bike 5 min, push-ups 2x10']],
  ])('%s', (text, expected) => {
    expect(read(text)).toEqual(expected)
  })

  it('reads a weight without a unit in the one unit its line uses, and asks when that is not the user\'s unit', () => {
    const rows = parsePlanText('Squat 3x5 225, pull-ups 3x8, bench press 3x5 185 lbs').days[0]!.exercises
    expect(rows.map((row) => [row.targetWeight, row.check])).toEqual([[102.06, 'Squat 3x5 225'], [0, null], [83.91, null]])
  })

  it('stays quick on a whole notebook pasted as one line', () => {
    const calls = 'Squat 3x5 100kg slow tempo '.repeat(700)
    const started = performance.now()
    parsePlanText(calls)
    expect(performance.now() - started).toBeLessThan(3000)
  })

  it('keeps every catalogue exercise with its own numbers next to any separator', () => {
    const joined = exercises.flatMap((exercise, index) => {
      const next = exercises[(index + 1) % exercises.length]!
      return [', ', '; ', ' + ', ' / ', ' – ', '. ', ' '].map((separator) => `${exercise.name} 3x8 40 kg${separator}${next.name} 4x6 60 kg`)
        .filter((text) => read(text).join() !== `Day 1: ${exercise.name} 3x8 40, ${next.name} 4x6 60`)
    })
    expect(joined).toEqual([])
  })
})

describe('parsePlanText: time and distance are never reps or weight', () => {
  const measured = (text: string) => parsePlanText(text).skipped.filter((entry) => entry.reason === 'measured').map((entry) => entry.line)
  const names = (text: string) => parsePlanText(text).days.map((day) => [day.name, ...day.exercises.map((exercise) => `${exercise.name} ${exercise.sets}x${exercise.targetReps}`)])

  it.each([
    'Plank 3x45s', 'Plank 3 x 45 sec', 'Plank 3x45sek', 'Deska 3x45 sekund', 'Plank 3x45"', "Plank 3x45''", 'Plank 3x45”', "Plank 3x1'",
    'Plank 3x30-45s', 'Plank 3x30s-45s', 'Plank 3 x 30 - 45 sek', 'Plank 3x1 min', 'Plank 3x1,5 min', 'Plank 3x1:30', 'Plank 3x0:45', 'Plank 3x1m30s',
    'Plank 45s x 3', 'Plank 1 min x 3', 'Plank 45s, 3 sets', 'Plank 3 sets of 45 seconds', 'Plank 3 sets: 45, 45, 30 s', 'Deska 3 serie po 45 s', 'Deska - 3 serie po 1 minucie', 'Plank 20/20/20s',
    'Plank 3x1 min 5kg', "Farmer's walk 3x1 min 24kg", 'Plank 3x45 (sekund)', 'Plank (sek) 3x45', 'Plank 3x45s 10kg', 'Plank 10kg 3x45s', 'Plank 3x45s, 60s przerwy', 'Plank 1x60s, 2x45s', '3x45s Plank', 'Side plank 3x30s/side',
    "Farmer's walk 3x40m", 'Spacer farmera 3x40 metrów 24kg', "Farmer's walk 24kg 3x40 m", "Farmer's walk 3 sets of 40 yards", "Farmer's walk 3x50ft", 'Rowing 500m x 4', 'Bieżnia 1x5km', 'Rower 8x20s/10s',
    'Treadmill 20 min', 'Bieżnia 20 minut', '10 min bike', 'Side plank 45s', 'Deska boczna 45 s', 'Bieg 5 km', 'Run 5 km',
    'Deska na czas 3x45', 'Plank (for time) 3x45',
    'Plank 45s/45s/30s', 'Plank 1:30',
    'Plank\t3\t45s', "Farmer's walk\t3\t40 m\t24", '| Plank | 3x45s | |',
  ])('lists %s as not added', (line) => {
    const plan = parsePlanText(`Day A\nSquat 3x5\n${line}\nBench press 3x8`)
    expect(plan.days.map((day) => [day.name, day.exercises.map((exercise) => exercise.name)])).toEqual([['Day A', ['Squat', 'Bench press']]])
    expect(plan.skipped).toEqual([{ line: 3, source: line, reason: 'measured' }])
  })

  // Reps are written on these lines; the time or distance next to them is rest, a hold, a height or a carry.
  it.each([
    ['Squat 3x5 100kg 90s rest', 5, 100], ['Squat 3x5 - 2 min przerwy', 5, 0], ['Squat 3x5 - 90 s przerwy', 5, 0], ['Squat 3x5 100kg - 2 min', 5, 100],
    ['Squat 3x5 2:00 rest', 5, 0], ['Squat 3x5 100kg 2:00', 5, 100], ['Przysiad 3x5 przerwy 90 sekund', 5, 0], ['Przysiad 3x5, 90 sekund przerwy', 5, 0],
    ['Przysiad 3 serie po 8 powtórzeń, przerwa 2 minuty', 8, 0], ['Squat 5 reps x 3 sets 2 min rest', 5, 0], ['Squat 3 sets of 8 reps min', 8, 0],
    ['Bench press 3x8 rest 60/90s', 8, 0], ['Bench press 3x8 tempo 3/1/1s', 8, 0], ['Squat 3x8-12, 90s', 12, 0], ['Push-up 3x15-20 60s rest', 20, 0],
    ['Plank 3x10 5s hold', 10, 0], ['Plank 3x10x5s', 10, 0], ['Squat 3x5 3 sec eccentric', 5, 0],
    ['Step-up 3x10 40 cm 20kg', 10, 20], ['Step-up 3x10 24"', 10, 0], ['Deadlift 3x5 5 cm deficit 100kg', 5, 100], ["Farmer's walk 3x1 40m 24kg", 1, 24],
    ['Dumbbell curl 3x10 @ 50s', 10, 50], ['Lunge 3x20 kroków', 20, 0], ['Lunge 3x10 m. czworogłowy', 10, 0], ['Squat 3x5 M', 5, 0], ['Bench press 3x8 (M)', 8, 0], ["Squat 3x10's", 10, 0],
    ['"Squat 3x10"', 10, 0], ['„Przysiad 3x10”', 10, 0], ["'Squat 3x10'", 10, 0], ['Squat\t3\t5\t2 min', 5, 0],
  ])('%s keeps %i reps at %f kg', (line, reps, weight) => {
    expect(one(line)).toMatchObject({ sets: 3, targetReps: reps, targetWeight: weight, match: { status: 'matched' } })
    expect(parsePlanText(line).skipped).toEqual([])
  })

  it('reads a quote that closes on a later line as a quote, not as seconds', () => {
    expect(names('"Push\nBench press 3x8\nDips 3x10"').flat()).toContain('Dips 3x10')
  })

  it('keeps a day title with a length, and the exercises after a cardio line in their day', () => {
    expect(names('Push 60 min\nBench press 3x8\nLegs - 45 min\nSquat 3x5\nSquat day 60 min\nLeg press 3x10').map(([day]) => day)).toEqual(['Push 60 min', 'Legs - 45 min', 'Squat day 60 min'])
    expect(names('Push\nBieżnia 10 min\nBench press 3x8')).toEqual([['Push', 'Bench press 3x8']])
    const namesWithRest = parsePlanText('Push\nBench press 90s rest\nOverhead press rest 2 min')
    expect(namesWithRest.days[0]?.exercises.map(e => [e.sets, e.targetReps, e.match.status])).toEqual([[4, 8, 'matched'], [4, 8, 'matched']])
    // A list of names is still read as one when a cardio line in it has a time.
    expect(names('Day 1\nSquat\nTreadmill 20 min\nBench press')).toEqual([['Day 1', 'Squat 4x8', 'Bench press 4x8']])
  })

  it('leaves timed sets out of share text without moving the next exercise', () => {
    expect(one('Bench press (rest 2 min)\nSet 1: 80 kg x 8\nSet 2: 80 kg x 8')).toMatchObject({ sets: 2, targetReps: 8, targetWeight: 80, match: { status: 'matched' } })
    const text = 'Squat\nSet 1: 100 kg x 5\n\nPlank\nSet 1: 45s\nSet 2: 1:00\n\nBench press\nSet 1: 80 kg x 8'
    expect(names(text)).toEqual([['Day 1', 'Squat 1x5', 'Bench press 1x8']])
    expect(measured(text)).toEqual([4, 5, 6])
    expect(measured("Farmer's walk\nSet 1: 24 kg x 40 m")).toEqual([1, 2])
    expect(measured('Running\nSet 1: 2.5 km')).toEqual([1, 2])
    // A timed set after counted ones is left out, and the exercise asks for a look.
    const mixed = parsePlanText('Plank\nSet 1: 10 reps\nSet 2: 45s')
    expect(mixed.days[0]!.exercises[0]).toMatchObject({ sets: 1, targetReps: 10, check: 'Set 2: 45s' })
  })

  it('reads a time or distance column of a table as neither reps nor weight', () => {
    expect(measured('Exercise\tSets\tTime\nPlank\t3\t45')).toEqual([2])
    const table = 'Ćwiczenie\tSerie\tPowtórzenia\tPrzerwa\tCzas\tDystans\nPrzysiad\t3\t5\t90 s\t\t\nDeska\t3\t\t60 s\t45\t\nSpacer farmera\t3\t\t60 s\t\t40 m\nDeska\t3\t30-45 sek\t60 s\t\t'
    expect(names(table)).toEqual([['Day 1', 'Przysiad 3x5']])
    expect(measured(table)).toEqual([3, 4, 5])
    // Rest has its own column, and a time next to written reps only asks for a look.
    expect(one('Exercise\tSets\tReps\tRest time\nSquat\t3\t5\t90')).toMatchObject({ targetReps: 5, targetWeight: 0, check: null })
    expect(one('Exercise\tSets\tReps\tTime\nSquat\t3\t5\t40')).toMatchObject({ targetReps: 5, check: expect.any(String) })
  })

  it('matches the user\'s own exercise the same way', () => {
    const own = [{ exerciseId: 'u1', exerciseSource: 'user' as const, name: 'Dead hang' }]
    const plan = parsePlanText('Push\nDead hang 45s\nDead hang 3x30s\nDead hang 3x8 90s rest', own)
    expect(plan.skipped.map(({ line, reason }) => [line, reason])).toEqual([[2, 'measured'], [3, 'measured']])
    expect(plan.days[0]!.exercises).toEqual([expect.objectContaining({ targetReps: 8, match: expect.objectContaining({ exercise: expect.objectContaining({ exerciseId: 'u1', exerciseSource: 'user' }) }) })])
    // Their own exercise may carry the unit in its name.
    const named = ['Plank (sec)', 'Plank 60s'].map((name, index) => ({ exerciseId: `u${index}`, exerciseSource: 'user' as const, name }))
    expect(parsePlanText('Plank (sec) 3x45\nPlank 60s 3x1', named).days[0]!.exercises.map((exercise) => [exercise.match.status === 'matched' && exercise.match.exercise.exerciseId, exercise.targetReps])).toEqual([['u0', 45], ['u1', 1]])
    expect(parsePlanText('Squat\nPlank 60s', named).days[0]!.exercises).toHaveLength(2)
  })

  it('still calls a timed warm-up a warm-up', () => {
    expect(parsePlanText('Squat 3x5\nWarm-up: bike 1x10 min\nPlank 2x30s (warm-up)').skipped.map((entry) => entry.reason)).toEqual(['warmUp', 'warmUp'])
  })

  it('names the reason in the preview', () => {
    expect(importPlanText('Squat 3x5\nPlank 3x45s')!.skipped).toEqual([{ line: 'Plank 3x45s', reason: 'Time and distance sets are not supported' }])
  })
})

describe('matchExerciseName', () => {
  it('matches Polish and English names, variants and clear typos', () => {
    expect(matchedId('Przysiad 3x5')).toBe('squat')
    expect(matchedId('Martwy ciąg 3x5')).toBe('deadlift')
    expect(matchedId('OHP 3x5')).toBe('ohp')
    expect(matchedId('Wyciskanie na ławce 3x5')).toBe('bench-press')
    expect(matchedId('Ciąganie drążka 3x8')).toBe('lat-pulldown')
    expect(matchedId('Wyciskanie nóg 3x10')).toBe('leg-press')
    expect(one('Leg press (ziemny) 3x10').match).toMatchObject({ status: 'matched', via: 'variant', variant: 'ziemny', exercise: { exerciseId: 'leg-press' } })
    expect(one('Leg curls tyłem 3x10').match).toMatchObject({ status: 'matched', variant: 'tyłem', exercise: { exerciseId: 'leg-curl' } })
    // Other equipment in the name keeps the match but asks: the weights of a dumbbell and a barbell press differ.
    for (const line of ['Incline Smith Press 4x8', 'Wyciskanie na skosie hantle 3x10', 'Bench Press (Dumbbell) 3x10']) expect(one(line).check).toBe(line)
    expect(one('Dumbbell Bench Press 3x10').check).toBeNull()
    expect(one('Pull-up negative 3x5').match).toMatchObject({ status: 'matched', variant: 'negative', exercise: { exerciseId: 'pull-up' } })
  })

  it('does not swap an exercise for another one that shares its first words', () => {
    expect(matchedId('Squat hack 3x8')).toBe('hack-squat')
    expect(matchedId('Deadlift sumo 3x5')).toBe('sumo-deadlift')
    expect(matchedId('Bench press close grip 3x8')).toBe('close-grip-bench')
    expect(matchedId('Leg press calf raise 3x15')).toBe('unknown')
    expect(matchedId('Bench dip 3x12')).toBe('unknown')
    expect(matchedId('Squat sumo 3x8')).toBe('unknown')
    expect(matchedId('Smith machine squat 3x8')).toBe('unknown')
  })

  it('never picks an exercise for a muscle name, but suggests the likely ones first', () => {
    expect(matchExerciseName('Biceps')).toMatchObject({ status: 'generic', suggestions: expect.arrayContaining([expect.objectContaining({ exerciseId: 'db-curl' })]) })
    expect(matchExerciseName('Przywodziciele')).toMatchObject({ status: 'generic', suggestions: [expect.objectContaining({ exerciseId: 'hip-adduction' })] })
    expect(matchExerciseName('Odwodziciele')).toMatchObject({ status: 'generic' })
    expect((matchExerciseName('Odwodziciele') as { suggestions: { exerciseId: string }[] }).suggestions[0]?.exerciseId).toBe('hip-abduction')
    expect(matchExerciseName('Biceps (hantle)').status).toBe('generic')
    expect(matchExerciseName('Wiosłowanie').status).toBe('unknown')
  })

  it('knows Polish calf raises and offers the named muscle for a machine nobody else has', () => {
    const suggested = (name: string) => (matchExerciseName(name) as { suggestions: { exerciseId: string }[] }).suggestions.map(({ exerciseId }) => exerciseId)
    expect(matchedId('Łydki stojąc 4x15')).toBe('calf-raise')
    expect(matchedId('Łydki siedząc 4x15')).toBe('seated-calf-raise')
    expect(suggested('Łydki na suwnicy')).toEqual(['calf-raise', 'seated-calf-raise'])
    const chest = suggested('maszyna przy oknie na klatę')
    expect(chest.slice(0, 2)).toEqual(['chest-press', 'pec-deck'])
    expect(chest).not.toContain('hip-adduction')
  })

  it('suggests whole-word matches before names that only contain the word', () => {
    const row = (matchExerciseName('Row') as { suggestions: { exerciseId: string }[] }).suggestions.map(({ exerciseId }) => exerciseId)
    expect(row).toContain('barbell-row')
    expect(row).not.toContain('stationary-bike')
    expect(matchedId('Rower 3x10')).toBe('stationary-bike')
  })

  it('prefers the user\'s own exercise of that name', () => {
    const own = { exerciseId: 'u1', exerciseSource: 'user' as const, name: 'Biceps' }
    expect(matchExerciseName('biceps', [own])).toMatchObject({ status: 'matched', exercise: { exerciseId: 'u1', exerciseSource: 'user' } })
  })
})

describe('the Notion corpus', () => {
  const entries = fixture as unknown as { type: string; line: string; sets: [number, number][] }[]

  it('reads every line as an exercise with the logged sets, or flags it; none disappears', () => {
    const outcomes = entries.map((entry) => {
      const plan = parsePlanText(`${entry.type}\n${entry.line}`)
      const exercise = plan.days[0]?.exercises[0]
      if (!exercise) {
        expect(plan.skipped).toContainEqual(expect.objectContaining({ line: 2, reason: 'outOfRange' }))
        return 'skipped'
      }
      expect(exercise.sets).toBe(entry.sets.length)
      expect(entry.sets.map(([reps]) => reps)).toContain(exercise.targetReps)
      expect(entry.sets.map(([, weight]) => weight)).toContain(exercise.targetWeight)
      return exercise.match.status
    })
    const count = (status: string) => outcomes.filter((outcome) => outcome === status).length
    expect(count('skipped')).toBe(1)
    expect(count('matched')).toBeGreaterThanOrEqual(158)
    expect(count('generic') + count('unknown') + count('matched') + count('skipped')).toBe(entries.length)
  })
})

describe('the foreign plans corpus', () => {
  type Line = { line: string; kind: string; exercise?: string; day?: string | null; sets?: number; reps?: number; weight?: number; unit?: string | null }
  type Case = { id: string; units: 'kg' | 'lbs'; text: string; lines: Line[] }
  const corpus = foreignPlans as unknown as { dev: Case[]; holdout: Case[]; tables: Case[] }

  // A row is silently wrong when it looks settled (matched, no check, no duplicate) but its exercise or numbers differ from the label.
  it('asks about every row it cannot read; the rows it gets wrong without asking are only the known ones', () => {
    const silent: string[] = []
    const lost: string[] = []
    for (const plan of [...corpus.dev, ...corpus.holdout, ...corpus.tables]) {
      const parsed = parsePlanText(plan.text, [], plan.units)
      const rows = parsed.days.flatMap((day) => day.exercises)
      const numbers = plan.text.replace(/\r/g, '').split('\n')
      let cursor = 0
      const located = plan.lines.map((line) => { cursor = numbers.indexOf(line.line, cursor) + 1; return { ...line, no: cursor } })
      const groups: (typeof located)[] = []
      for (const line of located.filter((entry) => entry.kind === 'exercise')) {
        const last = groups.at(-1)?.at(-1)
        if (last && last.exercise === line.exercise && !['custom', 'generic'].includes(line.exercise!) && last.no === line.no - 1) groups.at(-1)!.push(line)
        else groups.push([line])
      }
      const kg = (line: Line) => ((line.unit ?? plan.units) === 'lbs' ? line.weight! * 0.45359237 : line.weight!)
      for (const group of groups) {
        const row = rows.find((candidate) => group.some((line) => line.no === candidate.line))
        if (!row && !parsed.skipped.some((entry) => group.some((line) => line.no === entry.line))) lost.push(`${plan.id}: ${group[0]!.line}`)
        if (!row || row.check || row.duplicate || row.match.status !== 'matched') continue
        const main = [...group].sort((a, b) => b.sets! - a.sets! || kg(b) - kg(a))[0]!
        const day = parsed.days.find((candidate) => candidate.exercises.includes(row))!.name
        const right = row.match.exercise.name === group[0]!.exercise && row.sets === group.reduce((sum, line) => sum + line.sets!, 0)
          && row.targetReps === main.reps && Math.abs(row.targetWeight - kg(main)) < 0.06 && (!group[0]!.day || day.toLowerCase().includes(group[0]!.day.toLowerCase()))
        if (!right) silent.push(`${plan.id}: ${group[0]!.line}`)
      }
    }
    expect(silent).toEqual([
      'notation-zoo-lbs: Hammer curls 3x12 2x30',
      '531-week3-kg: Squat: 105kg x5, 120kg x3, 135kg x1+',
      '531-week3-kg: Bench: 70kg x5, 80kg x3, 90kg x1+',
      'strong-style-export: Lateral Raise (Dumbbell)',
    ])
    expect(lost).toEqual([])
  })
})

describe('planToText', () => {
  const plan: PlanTextInput = {
    name: 'Upper / Lower',
    days: [
      { name: 'Upper', exercises: [
        { name: 'Bench Press', sets: 4, targetReps: 8, targetWeight: 57.5 },
        { name: 'Lateral Raise', sets: 3, targetReps: 12, targetWeight: 0 },
        { name: 'Dumbbell Curl', sets: 3, targetReps: 10, targetWeight: 12.25 },
      ] },
      { name: 'Lower', exercises: [
        { name: 'Squat', sets: 4, targetReps: 8, targetWeight: 102.06 },
        { name: 'Hip Adduction', sets: 3, targetReps: 0, targetWeight: 59 },
      ] },
    ],
  }
  const back = (input: PlanTextInput) => {
    const resolved = resolvedPlan(parsePlanText(planToText(input)))!
    return { name: resolved.name, days: resolved.days.map((day) => ({ name: day.name, exercises: day.exercises.map(({ name, sets, targetReps, targetWeight }) => ({ name, sets, targetReps, targetWeight })) })) }
  }

  it('writes one day per block and reads back into the same plan', () => {
    expect(planToText(plan)).toBe('Upper / Lower\n\nUpper\nBench Press 4x8 @57.5 kg\nLateral Raise 3x12\nDumbbell Curl 3x10 @12.25 kg\n\nLower\nSquat 4x8 @102.06 kg\nHip Adduction 3x0 @59 kg')
    expect(back(plan)).toEqual(plan)
  })

  it('writes pounds for a pounds user, and the text reads back to the same displayed weight', () => {
    const text = planToText(plan, 'lbs')
    expect(text).toContain('Bench Press 4x8 @126.8 lbs\nLateral Raise 3x12\nDumbbell Curl 3x10 @27 lbs')
    expect(planToText(resolvedPlan(parsePlanText(text))!, 'lbs')).toBe(text)
  })

  it('round-trips random plans over the whole catalogue', () => {
    let seed = 7
    const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max }
    for (let run = 0; run < 200; run++) {
      const pool = [...exercises]
      const input: PlanTextInput = {
        name: `Plan ${run}`,
        days: Array.from({ length: 1 + random(6) }, (_, day) => ({
          name: ['Push', 'Pull', 'Legs', 'Day A', 'Full body', 'Upper'][day]!,
          exercises: Array.from({ length: 1 + random(8) }, () => {
            const exercise = pool.splice(random(pool.length), 1)[0]!
            return { name: exercise.name, sets: 1 + random(20), targetReps: random(30), targetWeight: random(4) ? random(4000) / 4 : 0 }
          }),
        })),
      }
      expect(back(input)).toEqual(input)
    }
  })
})

describe('catalogue', () => {
  it('has unique ids, names and aliases, complete metadata, and no muscle name as an alias', () => {
    const ids = exercises.map((exercise) => exercise.id)
    expect(new Set(ids).size).toBe(ids.length)
    const names = exercises.flatMap((exercise) => [exercise.name, ...(exercise.aliases ?? [])].map(normalizeExerciseName))
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([])
    for (const exercise of exercises) {
      expect(exercise.category && exercise.equipment && exercise.aliases?.length).toBeTruthy()
      if (exercise.category !== 'cardio') expect(exercise.muscles.length).toBeGreaterThan(0)
      for (const alias of exercise.aliases ?? []) expect(matchExerciseName(alias).status).toBe('matched')
    }
  })

  it('keeps every id the app already stores', () => {
    const existing = ['bench-press', 'incline-bench', 'db-fly', 'cable-crossover', 'push-up', 'deadlift', 'pull-up', 'barbell-row', 'lat-pulldown',
      'seated-cable-row', 'db-row', 'squat', 'romanian-dl', 'leg-press', 'leg-curl', 'leg-extension', 'lunge', 'calf-raise', 'ohp',
      'db-lateral-raise', 'face-pull', 'db-shoulder-press', 'front-raise', 'barbell-curl', 'db-curl', 'hammer-curl', 'tricep-pushdown',
      'skull-crusher', 'overhead-tri-ext', 'plank', 'crunch', 'hanging-leg-raise', 'ab-wheel', 'treadmill', 'rowing-machine', 'jump-rope']
    expect(exercises.map((exercise) => exercise.id)).toEqual(expect.arrayContaining(existing))
  })

  it('finds an exercise by a Polish name in search', () => {
    expect(searchExercises('przysiad').map((exercise) => exercise.id)).toContain('squat')
    expect(searchExercises('push-up').map((exercise) => exercise.id)).toContain('push-up')
    const curls = searchExercises('biceps curl').map((exercise) => exercise.id)
    expect(curls).toContain('barbell-curl')
    expect(curls.every((id) => exercises.find((exercise) => exercise.id === id)!.muscles.includes('biceps'))).toBe(true)
    expect(searchExercises('curl', 'arms').length).toBeGreaterThan(0)
    // Exercises named by every word come first; muscles, category and equipment only complete a query.
    const shoulder = searchExercises('shoulder press').map((exercise) => exercise.name)
    expect(shoulder.slice(0, 2).every((name) => /shoulder press/i.test(name))).toBe(true)
    expect(searchExercises('tricep')[0]!.name).toMatch(/tricep/i)
    expect(searchExercises('barbell squat').map((exercise) => exercise.id)).toContain('squat')
    const matches = createExerciseMatcher('жим')
    expect(matches({ name: 'Жим лёжа' })).toBe(true)
    expect(matches({ name: 'Plank' })).toBe(false)
    const curlsOnly = createExerciseMatcher('curl')
    expect(curlsOnly({ name: 'A', aliases: ['Curl'] })).toBe(true)
    expect(curlsOnly({ name: 'A' })).toBe(false)
    expect(curlsOnly({ name: 'A', category: 'curl' })).toBe(true)
    // A main muscle ranks above a secondary one; "abs" is the core.
    const shoulders = searchExercises('shoulders')
    expect(shoulders[0]!.muscles[0]).toBe('shoulders')
    expect(searchExercises('glute')[0]!.muscles[0]).toBe('glutes')
    expect(searchExercises('abs').map((exercise) => exercise.category)).toContain('core')
  })
})

describe('starter plan', () => {
  it('parses fully into two days without weights', () => {
    const plan = resolvedPlan(parsePlanText(STARTER_PLAN_TEXT))!
    expect(plan.name).toBe('Full body A/B')
    expect(plan.days.map((day) => [day.name, day.exercises.map((exercise) => exercise.exerciseId)])).toEqual([
      ['Day A', ['squat', 'bench-press', 'barbell-row', 'db-lateral-raise', 'hanging-leg-raise']],
      ['Day B', ['romanian-dl', 'ohp', 'lat-pulldown', 'leg-curl', 'db-curl']],
    ])
    expect(plan.days.flatMap((day) => day.exercises).every((exercise) => exercise.targetWeight === 0)).toBe(true)
  })
})
