import { useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { dayOptions, gearFilters, muscleFilters, type PickerItem } from '../shared/library'
import type { ExercisePick } from '../shared/exercisePicks'
import { ResultPicker } from './ResultPicker'

export function EmptyDay({ custom, ready, retry, create, add }: {
  custom: PickerItem[]
  ready: boolean
  retry?: () => void
  create: (name:string) => void
  add: (pick:ExercisePick) => void
}) {
  const [query, search] = useState('')
  const [category, muscle] = useState('all')
  const [equipment, gear] = useState('all')
  const rows = dayOptions(custom,category,equipment,query)
  return <>
    <label className="pe-search"><Search size={19}/><input aria-label="Search exercises" placeholder="Search exercises"
      value={query} onChange={event => search(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}/></label>
    <div className="pe-line pe-filters">
      <ResultPicker title="Muscle group" value={category} options={muscleFilters} onChange={muscle}/>
      <ResultPicker title="Equipment" value={equipment} options={gearFilters} onChange={gear}/>
    </div>
    {retry && <button type="button" className="pe-pick" onClick={retry}>Retry custom exercises</button>}
    {rows.map(row => <button type="button" key={row.source + row.exerciseId} className="pe-pick" aria-label={'Add ' + row.name}
      onClick={() => add(row)}>
      <span>{row.name}<small>{row.meta}{row.source === 'user' && ' · Custom'}</small></span><Plus size={19}/>
    </button>)}
    {!rows.length && ready && (query.trim().length >= 2
      ? <button type="button" className="pe-pick" onClick={() => create(query.trim())}>Create “{query.trim()}”<Plus size={19}/></button>
      : <p>No results</p>)}
  </>
}
