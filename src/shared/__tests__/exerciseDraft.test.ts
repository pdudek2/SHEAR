import { expect, it } from 'vitest'
import { searchExercises } from '../../../data/exercises'
import { chooseCategory, startExerciseInput } from '../exerciseDraft'

it('starts an own exercise from the muscle and equipment its name mentions', () => {
  expect(startExerciseInput('maszyna przy oknie na klatę')).toMatchObject({ category: 'chest', equipment: 'machine', muscles: ['chest'] })
  expect(startExerciseInput('Łydki na suwnicy')).toMatchObject({ category: 'legs', muscles: ['calves'] })
  expect(startExerciseInput('Plecy i biceps z hantlem')).toMatchObject({ category: 'back', equipment: 'dumbbell', muscles: ['back', 'biceps'] })
  // Adductors are catalogue-only: Firestore rules refuse them on an own exercise.
  expect(startExerciseInput('Przywodziciele z gumą')).toMatchObject({ category: 'legs', muscles: [] })
  expect(startExerciseInput('Sled Push', 'back')).toMatchObject({ category: 'back', muscles: ['back'] })
})

it('ticks the muscle a category stands for and leaves muscles picked by hand', () => {
  const back = chooseCategory(startExerciseInput('Sled Push'), 'back')
  expect(back.muscles).toEqual(['back'])
  expect(chooseCategory(back, 'legs').muscles).toEqual([])
  expect(chooseCategory({ ...back, muscles: ['back', 'biceps'] }, 'arms').muscles).toEqual(['back', 'biceps'])
})

it('finds exercises by the Polish name of a muscle', () => {
  const found = (query: string) => searchExercises(query).map(({ id }) => id)
  expect(found('łydki')).toEqual(expect.arrayContaining(['calf-raise', 'seated-calf-raise']))
  expect(found('klatka')[0]).toBe(found('chest')[0])
  expect(found('klatka')).toEqual(expect.arrayContaining(found('chest')))
  expect(found('nogi')).toEqual(found('legs'))
})
