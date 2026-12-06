import { readFileSync } from 'node:fs'

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActiveWorkout } from '../../src/store/workoutStore'
import type { UserExerciseInput } from '../../src/lib/userExercisesService'

const PROJECT_ID = 'demo-ironlog-rules'

let testEnv: RulesTestEnvironment

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  })
})

beforeEach(async () => {
  await testEnv.clearFirestore()
})

afterAll(async () => {
  await testEnv.cleanup()
})

describe('workouts rules', () => {
  it('rejects client creation while preserving owner read access to server-created history', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()

    await assertFails(setDoc(doc(db, 'workouts', 'workout-valid'), validWorkout('alice')))

    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'workouts', 'workout-history'), validWorkout('alice'))
    })

    await assertSucceeds(getDoc(doc(db, 'workouts', 'workout-history')))
  })
})

describe('server-written collections', () => {
  it.each(['records', 'exerciseSessions', 'chatMessages'])(
    '%s: the owner can read, nobody else can, and no client can write', async (collectionName) => {
      const alice = testEnv.authenticatedContext('alice').firestore()
      const bob = testEnv.authenticatedContext('bob').firestore()
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), collectionName, 'doc-1'), { userId: 'alice', value: 1 })
      })

      await assertSucceeds(getDoc(doc(alice, collectionName, 'doc-1')))
      await assertSucceeds(getDocs(query(collection(alice, collectionName), where('userId', '==', 'alice'))))
      await assertFails(getDoc(doc(bob, collectionName, 'doc-1')))
      await assertFails(setDoc(doc(alice, collectionName, 'doc-2'), { userId: 'alice', value: 2 }))
      await assertFails(updateDoc(doc(alice, collectionName, 'doc-1'), { value: 3 }))
      await assertFails(deleteDoc(doc(alice, collectionName, 'doc-1')))
    })

  it('keeps AI usage counters invisible and the exercise catalogue read-only', async () => {
    const alice = testEnv.authenticatedContext('alice').firestore()
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'dailyAiUsage', 'alice_2026-10-20'), { userId: 'alice', count: 1 })
      await setDoc(doc(context.firestore(), 'exercises', 'bench-press'), { name: 'Bench Press' })
    })

    await assertFails(getDoc(doc(alice, 'dailyAiUsage', 'alice_2026-10-20')))
    await assertFails(setDoc(doc(alice, 'dailyAiUsage', 'alice_2026-10-21'), { userId: 'alice', count: 1 }))
    await assertSucceeds(getDoc(doc(alice, 'exercises', 'bench-press')))
    await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'exercises', 'bench-press')))
    await assertFails(setDoc(doc(alice, 'exercises', 'squat'), { name: 'Squat' }))
  })
})

describe('reading a deleted document', () => {
  it('reports absence to a signed-in client without exposing documents of another account', async () => {
    const alice = testEnv.authenticatedContext('alice').firestore()
    const bob = testEnv.authenticatedContext('bob').firestore()
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'workouts', 'alice-workout'), validWorkout('alice'))
      await setDoc(doc(context.firestore(), 'templates', 'alice-template'), { userId: 'alice', name: 'Push', days: [] })
    })

    for (const collectionName of ['workouts', 'templates', 'userExercises']) {
      const missing = await assertSucceeds(getDoc(doc(alice, collectionName, 'deleted-id')))
      expect(missing.exists()).toBe(false)
      await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), collectionName, 'deleted-id')))
    }
    await assertFails(getDoc(doc(bob, 'workouts', 'alice-workout')))
    await assertFails(getDoc(doc(bob, 'templates', 'alice-template')))
    await assertFails(getDocs(collection(bob, 'workouts')))
  })
})

