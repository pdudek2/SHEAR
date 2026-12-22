import { rankByQuery, type Exercise } from '../../data/exercises'

export const libraryTabs = ['All', 'Active plan', 'Custom'] as const
export type LibraryTab = typeof libraryTabs[number]
type Reference = { exerciseId?: string; exerciseSource?: string }
const key = (row: Reference) => (row.exerciseSource ?? 'global') + ':' + row.exerciseId
type Collection = { exercises: Reference[] }

export function libraryRows(global: Exercise[], custom: Exercise[], plan: { days: Collection[] } | undefined, history: Collection[],
  tab: LibraryTab, category: string, equipment: string, query: string) {
  const active = new Set(plan?.days.flatMap(day => day.exercises.map(key)))
  const all = [...global.map(exercise => ({ exercise,source: 'global' as const })), ...custom.map(exercise => ({ exercise,source: 'user' as const }))]
    .map(({ exercise,source }) => ({ ...exercise,source,key: source + ':' + exercise.id }))
    .sort((a,b) => a.name.localeCompare(b.name,'en'))
  const list = rankByQuery(all.filter(row =>
    (tab === 'All' || (tab === 'Custom' ? row.source === 'user' : active.has(row.key))) &&
    (category === 'all' || row.category === category) && (equipment === 'all' || row.equipment === equipment)), query)
  const recent = tab === 'All' && !query.trim() && category === 'all' && equipment === 'all'
    ? [...new Set(history.flatMap(w => w.exercises.map(key)))].flatMap(id => list.filter(r => r.key === id)).slice(0,3) : []
  return { list, recent, count: all.length }
}

export function planAvailability(hasPlan: boolean, cached: boolean, failed: boolean) {
  if (hasPlan) return cached || failed ? 'cached' : 'ready'
  return cached || failed ? 'error' : 'empty'
}
