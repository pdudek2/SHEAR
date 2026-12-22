import { useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { dayOptions, gearFilters, muscleFilters, type PickerItem } from '../shared/library'
import type { ExercisePick } from '../shared/exercisePicks'
import type { UserExerciseInput } from '../lib/userExercisesService'
import CreateExerciseForm from './CreateExerciseForm'
import { ResultPicker } from './ResultPicker'

export function EmptyDay({ custom, ready, retry, create, add }: {
  custom: PickerItem[]
  ready: boolean
  retry?: () => void
  create: (input:UserExerciseInput) => Promise<{id:string; name:string}>
  add: (pick:ExercisePick) => void
}) {
  const [query, search] = useState('')
  const [category, muscle] = useState('all')
  const [equipment, gear] = useState('all')
  const [creating, form] = useState(false)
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
      ? <button type="button" className="pe-pick" onClick={() => form(true)}>Create “{query.trim()}”<Plus size={19}/></button>
      : <p>No results</p>)}
    {creating && <CreateExerciseForm mode="create" initialValue={{ name:query.trim(), category:'chest', equipment:'barbell', muscles:[] }}
      onClose={() => form(false)} onSubmit={async input => {
        const created = await create(input)
        add({ exerciseId:created.id, name:created.name, source:'user' })
      }}/>}
  </>
}