describe('templates rules', () => {
  it('denies direct writes while preserving owner read and delete', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore()
    const bobDb = testEnv.authenticatedContext('bob').firestore()
    const anonymousDb = testEnv.unauthenticatedContext().firestore()

    await assertFails(setDoc(doc(aliceDb, 'templates', 'direct-create'), validTemplate('alice')))
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'templates', 'server-created'), validTemplate('alice'))
    })

    await assertFails(setDoc(doc(aliceDb, 'templates', 'server-created'), {
      ...validTemplate('alice'),
      name: 'Direct update',
    }))
    await assertSucceeds(getDoc(doc(aliceDb, 'templates', 'server-created')))
    await assertFails(getDoc(doc(bobDb, 'templates', 'server-created')))
    await assertFails(getDoc(doc(anonymousDb, 'templates', 'server-created')))
    await assertFails(deleteDoc(doc(bobDb, 'templates', 'server-created')))
    await assertSucceeds(deleteDoc(doc(aliceDb, 'templates', 'server-created')))
  })

  it('keeps native save receipts server-only', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore()
    const bobDb = testEnv.authenticatedContext('bob').firestore()
    const receipt = { userId: 'alice', requestHash: 'hash', template: validTemplate('alice') }
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'templateSaveOperations', 'alice_operation'), receipt)
    })
    await assertFails(getDoc(doc(aliceDb, 'templateSaveOperations', 'alice_operation')))
    await assertFails(getDoc(doc(bobDb, 'templateSaveOperations', 'alice_operation')))
    await assertFails(setDoc(doc(aliceDb, 'templateSaveOperations', 'alice_fake'), receipt))
    await assertFails(deleteDoc(doc(aliceDb, 'templateSaveOperations', 'alice_operation')))
  })
})

describe('historical workout mutation receipts', () => {
  it('denies all client receipt access, including the owner', async () => {
    const receipt = { userId: 'alice', workoutId: 'w', action: 'delete', projectionRevision: 2 }
    await testEnv.withSecurityRulesDisabled(async context => { await setDoc(doc(context.firestore(), 'workoutMutationOperations', 'alice_operation'), receipt) })
    for (const uid of ['alice', 'bob']) {
      const db = testEnv.authenticatedContext(uid).firestore()
      await assertFails(getDoc(doc(db, 'workoutMutationOperations', 'alice_operation')))
      await assertFails(setDoc(doc(db, 'workoutMutationOperations', `${uid}_fake`), receipt))
      await assertFails(updateDoc(doc(db, 'workoutMutationOperations', 'alice_operation'), { projectionRevision: 99 }))
      await assertFails(deleteDoc(doc(db, 'workoutMutationOperations', 'alice_operation')))
    }
  })
})

describe('exercise creation receipts', () => {
  it('rejects owner and foreign reads, creation, modification and deletion', async () => {
    const receipt = { userId: 'alice', operationId: 'operation-one', exerciseId: 'custom-one', requestHash: 'hash' }
    await testEnv.withSecurityRulesDisabled(async context => { await setDoc(doc(context.firestore(), 'exerciseCreateOperations', 'alice_operation'), receipt) })
    for (const uid of ['alice', 'bob']) {
      const db = testEnv.authenticatedContext(uid).firestore()
      await assertFails(getDoc(doc(db, 'exerciseCreateOperations', 'alice_operation')))
      await assertFails(setDoc(doc(db, 'exerciseCreateOperations', `${uid}_fake`), receipt))
      await assertFails(updateDoc(doc(db, 'exerciseCreateOperations', 'alice_operation'), { requestHash: 'altered' }))
      await assertFails(deleteDoc(doc(db, 'exerciseCreateOperations', 'alice_operation')))
    }
  })
})

