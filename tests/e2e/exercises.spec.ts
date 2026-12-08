import { deleteApp, initializeApp } from 'firebase-admin/app'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'
import type { APIRequestContext, Page } from '@playwright/test'
import { test, expect, type CleanupRegistry } from './fixtures'
import { deleteUserExerciseByName } from './support/accountCleanup'
import { expectAppReady } from './support/appReady'
import { atTop, tap, type Taps } from './support/firstScreen'
import { freshAccount, seedTrainPlans } from './support/trainFixture'

const TEST_EXERCISE_NAME = '_E2E Curl Test_'

test.describe('Exercises CRUD', () => {
  test('user exercise CRUD lifecycle is isolated', async ({ page, cleanup }) => {
    await page.goto('/exercises')
    await expectAppReady(page, '/exercises')
    cleanup.add('delete user exercise', () => deleteUserExerciseByName(page, TEST_EXERCISE_NAME))

    await page.screenshot({ path: 'test-results/exercises-list.png' })

    const addBtn = page.getByRole('button', { name: /Add custom/i })
      .or(page.getByRole('button', { name: /Nowe exercise/i }))
      .first()
    await expect(addBtn).toBeVisible({ timeout: 5_000 })
    await addBtn.click()

    const nameInput = page.getByPlaceholder('E.g. Banded Pull-apart')
    await expect(nameInput).toBeVisible({ timeout: 5_000 })
    await nameInput.fill(TEST_EXERCISE_NAME)
    await page.getByRole('button', { name: 'Add exercise' }).click()

    await expect(nameInput).not.toBeVisible({ timeout: 8_000 })
    await expect(page.getByText(TEST_EXERCISE_NAME, { exact: false })).toBeVisible({ timeout: 8_000 })
    await page.screenshot({ path: 'test-results/exercises-created.png' })

    const flatLibraryContract = await page.evaluate(() => {
      const activeFilter = document.querySelector<HTMLElement>('.filter-chip[aria-pressed="true"]')
      const openAffordance = document.querySelector<HTMLElement>('.exercise-library-open')
      const editAction = document.querySelector<HTMLElement>('.exercise-library-row-controls .planner-icon-action')
      const commandPanel = document.querySelector<HTMLElement>('.exercise-command-panel')
      const searchBox = document.querySelector<HTMLElement>('.exercise-search-box')
      const searchInput = searchBox?.querySelector('input')
      if (!activeFilter || !openAffordance || !editAction || !commandPanel || !searchBox || !searchInput) {
        throw new Error('Expected loaded library controls')
      }

      const filterStyle = window.getComputedStyle(activeFilter)
      const openStyle = window.getComputedStyle(openAffordance)
      const editStyle = window.getComputedStyle(editAction)
      const commandStyle = window.getComputedStyle(commandPanel)
      const searchStyle = window.getComputedStyle(searchBox)
      const searchInputStyle = window.getComputedStyle(searchInput)
      return {
        filterRadius: filterStyle.borderTopLeftRadius,
        filterBackground: filterStyle.backgroundColor,
        filterBottomBorder: filterStyle.borderBottomWidth,
        openBorder: openStyle.borderTopWidth,
        openBackground: openStyle.backgroundColor,
        editBorder: editStyle.borderTopWidth,
        editBackground: editStyle.backgroundColor,
        commandBorder: commandStyle.borderTopWidth,
        commandBackground: commandStyle.backgroundColor,
        commandRadius: commandStyle.borderTopLeftRadius,
        searchMinHeight: searchStyle.minHeight,
        searchInputMinHeight: searchInputStyle.minHeight,
      }
    })

    expect(flatLibraryContract).toEqual({
      filterRadius: '8px',
      filterBackground: 'rgba(244, 238, 232, 0.1)',
      filterBottomBorder: '0px',
      openBorder: '0px',
      openBackground: 'rgba(0, 0, 0, 0)',
      editBorder: '0px',
      editBackground: 'rgba(0, 0, 0, 0)',
      commandBorder: '0px',
      commandBackground: 'rgba(0, 0, 0, 0)',
      commandRadius: '0px',
      searchMinHeight: '44px',
      searchInputMinHeight: '44px',
    })

    await addBtn.click()
    await expect(nameInput).toBeVisible({ timeout: 5_000 })
    await nameInput.fill(TEST_EXERCISE_NAME)
    await page.getByRole('button', { name: 'Add exercise' }).click()

    await expect(page.getByText(/already exists/i)).toBeVisible({ timeout: 8_000 })
    await expect(nameInput).toBeVisible()
    await page.getByLabel('Close form').click()

    const editButton = page.getByRole('button', { name: `Edit exercise ${TEST_EXERCISE_NAME}` })
    await expect(editButton).toBeVisible({ timeout: 8_000 })
    await editButton.click()
    await expect(nameInput).toBeVisible({ timeout: 5_000 })
    await expect(nameInput).toHaveValue(TEST_EXERCISE_NAME)
    await page.getByRole('combobox').first().selectOption('back')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(nameInput).not.toBeVisible({ timeout: 8_000 })
    await expect(page.getByText(TEST_EXERCISE_NAME, { exact: false })).toBeVisible()
    await page.screenshot({ path: 'test-results/exercises-edited.png' })

    await editButton.click()
    await expect(nameInput).toBeVisible({ timeout: 5_000 })
    await page.getByRole('button', { name: 'Remove exercise' }).click()
    const confirmDialog = page.getByRole('dialog', { name: 'Confirm action' })
    await expect(confirmDialog).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Edit custom exercise' })).toHaveCount(0)
    await page.screenshot({ path: 'test-results/exercises-delete-confirm.png' })
    await confirmDialog.getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByText(TEST_EXERCISE_NAME, { exact: false })).not.toBeVisible({ timeout: 8_000 })
    await page.screenshot({ path: 'test-results/exercises-deleted.png' })
  })

  test('global exercise detail page is reachable', async ({ page }) => {
    await page.goto('/exercises')
    await expectAppReady(page, '/exercises')

    const globalSection = page.locator('section').filter({ hasText: 'Shared library' })
    const firstGlobalCard = globalSection.locator('.exercise-library-row-main').first()
    await expect(firstGlobalCard).toBeVisible({ timeout: 8_000 })
    await firstGlobalCard.click()

    await expect(page).toHaveURL(/\/exercises\/global\//, { timeout: 5_000 })
    await expect(page.locator('.hero-editorial-name')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText('Could not load exercise', { exact: true })).toHaveCount(0)
    await page.screenshot({ path: 'test-results/exercises-detail.png' })
  })
})

