import type { HistoryRange } from '../shared/workoutHistory'
import type { CutPick } from '../shared/sessionCut'
import type { CompressionProposal } from '../shared/compressionRecord'
import { create } from 'zustand'
import { useAuthStore } from './authStore'
import type { WorkoutSummary } from '../lib/workoutService'
import type { WorkoutTemplate } from '../lib/templateService'

interface DashboardSnapshot {
  workouts: WorkoutSummary[]
  streak: number
}

export interface TodayChoice {
  key: string | null
  pick: CutPick
  straight: boolean
  fullSets: boolean
  proposals: CompressionProposal[]
}

export interface HistoryFilters {
  rangePreset: HistoryRange
  searchText: string
  searchOpen: boolean
  activeCategory: string | null
}

interface DashboardState extends DashboardSnapshot {
  historyFilters: { uid: string; visit: string; filters: HistoryFilters } | null
  timeChoice: { uid: string; visit: string; choice: TodayChoice } | null
  uid: string | null
  ready: boolean
  plans: { uid: string; templates: WorkoutTemplate[] } | null
  setSnapshot: (uid: string, snapshot: DashboardSnapshot) => boolean
  setPlans: (uid: string, templates: WorkoutTemplate[]) => void
  // A workout edited, deleted or just finished elsewhere in the app is replaced, dropped or added, so Train does not
  // show the old day until its reread.
  patchWorkout: (uid: string, workoutId: string, next: WorkoutSummary | null) => void
  clearSnapshot: () => void
}

export const useDashboardStore = create<DashboardState>((set) => ({
  workouts: [],
  streak: 0,
  uid: null,
  ready: false,
  plans: null,
  historyFilters: null,
  timeChoice: null,
  setSnapshot: (uid, snapshot) => {
    if (useAuthStore.getState().user?.uid !== uid) return false
    set({ ...snapshot, uid, ready: true })
    return true
  },
  setPlans: (uid, templates) => {
    if (useAuthStore.getState().user?.uid === uid) set({ plans: { uid, templates } })
  },
  patchWorkout: (uid, workoutId, next) => set((state) => state.uid !== uid ? state : {
    workouts: !next
      ? state.workouts.filter((workout) => workout.id !== workoutId)
      : state.workouts.some((workout) => workout.id === workoutId)
        ? state.workouts.map((workout) => workout.id === workoutId ? next : workout)
        // Unknown and newer than the newest: finished after the last read. An older unknown one lies beyond the snapshot.
        : next.startedAt > (state.workouts[0]?.startedAt ?? 0) ? [next, ...state.workouts] : state.workouts,
  }),
  clearSnapshot: () => set({
    plans: null,
    historyFilters: null,
    timeChoice: null,
    uid: null,
    workouts: [],
    streak: 0,
    ready: false,
  }),
}))