describe('userExercises rules', () => {
  it('requires an atomic name claim and rejects invalid taxonomy values', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()

    await assertFails(setDoc(doc(db, 'userExercises', 'custom-without-claim'), validUserExercise('alice')))
    await assertFails(setDoc(doc(db, 'userExercises', 'custom-with-fake-claim'), {
      ...validUserExercise('alice'),
      nameClaimId: `alice_${'0'.repeat(64)}`,
    }))
    await assertFails(setDoc(doc(db, 'userExercises', 'custom-invalid'), {
      ...validUserExercise('alice'),
      category: 'everything',
    }))
  })

  it('creates at most one exercise when two clients submit the same name', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const { createUserExercise } = await loadUserExerciseService(db)
    const input: UserExerciseInput = {
      name: 'Concurrent Curl',
      category: 'arms',
      equipment: 'dumbbell',
      muscles: ['biceps'],
    }

    const results = await Promise.allSettled([
      createUserExercise('alice', input),
      createUserExercise('alice', input),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    const rejected = results.find(result => result.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toBeInstanceOf(Error)
    expect(rejected.reason.message).toContain(input.name)

    const stored = await getDocs(query(
      collection(db, 'userExercises'),
      where('userId', '==', 'alice'),
      where('name', '==', input.name),
    ))
    expect(stored.size).toBe(1)
  })

  it('allows at most one exercise to claim a name during concurrent renames', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const { createUserExercise, updateUserExercise } = await loadUserExerciseService(db)
    const first = await createUserExercise('alice', {
      name: 'First Curl',
      category: 'arms',
      equipment: 'dumbbell',
      muscles: ['biceps'],
    })
    const second = await createUserExercise('alice', {
      name: 'Second Curl',
      category: 'arms',
      equipment: 'dumbbell',
      muscles: ['biceps'],
    })
    const renamed: UserExerciseInput = {
      name: 'Shared Curl',
      category: 'arms',
      equipment: 'dumbbell',
      muscles: ['biceps'],
    }

    const results = await Promise.allSettled([
      updateUserExercise(first.id, renamed),
      updateUserExercise(second.id, renamed),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    const stored = await getDocs(query(
      collection(db, 'userExercises'),
      where('userId', '==', 'alice'),
      where('name', '==', renamed.name),
    ))
    expect(stored.size).toBe(1)
  })

  it('adopts a legacy exercise without changing its document id', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'userExercises', 'legacy-id'),
        validUserExercise('alice'),
      )
    })
    const { updateUserExercise } = await loadUserExerciseService(db)

    await updateUserExercise('legacy-id', {
      name: 'Renamed Legacy Lift',
      category: 'back',
      equipment: 'barbell',
      muscles: ['back'],
    })

    const stored = await getDoc(doc(db, 'userExercises', 'legacy-id'))
    expect(stored.exists()).toBe(true)
    expect(stored.data()).toMatchObject({
      name: 'Renamed Legacy Lift',
      nameClaimId: expect.stringMatching(/^alice_[0-9a-f]{64}$/),
    })
  })

  it('releases the name claim when an exercise is deleted', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const { createUserExercise, deleteUserExercise } = await loadUserExerciseService(db)
    const input: UserExerciseInput = {
      name: 'Reusable Curl',
      category: 'arms',
      equipment: 'dumbbell',
      muscles: ['biceps'],
    }

    const created = await createUserExercise('alice', input)
    await deleteUserExercise(created.id)

    await expect(createUserExercise('alice', input)).resolves.toMatchObject({
      name: input.name,
    })
  })

  it('rejects deleting a name claim while its exercise still uses it', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const { createUserExercise } = await loadUserExerciseService(db)
    const created = await createUserExercise('alice', {
      name: 'Protected Curl',
      category: 'arms',
      equipment: 'dumbbell',
      muscles: ['biceps'],
    })
    const stored = await getDoc(doc(db, 'userExercises', created.id))
    const claimId = stored.data()?.nameClaimId as string

    await assertFails(deleteDoc(doc(db, 'userExerciseNames', claimId)))
  })

  it('rejects atomically repointing an existing name claim to another exercise', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const { createUserExercise } = await loadUserExerciseService(db)
    const first = await createUserExercise('alice', {
      name: 'Claimed Curl',
      category: 'arms',
      equipment: 'dumbbell',
      muscles: ['biceps'],
    })
    const second = await createUserExercise('alice', {
      name: 'Other Curl',
      category: 'arms',
      equipment: 'dumbbell',
      muscles: ['biceps'],
    })
    const firstStored = await getDoc(doc(db, 'userExercises', first.id))
    const firstClaimId = firstStored.data()?.nameClaimId as string

    await assertFails(runTransaction(db, async (transaction) => {
      transaction.update(doc(db, 'userExercises', second.id), {
        name: first.name,
        nameClaimId: firstClaimId,
      })
      transaction.set(doc(db, 'userExerciseNames', firstClaimId), {
        userId: 'alice',
        exerciseId: second.id,
        name: first.name,
      })
    }))
  })
})

