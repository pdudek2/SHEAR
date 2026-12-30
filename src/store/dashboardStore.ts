import type { HistoryRange } from '../shared/workoutHistory'
import type { CutPick } from '../shared/sessionCut'
import type { CompressionProposal } from '../shared/compressionRecord'
import type { ProgressSessionLite, RecordSummary } from '../shared/progress'
import type { LibraryTab } from '../shared/library'
import type { Category, Equipment } from '../data/exercises'
import { create } from 'zustand'
import { useAuthStore } from './authStore'
import type { WorkoutSummary } from '../lib/workoutService'
import type { TemplateExerciseHistoryMap, WorkoutTemplate } from '../lib/templateService'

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

export interface ProgressSnapshotCache {
  rangeDays: number
  sessions: ProgressSessionLite[]
  omittedAt: number | null
  firstWorkoutAt: number | null
  records: RecordSummary[]
  fetchedAt: number
}

export interface ProgressRecentCache {
  workouts: WorkoutSummary[]
  at: number
  firstWorkoutAt: number | null
}

export interface LibrarySavedState {
  uid: string
  key: string
  query: string
  category: Category | 'all'
  equipment: Equipment | 'all'
  tab: LibraryTab
  y: number
}

function ownsAuth(uid: string): boolean {
  return useAuthStore.getState().user?.uid === uid
}

function patchWorkoutList(workouts: WorkoutSummary[], workoutId: string, next: WorkoutSummary | null): WorkoutSummary[] {
  if (!next) return workouts.filter((workout) => workout.id !== workoutId)
  if (workouts.some((workout) => workout.id === workoutId)) {
    return workouts.map((workout) => (workout.id === workoutId ? next : workout))
  }
  // Unknown and newer than the newest: finished after the last read. An older unknown one lies beyond the snapshot.
  return next.startedAt > (workouts[0]?.startedAt ?? 0) ? [next, ...workouts] : workouts
}

// Both sides come from normalizeWorkoutSummary, so equal workouts serialize equally; any doubt counts as a change.
function matchesKnownResults(state: DashboardState, uid: string, read: WorkoutSummary | null): boolean {
  if (!read?.materialized || !ownsAuth(uid)) return false
  const serialized = JSON.stringify(read)
  const holdsRead = (workouts: WorkoutSummary[] | undefined) => {
    const known = workouts?.find((workout) => workout.id === read.id)
    return known !== undefined && JSON.stringify(known) === serialized
  }
  if (state.history?.uid === uid && !holdsRead(state.history.workouts)) return false
  if (!state.progress) return state.uid === uid && holdsRead(state.workouts)
  if (state.progress.uid !== uid || !holdsRead(state.progress.recent?.workouts)) return false
  return state.uid !== uid || holdsRead(state.workouts) || patchWorkoutList(state.workouts, read.id, read) === state.workouts
}

interface DashboardState extends DashboardSnapshot {
  historyFilters: { uid: string; visit: string; filters: HistoryFilters } | null
  timeChoice: { uid: string; visit: string; choice: TodayChoice } | null
  uid: string | null
  ready: boolean
  resultsEpoch: number
  plansEpoch: number
  plans: { uid: string; templates: WorkoutTemplate[] } | null
  dayHistory: { uid: string; entries: Record<string, TemplateExerciseHistoryMap> } | null
  history: { uid: string; workouts: WorkoutSummary[]; truncated: boolean } | null
  progress: { uid: string; day: string; snapshot: ProgressSnapshotCache; recent: ProgressRecentCache | null } | null
  libraryState: LibrarySavedState | null
  setSnapshot: (uid: string, snapshot: DashboardSnapshot) => boolean
  setPlans: (uid: string, templates: WorkoutTemplate[], epoch?: number) => void
  clearPlans: (uid: string) => void
  setDayHistory: (uid: string, key: string, history: TemplateExerciseHistoryMap, epoch?: number) => void
  clearDayHistoryKey: (uid: string, key: string) => void
  setHistory: (uid: string, data: { workouts: WorkoutSummary[]; truncated: boolean }, epoch?: number) => void
  setProgress: (uid: string, data: { day: string; snapshot: ProgressSnapshotCache; recent: ProgressRecentCache | null }, epoch?: number) => void
  setLibraryState: (state: LibrarySavedState | null) => void
  // A workout edited, deleted or just finished elsewhere in the app is replaced, dropped or added, so Train does not
  // show the old day until its reread.
  patchWorkout: (uid: string, workoutId: string, next: WorkoutSummary | null, options?: { confirmedRead?: boolean }) => void
  invalidateDashboard: (uid: string) => void
  invalidateWorkoutResults: (uid: string) => void
  clearSnapshot: () => void
}

