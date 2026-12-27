import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { auth } = vi.hoisted(() => ({
  auth: {
    currentUser: null as { uid: string; getIdToken: () => Promise<string> } | null,
  },
}))

vi.mock('../firebase', () => ({ db: {}, auth }))
vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(),
  collection: vi.fn(),
  runTransaction: vi.fn(),
  doc: vi.fn(),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn(),
  updateDoc: vi.fn(async () => undefined),
  deleteField: vi.fn(),
  where: vi.fn(),
}))

import {
  buildActiveWorkoutFromTemplate,
  createTemplate,
  deleteTemplate,
  getTemplate,
  templateExerciseKey,
  updateTemplate,
  type WorkoutTemplate,
} from '../templateService'
import { templateFingerprint, type EditableTemplate } from '../../shared/templateFingerprint'
import { useProfileStore } from '../../store/profileStore'
import { runTransaction, updateDoc } from 'firebase/firestore'

function template(overrides: Partial<WorkoutTemplate> = {}): WorkoutTemplate {
  return {
    id: 'template-1',
    userId: 'user-1',
    name: 'Upper',
    createdAt: 1,
    updatedAt: 2,
    days: [{
      name: 'Day 1',
      exercises: [{
        exerciseId: 'incline-bench-press',
        exerciseSource: 'global',
        name: 'Incline Bench Press',
        sets: 3,
        targetReps: 8,
        targetWeight: 0,
      }],
    }],
    ...overrides,
  }
}

describe('buildActiveWorkoutFromTemplate', () => {
  it('starts from the recent weight with the plan’s target reps', () => {
    const workout = buildActiveWorkoutFromTemplate(
      template(),
      0,
      new Map([
        [templateExerciseKey('incline-bench-press', 'global'), {
          bestSetWeight: 42.5,
          bestSetReps: 6,
        }],
      ]),
    )

    expect(workout.exercises[0].sets).toEqual([
      { weight: '42.5', reps: '8', done: false },
      { weight: '42.5', reps: '8', done: false },
      { weight: '42.5', reps: '8', done: false },
    ])
  })

  it('falls back to template targets when there is no recent history', () => {
    const workout = buildActiveWorkoutFromTemplate(template({
      days: [{
        name: 'Day 1',
        exercises: [{
          exerciseId: 'squat',
          exerciseSource: 'global',
          name: 'Squat',
          sets: 2,
          targetReps: 5,
          targetWeight: 100,
        }],
      }],
    }))

    expect(workout.sessionId).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/)

    expect(workout.exercises[0].sets).toEqual([
      { weight: '100', reps: '5', done: false },
      { weight: '100', reps: '5', done: false },
    ])
  })

  it('launches the ordered list: today\'s sets, weights and groups, without dropped exercises, and the record', () => {
    const exercise = (exerciseId: string, sets: number) => ({ exerciseId, exerciseSource: 'global' as const, name: exerciseId, sets, targetReps: 8, targetWeight: 40 })
    const plan = template({ days: [{ name: 'Upper', exercises: [exercise('bench', 4), exercise('row', 3), exercise('curl', 3), exercise('pushdown', 3)] }] })
    const compression = { v: 1 as const, budgetMin: 30, mode: 'compressed' as const, shortRest: true, estimateMin: 27.5, fullEstimateMin: 40, factor: 1.2, samples: 0, calibration: 'none' as const, readiness: null, exercises: [] }
    const workout = buildActiveWorkoutFromTemplate(plan, 0, new Map(), {
      items: [{ dayExerciseIndex: 0, sets: 2, weight: 80, reps: 8 }, { dayExerciseIndex: 3, sets: 2, weight: 25, reps: 12, group: 'g1' }, { dayExerciseIndex: 2, sets: 2, weight: 12, reps: 10, group: 'g1' }],
      compression,
      proposals: [{ budgetMin: 30, mode: 'compressed' }],
    })

    expect(workout.exercises.map((entry) => [entry.exerciseId, entry.sets.length, entry.sets[0]!.weight, entry.group ?? null])).toEqual([
      ['bench', 2, '80', null], ['pushdown', 2, '25', 'g1'], ['curl', 2, '12', 'g1'],
    ])
    expect(workout).toMatchObject({ compression, proposals: [{ budgetMin: 30, mode: 'compressed' }] })
    expect(() => buildActiveWorkoutFromTemplate(plan, 0, new Map(), { items: [{ dayExerciseIndex: 1, sets: 4, weight: 0, reps: 8 }] })).toThrow('Invalid recommendation.')
  })
})

describe('template reads', () => {
  beforeEach(() => {
    auth.currentUser = { uid: 'user-1', getIdToken: async () => 'token' }
  })
  afterEach(() => { auth.currentUser = null })

  it('reads a lbs target stored in kg back without rounding it to 0.1 kg, with the raw edit baseline', async () => {
    const stored = { userId: 'user-1', name: 'Plan', createdAt: 1, updatedAt: 2, days: [{ name: 'Day 1', exercises: [
      { exerciseId: 'deadlift', exerciseSource: 'global', name: 'Deadlift', sets: 3, targetReps: 5, targetWeight: 61.2349 },
    ] }] }
    const firestore = await import('firebase/firestore')
    vi.mocked(firestore.getDoc).mockResolvedValue({ exists: () => true, id: 'plan-1', data: () => stored, metadata: { fromCache: false } } as never)

    const template = await getTemplate('plan-1')

    expect(template?.days[0].exercises[0].targetWeight).toBe(61.2349)
    expect(template?.editBaseline).toBe(templateFingerprint(stored as EditableTemplate))

    auth.currentUser = { uid: 'user-2', getIdToken: async () => 'other' }
    await expect(getTemplate('plan-1')).rejects.toThrow()
  })

  it('does not deliver an earlier read after signing out or switching accounts', async () => {
    const firestore = await import('firebase/firestore')
    const data = template()
    vi.mocked(firestore.getDoc).mockResolvedValue({ exists: () => true, id: data.id, data: () => data } as never)
    const pending = getTemplate(data.id)
    auth.currentUser = null
    await expect(pending).rejects.toThrow()
    await expect(getTemplate(data.id)).rejects.toThrow()
  })
})