describe('readiness rules', () => {
  it('allows today-style readiness entries and rejects out-of-range scores', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()

    await assertSucceeds(setDoc(doc(db, 'readiness', 'alice_2026-05-18'), validReadiness('alice')))
    await assertFails(setDoc(doc(db, 'readiness', 'alice_2026-05-19'), {
      ...validReadiness('alice'),
      date: '2026-05-19',
      sleep: 9,
    }))
  })
})

describe('activeSessions rules', () => {
  it('rejects a stale second client save and preserves the newer edit', async () => {
    const clientA = testEnv.authenticatedContext('alice').firestore()
    const clientB = testEnv.authenticatedContext('alice').firestore()
    const activeRef = doc(clientA, 'activeSessions', 'alice')
    const startedAt = Date.now() - 1_000
    await assertSucceeds(setDoc(activeRef, {
      ...validActiveSession('alice'),
      startedAt,
      updatedAt: startedAt,
    }))
    const serviceA = await loadActiveSessionService(clientA)
    const serviceB = await loadActiveSessionService(clientB)

    await expect(serviceA.saveActiveSession(
      'alice',
      activeWorkout('82.5', startedAt),
      'revision-1',
    )).resolves.toMatchObject({ sessionRevision: expect.any(String) })
    await expect(serviceB.saveActiveSession(
      'alice',
      activeWorkout('80', startedAt),
      'revision-1',
    )).rejects.toMatchObject({ name: 'ActiveSessionConflictError' })

    const stored = await assertSucceeds(getDoc(activeRef))
    expect(stored.data()?.exercises[0].sets[0].weight).toBe('82.5')
  })

  it('allows valid active sessions containing a sessionId and rejects oversized drafts', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()

    await assertSucceeds(setDoc(doc(db, 'activeSessions', 'alice'), validActiveSession('alice')))
    await assertFails(setDoc(doc(db, 'activeSessions', 'alice'), {
      ...validActiveSession('alice'),
      exercises: Array.from({ length: 61 }, () => validActiveExercise()),
    }))
  })

  it('accepts an optional plan day and keeps it through an update that does not name it', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const activeRef = doc(db, 'activeSessions', 'alice')

    await assertSucceeds(setDoc(activeRef, { ...validActiveSession('alice'), planDayId: null }))
    await assertSucceeds(setDoc(activeRef, { ...validActiveSession('alice'), planDayId: 'upper-a' }))
    // An older client updates only the fields it knows; the stored plan day stays valid.
    await assertSucceeds(updateDoc(activeRef, { label: 'Upper A', updatedAt: Date.now() + 1 }))
    await assertFails(setDoc(activeRef, { ...validActiveSession('alice'), planDayId: 7 }))
    await assertFails(setDoc(activeRef, { ...validActiveSession('alice'), planDayId: 'x'.repeat(65) }))
    await assertFails(setDoc(activeRef, { ...validActiveSession('alice'), planDay: 'upper-a' }))
  })

  it('accepts optional compression and proposals, and an older client update that does not name them', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const activeRef = doc(db, 'activeSessions', 'alice')
    const compression = { v: 1, budgetMin: 30, mode: 'compressed', exercises: [] }

    await assertSucceeds(setDoc(activeRef, validActiveSession('alice')))
    await assertSucceeds(setDoc(activeRef, { ...validActiveSession('alice'), compression, proposals: [{ budgetMin: 30, mode: 'compressed' }] }))
    await assertSucceeds(updateDoc(activeRef, { label: 'Upper A', updatedAt: Date.now() + 1 }))
    await assertFails(setDoc(activeRef, { ...validActiveSession('alice'), compression: 'short' }))
    await assertFails(setDoc(activeRef, { ...validActiveSession('alice'), proposals: Array.from({ length: 13 }, () => ({ budgetMin: null, mode: 'usual' })) }))
    await assertFails(setDoc(activeRef, { ...validActiveSession('alice'), compressed: true }))
  })

  it('lets the owner record one Skip today per day and nothing else', async () => {
    const alice = testEnv.authenticatedContext('alice').firestore()
    const skip = { userId: 'alice', date: '2026-11-08', templateId: 'plan-1', planDayId: 'upper-a', createdAt: Date.now() }
    const ref = doc(alice, 'planSkips', 'alice_2026-11-08')

    await assertFails(setDoc(doc(alice, 'planSkips', 'alice_2026-11-07'), skip))
    await assertFails(setDoc(ref, { ...skip, note: 'tired' }))
    await assertFails(setDoc(doc(testEnv.authenticatedContext('bob').firestore(), 'planSkips', 'alice_2026-11-08'), skip))
    await assertSucceeds(setDoc(ref, skip))
    await assertSucceeds(getDoc(ref))
    await assertFails(setDoc(ref, { ...skip, createdAt: Date.now() + 1 }))
    await assertFails(getDoc(doc(testEnv.authenticatedContext('bob').firestore(), 'planSkips', 'alice_2026-11-08')))
  })

  it('requires safe session revisions', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const activeRef = doc(db, 'activeSessions', 'alice')
    const validActive = validActiveSession('alice')

    await assertSucceeds(setDoc(activeRef, validActive))
    const withoutRevision = structuredClone(validActive)
    Reflect.deleteProperty(withoutRevision, 'sessionRevision')

    await assertFails(setDoc(activeRef, withoutRevision))
    await assertFails(setDoc(activeRef, { ...validActive, sessionRevision: 'unsafe/revision' }))
  })

  it('allows a realistic multi-exercise template session', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const exercises = [
      ['squat', 'Squat', 4],
      ['leg-press', 'Leg Press', 3],
      ['leg-curl', 'Leg Curl', 3],
      ['custom-machine', 'Machine abduction', 3],
    ].map(([exerciseId, name, setCount]) => ({
      exerciseId,
      exerciseSource: exerciseId === 'custom-machine' ? 'user' : 'global',
      name,
      sets: Array.from({ length: Number(setCount) }, () => ({
        weight: '77.5',
        reps: '8',
        done: false,
      })),
    }))

    await assertSucceeds(setDoc(doc(db, 'activeSessions', 'alice'), {
      ...validActiveSession('alice'),
      templateId: 'template-lower',
      label: 'Day 1',
      exercises,
    }))
  })

  it('rejects active sessions without a sessionId', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const sessionWithoutId = structuredClone(validActiveSession('alice'))
    Reflect.deleteProperty(sessionWithoutId, 'sessionId')

    await assertFails(setDoc(doc(db, 'activeSessions', 'alice'), sessionWithoutId))
  })

  it('rejects creation and update using a tombstoned sessionId', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()

    await seedClosedSession('session-1')

    await assertFails(setDoc(doc(db, 'activeSessions', 'alice'), validActiveSession('alice')))

    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'activeSessions', 'alice'),
        validActiveSession('alice', 'session-2'),
      )
    })

    await assertFails(setDoc(doc(db, 'activeSessions', 'alice'), validActiveSession('alice')))
  })

  it('does not let a late tombstoned write overwrite a newer session', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const newerSession = validActiveSession('alice', 'session-2')

    await seedClosedSession('session-1')
    await assertSucceeds(setDoc(doc(db, 'activeSessions', 'alice'), newerSession))

    await assertFails(setDoc(doc(db, 'activeSessions', 'alice'), {
      ...validActiveSession('alice', 'session-1'),
      label: 'Late offline write',
      updatedAt: newerSession.updatedAt + 1,
    }))

    const retainedSnapshot = await assertSucceeds(getDoc(doc(db, 'activeSessions', 'alice')))
    expect(retainedSnapshot.data()).toEqual(newerSession)
  })
})