export const useDashboardStore = create<DashboardState>((set) => ({
  workouts: [],
  streak: 0,
  uid: null,
  ready: false,
  resultsEpoch: 0,
  plansEpoch: 0,
  plans: null,
  dayHistory: null,
  history: null,
  progress: null,
  libraryState: null,
  historyFilters: null,
  timeChoice: null,
  setSnapshot: (uid, snapshot) => {
    if (!ownsAuth(uid)) return false
    set({ ...snapshot, uid, ready: true })
    return true
  },
  setPlans: (uid, templates, epoch) => {
    if (!ownsAuth(uid)) return
    set((state) => (epoch !== undefined && state.plansEpoch !== epoch ? state : { plans: { uid, templates } }))
  },
  clearPlans: (uid) => set((state) => ({
    plansEpoch: state.plansEpoch + 1,
    plans: state.plans?.uid === uid ? null : state.plans,
  })),
  setDayHistory: (uid, key, history, epoch) => {
    if (!ownsAuth(uid)) return
    set((state) => {
      if (epoch !== undefined && state.resultsEpoch !== epoch) return state
      return {
        dayHistory: {
          uid,
          entries: {
            ...(state.dayHistory?.uid === uid ? state.dayHistory.entries : {}),
            [key]: history,
          },
        },
      }
    })
  },
  clearDayHistoryKey: (uid, key) => set((state) => {
    if (state.dayHistory?.uid !== uid || !(key in state.dayHistory.entries)) return state
    const entries = { ...state.dayHistory.entries }
    delete entries[key]
    return {
      dayHistory: Object.keys(entries).length > 0 ? { uid, entries } : null,
    }
  }),
  setHistory: (uid, data, epoch) => {
    if (!ownsAuth(uid)) return
    set((state) => (epoch !== undefined && state.resultsEpoch !== epoch ? state : { history: { uid, ...data } }))
  },
  setProgress: (uid, data, epoch) => {
    if (!ownsAuth(uid)) return
    set((state) => (epoch !== undefined && state.resultsEpoch !== epoch ? state : { progress: { uid, ...data } }))
  },
  setLibraryState: (libraryState) => {
    if (!libraryState || ownsAuth(libraryState.uid)) set({ libraryState })
  },
  patchWorkout: (uid, workoutId, next, options) => set((state) => {
    if (options?.confirmedRead && matchesKnownResults(state, uid, next)) return state
    const patchMain = state.uid === uid
    const patchHist = state.history?.uid === uid
    const dropDay = state.dayHistory?.uid === uid
    const dropProgress = state.progress?.uid === uid
    const isOwner = ownsAuth(uid)
    if (!patchMain && !patchHist && !dropDay && !dropProgress && !isOwner) return state
    return {
      resultsEpoch: state.resultsEpoch + 1,
      ...(patchMain ? { workouts: patchWorkoutList(state.workouts, workoutId, next) } : {}),
      ...(patchHist && state.history ? { history: { ...state.history, workouts: patchWorkoutList(state.history.workouts, workoutId, next) } } : {}),
      ...(dropDay ? { dayHistory: null } : {}),
      ...(dropProgress ? { progress: null } : {}),
    }
  }),
  invalidateDashboard: (uid) => set((state) => state.uid === uid && state.ready ? { ready: false } : state),
  invalidateWorkoutResults: (uid) => set((state) => ({
    resultsEpoch: state.resultsEpoch + 1,
    dayHistory: state.dayHistory?.uid === uid ? null : state.dayHistory,
    history: state.history?.uid === uid ? null : state.history,
    progress: state.progress?.uid === uid ? null : state.progress,
  })),
  clearSnapshot: () => set((state) => ({
    resultsEpoch: state.resultsEpoch + 1,
    plansEpoch: state.plansEpoch + 1,
    plans: null,
    dayHistory: null,
    history: null,
    progress: null,
    libraryState: null,
    historyFilters: null,
    timeChoice: null,
    uid: null,
    workouts: [],
    streak: 0,
    ready: false,
  })),
}))

export function subscribeWorkoutResults(refresh: () => void) {
  return useDashboardStore.subscribe((state, previous) => {
    if (state.resultsEpoch !== previous.resultsEpoch) refresh()
  })
}