// Walk g of the exercise-home spec (variant C): a glute exercise outside the plan, looked at, then added to leg day.
test.describe('Add to plan from the exercise page', () => {
  test.use({ viewport: { width: 393, height: 852 }, storageState: { cookies: [], origins: [] } })
  test.skip(({ isMobile }) => !isMobile, 'Phone tap budget')
  test.skip(() => process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')

  async function account(page: Page, request: APIRequestContext, cleanup: CleanupRegistry) {
    const uid = await freshAccount(page, request, 'add-to-plan')
    const app = initializeApp({ projectId: 'demo-ironlog' }, `add-to-plan-${uid}`)
    cleanup.add('admin app', () => deleteApp(app))
    const db = getFirestore(app)
    return { db, plans: await seedTrainPlans(db, uid) }
  }
  const legsRows = async (db: Firestore, id: string) => ((await db.doc(`templates/${id}`).get()).get('days') as { name: string; exercises: { exerciseId: string }[] }[])
    .find((day) => day.name === 'Legs')!.exercises.map((row) => row.exerciseId)
  const hipThrustRows = (page: Page) => page.locator('.template-exercise-row', { hasText: 'Hip Thrust' })

  async function openHipThrust(page: Page, taps: Taps) {
    await atTop(page)
    await tap(page.getByRole('navigation', { name: 'Train sections' }).getByRole('button', { name: 'Exercises', exact: true }), taps)
    await expect(page).toHaveURL('/exercises')
    await tap(page.getByRole('button', { name: /^Filters/ }), taps)
    await tap(page.getByRole('group', { name: 'Exercise category' }).getByRole('button', { name: 'Legs', exact: true }), taps)
    const row = page.getByRole('button', { name: 'Open exercise Hip Thrust' })
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await tap(row, taps)
    await expect(page).toHaveURL('/exercises/global/hip-thrust')
  }

  async function addToLegs(page: Page, taps: Taps) {
    await tap(page.getByRole('button', { name: 'Add to plan' }), taps)
    await tap(page.getByRole('button', { name: 'Add to Legs from plan Push Pull Legs' }), taps)
    await expect(page).toHaveURL(/\/templates\/.+-ppl\/edit$/)
    await expect(page.getByRole('tab', { name: /^Day 3: Legs/ })).toHaveAttribute('aria-selected', 'true')
    await expect(hipThrustRows(page)).toHaveCount(1)
  }

  test('Train → Exercises → Legs → Hip Thrust → Add to plan → Legs → Save, in seven taps', async ({ page, request, cleanup }) => {
    const { db, plans } = await account(page, request, cleanup)
    const taps = { count: 0 }
    await openHipThrust(page, taps)
    await addToLegs(page, taps)
    await expect(hipThrustRows(page)).toBeInViewport()
    await expect(page.getByTestId('template-save-dock')).toHaveAttribute('data-state', 'dirty')

    await tap(page.getByRole('button', { name: /Save plan/ }), taps)
    await expect(page).toHaveURL('/templates')
    expect(taps.count).toBe(7)
    expect(await legsRows(db, plans.ppl)).toEqual(['squat', 'romanian-dl', 'leg-press', 'leg-curl', 'calf-raise', 'hip-thrust'])

    await page.goto(`/templates/${plans.ppl}/edit`)
    await page.getByRole('tab', { name: /^Day 3: Legs/ }).click()
    await expect(hipThrustRows(page)).toHaveCount(1)
    await expect(page.getByTestId('template-save-dock')).toHaveCount(0)
  })

  test('reload, and Back then Forward, before Save do not add it again', async ({ page, request, cleanup }) => {
    const { db, plans } = await account(page, request, cleanup)
    const taps = { count: 0 }
    await openHipThrust(page, taps)
    await addToLegs(page, taps)

    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
    await expect(page).toHaveURL(`/templates/${plans.ppl}/edit`)
    await page.getByRole('tab', { name: /^Day 3: Legs/ }).click()
    await expect(page.locator('.template-exercise-row', { hasText: 'Leg Curl' })).toBeVisible()
    await expect(hipThrustRows(page)).toHaveCount(0)

    await page.goto('/exercises/global/hip-thrust')
    await addToLegs(page, taps)
    await page.goBack()
    await page.getByRole('dialog', { name: 'Leave editor?' }).getByRole('button', { name: 'Leave without saving' }).click()
    await expect(page).toHaveURL('/exercises/global/hip-thrust')
    await page.goForward()
    await expect(page).toHaveURL(`/templates/${plans.ppl}/edit`)
    await page.getByRole('tab', { name: /^Day 3: Legs/ }).click()
    await expect(page.locator('.template-exercise-row', { hasText: 'Leg Curl' })).toBeVisible()
    await expect(hipThrustRows(page)).toHaveCount(0)
    await expect(page.getByTestId('template-save-dock')).toHaveCount(0)
    expect(await legsRows(db, plans.ppl)).not.toContain('hip-thrust')
  })
})