describe('closedSessions rules', () => {
  it('rejects client reads and writes', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()

    await seedClosedSession('session-1')

    await assertFails(getDoc(doc(db, 'closedSessions', 'session-1')))
    await assertFails(setDoc(doc(db, 'closedSessions', 'session-2'), closedSession('session-2')))
  })
})

describe('users rules', () => {
  it('allows valid profiles and rejects malformed profile data', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()

    await assertSucceeds(setDoc(doc(db, 'users', 'alice'), validProfile()))
    await assertFails(setDoc(doc(db, 'users', 'alice'), {
      ...validProfile(),
      weeklyGoal: 99,
    }))
  })

  it('keeps the active plan through an older client’s profile save and never lets an older choice replace a newer one', async () => {
    const db = testEnv.authenticatedContext('alice').firestore()
    const ref = doc(db, 'users', 'alice')
    const chosen = { templateId: 'plan-a', dayId: 'day-2', setAt: 2_000 }

    await assertSucceeds(setDoc(ref, { ...validProfile(), activePlan: chosen }))
    // Older JS edits the profile with only its own fields.
    await assertSucceeds(updateDoc(ref, { displayName: 'Pat', weeklyGoal: 4, primaryGoal: 'strength', units: 'lbs' }))
    expect((await getDoc(ref)).data()?.activePlan).toEqual(chosen)
    // Today's onboarding write merges, so it keeps the field too.
    await assertSucceeds(setDoc(ref, validProfile(), { merge: true }))
    expect((await getDoc(ref)).data()?.activePlan).toEqual(chosen)

    await assertFails(updateDoc(ref, { activePlan: { templateId: 'plan-b', dayId: null, setAt: 1_999 } }))
    await assertSucceeds(updateDoc(ref, { activePlan: { ...chosen, dayId: null } }))
    await assertSucceeds(updateDoc(ref, { activePlan: { templateId: 'plan-b', dayId: null, setAt: 3_000 } }))
    await assertFails(updateDoc(ref, { activePlan: { templateId: 'plan-b', dayId: 'bad id', setAt: 4_000 } }))
    await assertFails(updateDoc(ref, { activePlan: { templateId: 'plan-b', setAt: 4_000 } }))
    await assertFails(updateDoc(ref, { activePlan: { templateId: 'plan-b', dayId: null, setAt: 4_000, extra: true } }))
    // A fallback carries the profile's creation time, so it cannot replace a choice made on another device.
    const { createdAt } = validProfile()
    await assertSucceeds(updateDoc(ref, { activePlan: { templateId: 'plan-b', dayId: 'day-1', setAt: createdAt + 60_000 } }))
    await assertFails(updateDoc(ref, { activePlan: { templateId: 'plan-a', dayId: null, setAt: createdAt } }))
    // With no plan left the field is removed; the next saved plan sets it again.
    await assertSucceeds(updateDoc(ref, { activePlan: deleteField() }))
    expect((await getDoc(ref)).data()?.activePlan).toBeUndefined()
    await assertSucceeds(updateDoc(ref, { activePlan: { templateId: 'plan-c', dayId: null, setAt: createdAt } }))
    // Older onboarding JS replaces the document; rules cannot add the field back, so the save passes without it.
    await assertSucceeds(setDoc(ref, validProfile()))
    expect((await getDoc(ref)).data()?.activePlan).toBeUndefined()
  })
})

