import type { APIRequestContext, Page } from '@playwright/test'
import type { Firestore } from 'firebase-admin/firestore'
import { expect } from '../fixtures'

// A new account past onboarding, signed in on Train; onboarding leaves the weekly goal at 3.
export async function freshAccount(page: Page, request: APIRequestContext, name: string): Promise<string> {
  const email = `${name}-${Date.now()}-${Math.round(Math.random() * 1e6)}@ironlog.local`
  const signUp = await request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key', { data: { email, password: process.env.TEST_PASSWORD!, returnSecureToken: true } })
  expect(signUp.ok()).toBe(true)
  if (new URL(page.url()).pathname !== '/login') await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(process.env.TEST_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/onboarding', { timeout: 20_000 })
  await page.getByLabel('Name').fill('Train E2E')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL('/dashboard', { timeout: 20_000 })
  return (await signUp.json()).localId as string
}

type Row = [exerciseId: string, name: string, sets: number, targetReps: number, targetWeight: number]
const PUSH: Row[] = [['bench-press', 'Bench Press', 4, 6, 80], ['ohp', 'Overhead Press', 3, 8, 45], ['incline-bench', 'Incline Bench Press', 3, 10, 60], ['db-lateral-raise', 'Lateral Raise', 3, 12, 10], ['tricep-pushdown', 'Tricep Pushdown', 3, 12, 25]]
const PULL: Row[] = [['deadlift', 'Deadlift', 3, 5, 140], ['pull-up', 'Pull-up', 4, 8, 0], ['barbell-row', 'Barbell Row', 3, 8, 70], ['face-pull', 'Face Pull', 3, 15, 20], ['barbell-curl', 'Barbell Curl', 3, 10, 30]]
const LEGS: Row[] = [['squat', 'Squat', 4, 6, 110], ['romanian-dl', 'Romanian Deadlift', 3, 8, 100], ['leg-press', 'Leg Press', 3, 10, 180], ['leg-curl', 'Leg Curl', 3, 12, 45], ['calf-raise', 'Calf Raise', 4, 12, 60]]
export const LEGS_LONG: Row[] = [...LEGS, ['hip-thrust', 'Hip Thrust', 3, 10, 100], ['leg-extension', 'Leg Extension', 3, 12, 50], ['bulgarian-split-squat', 'Bulgarian Split Squat', 3, 10, 20]]

// Three plans: "Strength block", active, whose Legs has eight exercises; "Push Pull Legs"; and the Polish one-day
// "Plan siłowy", newest so it leads the Plans list.
export async function seedTrainPlans(db: Firestore, uid: string) {
  const now = Date.now()
  const plans = { strength: `${uid}-strength`, ppl: `${uid}-ppl`, silowy: `${uid}-silowy` }
  const plan = (id: string, name: string, age: number, days: [string, Row[]][]) => db.doc(`templates/${id}`).set({
    userId: uid, name, createdAt: now - 86_400_000, updatedAt: now - age, revision: `seed-${id}`,
    days: days.map(([day, rows], index) => ({
      id: `day-${index + 1}`,
      name: day,
      exercises: rows.map(([exerciseId, exerciseName, sets, targetReps, targetWeight]) => ({ exerciseId, exerciseSource: 'global', name: exerciseName, sets, targetReps, targetWeight })),
    })),
  })
  await Promise.all([
    plan(plans.silowy, 'Plan siłowy', 1000, [['Dzień 1', [['squat', 'Squat', 4, 8, 110], ['bench-press', 'Bench Press', 4, 8, 80], ['barbell-row', 'Barbell Row', 4, 8, 70]]]]),
    plan(plans.strength, 'Strength block', 2000, [['Legs', LEGS_LONG], ['Push', PUSH]]),
    plan(plans.ppl, 'Push Pull Legs', 3000, [['Push', PUSH], ['Pull', PULL], ['Legs', LEGS]]),
    db.doc(`users/${uid}`).set({ activePlan: { templateId: plans.strength, dayId: null, setAt: now } }, { merge: true }),
  ])
  return plans
}
