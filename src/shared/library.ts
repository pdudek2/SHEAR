import { exercises, rankByQuery, type Exercise } from '../../data/exercises'

import { categories, equipmentOptions } from './exerciseInput'
import { EXERCISE_CATEGORY_LABELS, getEquipmentLabel } from '../lib/exerciseLabels'

export const muscleFilters = [{ key:'all', label:'All muscles' }, ...categories.map(key => ({ key, label:EXERCISE_CATEGORY_LABELS[key]! }))]
export const gearFilters = [{ key:'all', label:'All equipment' }, ...equipmentOptions.map(key => ({ key, label:getEquipmentLabel(key) }))]
export type PickerItem = { id:string; name:string; category:string; equipment:string; muscles:readonly string[] }

export function dayOptions(custom: PickerItem[], category: string, equipment: string, query: string) {
  const rows = [...custom.map(row => ({ ...row,source:'user' as const })), ...exercises.map(row => ({ ...row,source:'global' as const }))]
  return rankByQuery(rows.filter(row => (category === 'all' || row.category === category)
    && (equipment === 'all' || row.equipment === equipment)), query).map(row => ({
      exerciseId:row.id, name:row.name, source:row.source, meta:EXERCISE_CATEGORY_LABELS[row.category] + ' · ' + getEquipmentLabel(row.equipment),
    }))
}

export const libraryTabs = ['All', 'Active plan', 'Custom'] as const
export type LibraryTab = typeof libraryTabs[number]
type Reference = { exerciseId?: string; exerciseSource?: string }
const key = (row: Reference) => (row.exerciseSource ?? 'global') + ':' + row.exerciseId
type Collection = { exercises: Reference[] }

const nameOrder = new Intl.Collator('en')

export function libraryRows(global: Exercise[], custom: Exercise[], plan: { days: Collection[] } | undefined, history: Collection[],
  tab: LibraryTab, category: string, equipment: string, query: string) {
  const active = new Set(plan?.days.flatMap(day => day.exercises.map(key)))
  const all = [...global.map(exercise => ({ exercise,source: 'global' as const })), ...custom.map(exercise => ({ exercise,source: 'user' as const }))]
    .map(({ exercise,source }) => ({ ...exercise,source,key: source + ':' + exercise.id }))
    .sort((a,b) => nameOrder.compare(a.name, b.name))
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

export function similarExercises(exercise: Pick<PickerItem,'category'|'equipment'|'id'>, source: 'user' | 'global') {
  return exercises.filter(row => row.category === exercise.category && (source === 'user' || row.id !== exercise.id))
    .sort((a,b) => Number(b.equipment === exercise.equipment) - Number(a.equipment === exercise.equipment))
    .slice(0,4)
}
