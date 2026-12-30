import { backTarget, focusExerciseIndex, focusSetIndex, panelSetIndex, roundRows } from './workoutDisplay'

export type RowSelection = {
  sessionId: string
  exerciseId: string
  open: ReadonlyMap<string, string | undefined>
  edit: string | null
}

export function chooseExercise(previous: RowSelection | null, sessionId: string, exerciseId: string, setId?: string): RowSelection {
  // Insertion order remembers the last member chosen within each pair or circuit.
  const open = new Map(previous?.sessionId === sessionId ? previous.open : undefined)
  const picked = setId ?? open.get(exerciseId)
  open.delete(exerciseId)
  open.set(exerciseId, picked)
  return { sessionId, exerciseId, open, edit: null }
}

export function chooseRow(previous: RowSelection | null, sessionId: string, exerciseId: string, setId: string, done: boolean): RowSelection {
  if (!done) return chooseExercise(previous, sessionId, exerciseId, setId)
  const open = previous?.sessionId === sessionId ? previous.open : new Map<string, string>()
  return { sessionId, exerciseId, open, edit: setId }
}

export function leaveCorrection(selection: RowSelection | null) {
  if (!selection?.edit) return selection
  const exerciseId = Array.from(selection.open.keys()).at(-1)
  return exerciseId ? { ...selection, exerciseId, edit: null } : null
}

type Session = {
  sessionId: string
  exercises: { clientId?: string; group?: string; sets: { clientId?: string; done: boolean }[] }[]
}

export function resumeGroup(session: Session, indices: number[], selection?: RowSelection | null) {
  if (selection?.sessionId === session.sessionId) {
    for (const [id, picked] of Array.from(selection.open).reverse()) {
      const member = indices.find(i => session.exercises[i]!.clientId === id)
      if (member === undefined) continue
      if (session.exercises[member]!.sets.some(s => !s.done && (picked === undefined || s.clientId === picked))) return member
      break
    }
  }
  return roundRows(session.exercises, indices).find(({ member, setIndex }) => !session.exercises[member]!.sets[setIndex]!.done)?.member ?? indices[0]!
}

export function selectedExercise(session: Session | null, selection: RowSelection | null) {
  if (!session) return -1
  const picked = selection?.sessionId === session.sessionId
    ? session.exercises.findIndex(exercise => exercise.clientId === selection.exerciseId) : -1
  return picked >= 0 ? picked : focusExerciseIndex(session.exercises)
}

// Train previews what Resume will open. A correction belongs only to the workout screen.
export function resumeRows(session: Session, selection: RowSelection | null) {
  const index = selectedExercise(session, leaveCorrection(selection))
  const open = selection?.sessionId === session.sessionId ? selection.open : null
  const sets = session.exercises.map(exercise => {
    const id = exercise.clientId ? open?.get(exercise.clientId) : undefined
    const picked = panelSetIndex(exercise.sets, null, id)
    return picked >= 0 ? picked : focusSetIndex(exercise.sets)
  })
  return { index, sets }
}

export function panelRows(session: Session | null, index: number, selection: RowSelection | null) {
  const exercise = session?.exercises[index]
  if (!session || !exercise) return { currentSetIndex: -1, back: null }
  const choice = selection?.sessionId === session.sessionId ? selection : null
  const editing = choice && choice.exerciseId === exercise.clientId ? choice.edit : null
  const open = exercise.clientId ? choice?.open.get(exercise.clientId) : undefined
  const resume = editing ? selectedExercise(session, leaveCorrection(choice)) : -1
  const member = session.exercises[resume]
  const returnSet = member?.group && member.group === exercise.group
    ? panelSetIndex(member.sets, null, member.clientId ? choice?.open.get(member.clientId) : undefined) : -1
  return {
    currentSetIndex: panelSetIndex(exercise.sets, editing, open),
    back: returnSet >= 0 ? { exerciseIndex: resume, setIndex: returnSet } : backTarget(session.exercises, index, choice?.open),
  }
}
