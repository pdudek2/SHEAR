import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EXERCISE_CATEGORY_COLOR,
  EXERCISE_CATEGORY_COLORS,
  EXERCISE_CATEGORY_LABELS,
  formatExerciseMeta,
  getEquipmentLabel,
  getMuscleLabel,
  ownExercisesNoMatchCopy,
} from '../exerciseLabels'

describe('exerciseLabels', () => {
  it('translates equipment and muscle ids to Polish labels', () => {
    expect(getEquipmentLabel('barbell')).toBe('Barbell')
    expect(getMuscleLabel('triceps')).toBe('Triceps')
  })

  it('formats picker metadata without raw English ids', () => {
    expect(formatExerciseMeta('barbell', ['chest', 'triceps', 'shoulders'])).toBe(
      'Chest, Triceps, Shoulders · Barbell',
    )
  })

  it('says search when only the search leaves your exercises empty', () => {
    expect(ownExercisesNoMatchCopy('all', 'all')).toBe('None of your exercises match your search.')
    expect(ownExercisesNoMatchCopy('legs', 'all')).toBe('None of your exercises match these filters.')
    expect(ownExercisesNoMatchCopy('all', 'machine')).toBe('None of your exercises match these filters.')
  })

  it('keeps category identity colors distinct from semantic state colors', () => {
    const categoryColors = Object.values(EXERCISE_CATEGORY_COLORS).map((color) => color.toUpperCase())
    const semanticStateColors = ['#F0435A', '#F0A75A']

    expect(EXERCISE_CATEGORY_LABELS.chest).toBe('Chest')
    expect(new Set(categoryColors).size).toBe(categoryColors.length)
    expect(categoryColors.filter((color) => semanticStateColors.includes(color))).toEqual([])
    expect(DEFAULT_EXERCISE_CATEGORY_COLOR).toBe('#A89F98')
  })
})