function validWorkout(userId: string) {
  return {
    userId,
    templateId: null,
    startedAt: 1_790_000_000_000,
    finishedAt: 1_790_003_600_000,
    materialized: false,
    label: 'Push',
    exercises: [validFinishedExercise()],
  }
}

function validFinishedExercise() {
  return {
    exerciseId: 'bench-press',
    exerciseSource: 'global',
    name: 'Bench Press',
    sets: [{ weight: 80.5, reps: 5 }],
  }
}

function validTemplate(userId: string) {
  return {
    userId,
    name: 'Plan A',
    createdAt: 1_790_000_000_000,
    updatedAt: 1_790_000_000_000,
    days: [{ name: 'Push', exercises: [validTemplateExercise()] }],
  }
}

function validTemplateExercise() {
  return {
    exerciseId: 'bench-press',
    exerciseSource: 'global',
    name: 'Bench Press',
    sets: 4,
    targetReps: 8,
    targetWeight: 80,
  }
}

function validUserExercise(userId: string) {
  return {
    userId,
    name: 'My Lift',
    category: 'chest',
    equipment: 'barbell',
    muscles: ['chest', 'triceps'],
  }
}

function validReadiness(userId: string) {
  return {
    userId,
    date: '2026-05-18',
    sleep: 4,
    mood: 3,
    soreness: 2,
    createdAt: 1_790_000_000_000,
  }
}

