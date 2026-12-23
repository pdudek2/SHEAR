import type { PlanDraft } from './planEditor'
import type { PlanEditorJournal } from './planEditorJournal'
import { finishAcknowledgedPlanSave, releaseRejectedPlanSave } from './planEditorFlow'
import type { WorkoutTemplate } from './workoutLaunch'

export function coachSave(uid: string, journal: PlanEditorJournal, owner: string) {
  let draft: PlanDraft | null = null
  async function persist(value: PlanDraft) {
    if (!draft) throw new Error('Missing Coach draft.')
    const next = { ...value, revision: draft.revision + 1 }
    if (!await journal.saveIfOwned(uid, next, owner, draft)) throw new Error('Draft no longer owned.')
    draft = next
  }
  return {
    get installed() { return !!draft },
    async submit(options: {
      create: () => PlanDraft
      current: () => boolean
      save: (uid: string, request: NonNullable<PlanDraft['pending']>) => Promise<WorkoutTemplate>
      read: (uid: string, id: string) => Promise<WorkoutTemplate | null>
      navigate: () => void
    }) {
      if (!draft) {
        const first = options.create()
        if (!await journal.installIfEmpty(uid, first, owner, options.current)) return 'occupied'
        draft = first
      } else {
        const next = { ...draft, revision: draft.revision + 1 }
        if (!await journal.saveIfOwned(uid, next, owner, draft)) return 'newer'
        draft = next
      }
      if (!draft.pending || !options.current()) return 'paused'
      const acknowledged = await options.save(uid, draft.pending)
      return finishAcknowledgedPlanSave({
        draft: () => draft!, acknowledged, persist, read: id => options.read(uid, id),
        clear: latest => journal.clearIfOwned(uid, null, owner, latest.draftId, latest.revision),
        shouldNavigate: options.current, navigate: options.navigate,
      })
    },
    async reject(status: number) {
      if (!draft) return 'unknown'
      return releaseRejectedPlanSave(status, draft, persist)
    },
  }
}
