import { test, expect, type Locator } from './fixtures'
import {
  cleanupWorkoutLifecycleState,
  closeWorkoutLifecycleEmulator,
  seedLifecycleWorkout,
} from './support/workoutLifecycleEmulator'

const WORKOUT_ID = 'phase-1-mobile-detail-actions'

test.beforeEach(async () => {
  await cleanupWorkoutLifecycleState()
  await seedLifecycleWorkout({
    sessionId: WORKOUT_ID,
    materialized: true,
    label: 'Phase 1 mobile detail actions',
    exercises: [
      { exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: [{ weight: 70, reps: 8 }, { weight: 70, reps: 8 }, { weight: 70, reps: 7 }] },
      { exerciseId: 'barbell-row', exerciseSource: 'global', name: 'Barbell Row', sets: [{ weight: 65, reps: 8 }, { weight: 65, reps: 8 }, { weight: 65, reps: 7 }] },
      { exerciseId: 'incline-bench', exerciseSource: 'global', name: 'Incline Bench Press', sets: [{ weight: 50, reps: 10 }, { weight: 50, reps: 9 }] },
      { exerciseId: 'tricep-pushdown', exerciseSource: 'global', name: 'Tricep Pushdown', sets: [{ weight: 35, reps: 12 }, { weight: 35, reps: 11 }] },
    ],
  })
})

test.afterEach(async () => {
  await cleanupWorkoutLifecycleState()
})

test.afterAll(async () => {
  await closeWorkoutLifecycleEmulator()
})

async function expectFieldBetweenLabelsAndSave(field: Locator, editor: Locator) {
  await expect(field).toBeFocused()
  await expect(field).toBeInViewport({ ratio: 1 })
  const labels = editor.getByRole('region', { name: 'Tricep Pushdown' }).locator('header')
  const save = editor.getByRole('button', { name: 'Save changes' })
  await expect(labels).toBeInViewport({ ratio: 1 })
  await expect(save).toBeInViewport({ ratio: 1 })
  const [head, input, button] = await Promise.all([labels.boundingBox(), field.boundingBox(), save.boundingBox()])
  if (!head || !input || !button) throw new Error('Editor lost the active set')
  expect(head.y + head.height).toBeLessThanOrEqual(input.y)
  expect(input.y + input.height).toBeLessThanOrEqual(button.y)
}

test('saved workout editor keeps the active set between its labels and the bottom actions', async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === 'mobile'
  const sizes = mobile ? [[360, 640], [393, 852]] as const : [[1280, 900]] as const
  await page.goto(`/workout/${WORKOUT_ID}`)
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    const date = await page.locator('.recap-hero > p').innerText()
    await page.getByRole('button', { name: 'Edit workout' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit workout' })
    const cancel = editor.getByRole('button', { name: 'Cancel' })
    const editorDate = editor.locator('time')
    await expect(editorDate).toHaveText(date)
    await expect(cancel).toBeInViewport({ ratio: 1 })
    expect(await editor.locator('button, input, select').evaluateAll(nodes =>
      nodes.filter(node => node.clientWidth < 44 || node.clientHeight < 44).map(node => node.outerHTML),
    )).toEqual([])

    const last = editor.getByRole('spinbutton', { name: 'Reps, Tricep Pushdown, set 2' })
    await last.focus()
    if (mobile) await page.setViewportSize({ width, height: height - 290 })
    await expectFieldBetweenLabelsAndSave(last, editor)
    await expect(editorDate).toBeInViewport({ ratio: 1 })
    const dateBox = await editorDate.boundingBox()
    const listBox = await editor.locator('.saved-workout-edit').boundingBox()
    if (!dateBox || !listBox) throw new Error('Editor lost its date or set list')
    expect(dateBox.y + dateBox.height).toBeLessThanOrEqual(listBox.y)
    if (mobile) await page.setViewportSize({ width, height })
    await editor.getByRole('button', { name: '+ Add exercise' }).click()
    await expect(page.getByRole('dialog', { name: 'Add exercise' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(cancel).toBeVisible()
    await cancel.click()
    await expect(editor).toHaveCount(0)
  }
})
