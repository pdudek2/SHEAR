import { muscleOfWord, normalizeExerciseName, type Category, type MuscleGroup } from '../../data/exercises'
import { equipmentOf } from './exerciseMatch'
import { equipmentOptions, muscleOptions, type ExerciseInput } from './exerciseInput'

const CATEGORY_OF: Record<MuscleGroup, Category> = {
  chest: 'chest', back: 'back', shoulders: 'shoulders', core: 'core', biceps: 'arms', triceps: 'arms', forearms: 'arms',
  quads: 'legs', hamstrings: 'legs', glutes: 'legs', adductors: 'legs', calves: 'legs',
}
const onlyMuscle = (category: Category) => muscleOptions.filter((muscle) => muscle === category)

// A category that is one muscle ticks it, and takes it back when the category changes; muscles picked by hand stay.
export function chooseCategory<T extends ExerciseInput>(input: T, category: Category): T {
  const automatic = !input.muscles.length || input.muscles.join() === onlyMuscle(input.category).join()
  return { ...input, category, muscles: automatic ? onlyMuscle(category) : input.muscles }
}

// A new own exercise starts from what its name says: "maszyna na klatę" is a machine for the chest.
export function startExerciseInput(name = '', category?: Category): ExerciseInput {
  const words = normalizeExerciseName(name).split(' ')
  const named = [...new Set(words.flatMap((word) => muscleOfWord(word) ?? []))]
  const tool = words.map(equipmentOf).find(Boolean)
  const input: ExerciseInput = {
    name, category: 'chest', equipment: equipmentOptions.find((option) => option === tool) ?? 'barbell',
    muscles: named.filter((muscle) => muscleOptions.includes(muscle)),
  }
  const known = category ?? (named[0] && CATEGORY_OF[named[0]])
  return known ? chooseCategory(input, known) : input
}