describe('template deletion', () => {
  it('keeps a concurrent edit until the user confirms the new version', async () => {
    const target = template()
    const changed = template()
    changed.days[0].exercises[0].targetWeight = 55
    let stored: WorkoutTemplate | null = changed
    vi.mocked(runTransaction).mockImplementation(async (_, run) => run({
      get: async () => ({ exists: () => stored !== null, data: () => stored }),
      delete: () => { stored = null },
    } as never))

    const latest = await deleteTemplate(target)
    expect(stored).toEqual(changed)
    expect(latest?.days[0].exercises[0].targetWeight).toBe(55)
    expect(await deleteTemplate(latest!)).toBeNull()
    expect(stored).toBeNull()
    expect(await deleteTemplate(target)).toBeNull()
  })
})

describe('template saves', () => {
  beforeEach(() => {
    auth.currentUser = {
      uid: 'user-1',
      getIdToken: vi.fn().mockResolvedValue('id-token'),
    }
  })

  afterEach(() => {
    auth.currentUser = null
    vi.unstubAllGlobals()
  })

  it('creates through the authenticated endpoint and preserves the multi-day response', async () => {
    const input = {
      name: 'Three day plan',
      days: [
        template().days[0],
        { name: 'Lower', exercises: [] },
        { name: 'Rest', exercises: [] },
      ],
    }
    const saved = { id: 'template-2', userId: 'user-1', createdAt: 10, updatedAt: 10, ...input }
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ template: saved }),
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(createTemplate('user-1', input)).resolves.toEqual({ ...saved, days: saved.days.map((day, index) => ({ ...day, id: `d${index}` })) })
    expect(fetchMock).toHaveBeenCalledWith('/api/save-template', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer id-token' }),
      body: JSON.stringify(input),
    }))
  })

  it('makes every confirmed new plan the active one, never one whose save was not confirmed', async () => {
    useProfileStore.setState({ profileUid: 'user-1', status: 'ready', profile: { displayName: 'P', weeklyGoal: 3, primaryGoal: 'strength', units: 'kg', createdAt: 1 } })
    vi.mocked(updateDoc).mockClear()
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('answer lost'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ template: template({ id: 'first' }) }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ template: template({ id: 'second' }) }) })
    vi.stubGlobal('fetch', fetchMock)

    await expect(createTemplate('user-1', { name: 'Plan', days: template().days })).rejects.toThrow()
    expect(useProfileStore.getState().profile?.activePlan).toBeUndefined()
    await createTemplate('user-1', { name: 'Plan', days: template().days })
    await createTemplate('user-1', { name: 'Plan', days: template().days })

    expect(useProfileStore.getState().profile?.activePlan).toMatchObject({ templateId: 'second', dayId: null })
    expect(vi.mocked(updateDoc).mock.calls.map((call) => (call[1] as unknown as { activePlan: { templateId: string } }).activePlan.templateId)).toEqual(['first', 'second'])
  })

  it('updates through the endpoint with the template id', async () => {
    const saved = template()
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ template: saved }),
    })
    vi.stubGlobal('fetch', fetchMock)

    await updateTemplate(saved.id, { name: saved.name, days: saved.days })
    expect(fetchMock).toHaveBeenCalledWith('/api/save-template', expect.objectContaining({
      body: JSON.stringify({ id: saved.id, name: saved.name, days: saved.days }),
    }))
  })

  it('sends the edit guard so a plan changed elsewhere is not overwritten', async () => {
    const saved = template()
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ template: saved }) })
    vi.stubGlobal('fetch', fetchMock)

    await updateTemplate(saved.id, { name: saved.name, days: saved.days }, { operationId: 'operation-1', baseline: 'fingerprint' })
    await createTemplate('user-1', { name: saved.name, days: saved.days }, 'operation-2')

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ id: saved.id, operationId: 'operation-1', baseline: 'fingerprint' })
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ operationId: 'operation-2' })
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).not.toHaveProperty('baseline')
  })

  it('does not send a request when token acquisition fails', async () => {
    auth.currentUser!.getIdToken = vi.fn().mockRejectedValue(new Error('token unavailable'))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(createTemplate('user-1', { name: 'Plan', days: template().days }))
      .rejects.toThrow('token unavailable')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not send a request after the account changes while obtaining a token', async () => {
    auth.currentUser!.getIdToken = async () => {
      auth.currentUser = { uid: 'user-2', getIdToken: async () => 'token-2' }
      return 'token-1'
    }
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(createTemplate('user-1', { name: 'Plan', days: template().days }))
      .rejects.toThrow('The user account has changed.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('surfaces a server rejection instead of returning a saved template', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: 'Invalid template sets.' }),
    }))

    await expect(createTemplate('user-1', { name: 'Plan', days: template().days }))
      .rejects.toThrow('Invalid template sets.')
  })
})
