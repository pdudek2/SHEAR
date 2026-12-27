import { expect, type Page } from '@playwright/test'
import type { TemplateInput } from '../../../src/lib/templateService'
import type { ImportedPlan } from '../../../src/shared/planImport'
import { expectAppReady } from './appReady'
import { readAuthenticatedUid } from './firestoreBrowserBridge'

const exercises = [
  ['bench-press', 'Bench Press'],
  ['pull-up', 'Pull-up'],
  ['overhead-press', 'Overhead Press'],
  ['barbell-row', 'Barbell Row'],
  ['biceps-curl', 'Biceps Curl'],
  ['tricep-pushdown', 'Tricep Pushdown'],
] as const

export const LARGE_TEMPLATE_DRAFT = {
  name: 'Upper / Lower 4×',
  days: ['Upper A', 'Lower A', 'Upper B', 'Lower B'].map((name) => ({
    name,
    exercises: exercises.map(([exerciseId, exerciseName]) => ({
      exerciseId,
      exerciseSource: 'global' as const,
      name: exerciseName,
      sets: 4,
      targetReps: 10,
      targetWeight: 50,
    })),
  })),
}

export async function openTemplateDraft(page: Page, draft: TemplateInput): Promise<void> {
  await page.goto('/templates')
  await expectAppReady(page, '/templates')
  const ownerUid = await readAuthenticatedUid(page)
  await page.evaluate(({ templateDraft, ownerUid }) => {
    const pasted: ImportedPlan = {
      name: templateDraft.name,
      days: templateDraft.days.map(day => ({
        name: day.name,
        rows: day.exercises.map(exercise => ({ ...exercise, exercise, detail: null, check: null, unmatched: null })),
      })),
      skipped: [],
    }

    const currentState = history.state as { idx?: number } | null
    history.pushState({
      ...currentState,
      key: 'template-draft',
      usr: { ownerUid, pasted },
      idx: (currentState?.idx ?? 0) + 1,
    }, '', '/templates/new')
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
  }, { templateDraft: draft, ownerUid })
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(draft.name)
}

export async function openLargeTemplateDraft(page: Page): Promise<void> {
  await openTemplateDraft(page, LARGE_TEMPLATE_DRAFT)
}
