export function isAssistedExercise(exerciseId: unknown, exerciseSource: unknown = 'global') {
  return exerciseSource === 'global' && exerciseId === 'assisted-pull-up'
}

// Older projections selected the heaviest set even when the weight was help from the machine.
export function leastAssistedSet(sets: unknown) {
  if (!Array.isArray(sets)) return
  let best: { weight: number; reps: number } | undefined
  for (const raw of sets as unknown[]) {
    if (!raw || typeof raw !== 'object') continue
    const { weight, reps } = raw as Record<string, unknown>
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0
      || typeof reps !== 'number' || !Number.isFinite(reps) || reps <= 0) continue
    if (!best || weight < best.weight || (weight === best.weight && reps > best.reps)) best = { weight, reps }
  }
  return best
}
