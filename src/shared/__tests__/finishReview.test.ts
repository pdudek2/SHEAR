import { describe, expect, it } from 'vitest'
import { finishReview, finishSnapshot } from '../finishReview'

const row = { exerciseId: 'curl', exerciseSource: 'user' as const, name: 'Cable curl', sets: [
  { weight: '12.5', reps: '6', done: true },
  { weight: '80', reps: '10', done: false },
] }
const empty = { ...row, sets: [row.sets[1]] }
const session = { sessionId: 'session', label: 'Pull', startedAt: 1000, exercises: [empty, row, row] }

describe('Finish', () => {
  it('uses the same logged rows and current total in the review and the pending result', () => {
    const review = finishReview(session)
    const preview = finishSnapshot(session, 4000)!
    expect(review.rows.map(x => x.index)).toEqual([1, 2])
    expect(review.total).toBe(5)
    expect(preview.sessionSetCount).toBe(review.total)
    expect(preview.exercises).toHaveLength(2)
    expect(preview.exercises[0]).toMatchObject({ exerciseSource: 'user', sets: [{ weight: 12.5, reps: 6 }] })
    expect(preview.exercises.flatMap(x => x.sets)).toHaveLength(review.logged)
    expect(preview.finishedAt).toBe(4000)
  })

  it('cannot turn untouched prefilled values into a pending result', () => {
    expect(finishSnapshot({ ...session, exercises: [empty] }, 4000)).toBeNull()
  })
})