function validActiveSession(userId: string, sessionId = 'session-1') {
  return {
    userId,
    sessionId,
    sessionRevision: 'revision-1',
    startedAt: 1_790_000_000_000,
    templateId: null,
    label: 'Push',
    updatedAt: 1_790_000_100_000,
    exercises: [validActiveExercise()],
  }
}

function closedSession(sessionId: string) {
  return {
    userId: 'alice',
    sessionId,
    outcome: 'discarded',
    workoutId: null,
    closedAt: 1_790_000_200_000,
  }
}

async function seedClosedSession(sessionId: string) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'closedSessions', sessionId), closedSession(sessionId))
  })
}

// rules-unit-testing returns the compat Firestore, which the modular SDK accepts at runtime.
async function loadUserExerciseService(database: Firestore | ReturnType<ReturnType<RulesTestEnvironment['authenticatedContext']>['firestore']>) {
  vi.resetModules()
  vi.doMock('../../src/lib/firebase', () => ({ db: database }))
  return import('../../src/lib/userExercisesService')
}

async function loadActiveSessionService(database: Firestore | ReturnType<ReturnType<RulesTestEnvironment['authenticatedContext']>['firestore']>) {
  vi.resetModules()
  vi.doMock('../../src/lib/firebase', () => ({ db: database }))
  return import('../../src/lib/activeSessionService')
}

function activeWorkout(weight: string, startedAt: number): ActiveWorkout {
  return {
    sessionId: 'session-1',
    startedAt,
    templateId: null,
    label: 'Push',
    exercises: [{
      exerciseId: 'bench-press',
      exerciseSource: 'global',
      name: 'Bench Press',
      sets: [{ weight, reps: '5', done: true }],
    }],
  }
}

function validActiveExercise() {
  return {
    exerciseId: 'bench-press',
    exerciseSource: 'global',
    name: 'Bench Press',
    sets: [{ weight: '80.5', reps: '5', done: true }],
  }
}

function validProfile() {
  return {
    displayName: 'Patryk',
    weeklyGoal: 3,
    primaryGoal: 'hypertrophy',
    units: 'kg',
    createdAt: 1_790_000_000_000,
  }
}
