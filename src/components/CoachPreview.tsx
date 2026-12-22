import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, GripVertical, Info, Minus, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { createTemplate } from '../lib/templateService'
import { ApiRejectedError } from '../lib/authedApi'
import { EXERCISE_CATEGORY_LABELS, getEquipmentLabel } from '../lib/exerciseLabels'
import { useUserExercises } from '../hooks/useUserExercises'
import { type WeightUnits } from '../shared/weightUnits'
import type { ExercisePick } from '../shared/exercisePicks'
import { MAX_SESSION_EXERCISES } from '../shared/workoutLimits'
import { adjustLift, coachPlanError, dayMinutes, equipmentOptions, fieldLabel, fields, fieldValue, move, toggleShelfPick, planEditor, preview, shelfRows, type CoachPlan, type Editor, type Field } from '../shared/coachPreview'
import BottomSheet from './BottomSheet'
import first from '../assets/coach/day1.webp'
import second from '../assets/coach/day2.webp'
import third from '../assets/coach/day3.webp'

const rooms = [first, second, third]

function Shelf({ editor, uid, close }: { editor: Editor; uid: string; close: () => void }) {
  const { exercises, state, retry } = useUserExercises(uid)
  const [query, search] = useState('')
  const [category, filter] = useState('')
  const [equipment, equip] = useState('')
  const [ordered, reorder] = useState(false)
  const [picks, select] = useState<ExercisePick[]>([])
  const list = shelfRows(exercises, editor.rows, query, category, equipment)
  const full = picks.length + editor.rows.length >= MAX_SESSION_EXERCISES
  return <BottomSheet tall title={ordered ? 'Selected exercises' : 'Add to ' + editor.plan.days[editor.day]!.name} onClose={close}>
    <div className="cp-shelf">
      {ordered ? picks.map((pick, i) => <div key={pick.source + pick.exerciseId} className="cp-line">
        <b>{pick.name}</b>
        <button aria-label={'Move up ' + pick.name} disabled={!i} onClick={() => select(current => move(current, i, i - 1))}><ChevronUp /></button>
        <button aria-label={'Move down ' + pick.name} disabled={i === picks.length - 1} onClick={() => select(current => move(current, i, i + 1))}><ChevronDown /></button>
      </div>) : <>
        <label className="cp-line"><Search size={19}/><input aria-label="Search exercises" placeholder="Search exercises" value={query} onChange={e => search(e.target.value)}/></label>
        <div className="cp-line">
          <select aria-label="Muscle group" value={category} onChange={e => filter(e.target.value)}><option value="">All muscles</option>{Object.entries(EXERCISE_CATEGORY_LABELS).map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select aria-label="Equipment" value={equipment} onChange={e => equip(e.target.value)}><option value="">All equipment</option>{equipmentOptions.map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
        {state.status === 'error' && <button onClick={retry}>Retry custom exercises</button>}
        {!list.length && <p>No matching exercises</p>}
        {list.map(row => {
          const index = picks.findIndex(item => item.source === row.source && row.id === item.exerciseId)
          return <button key={row.source + row.id} className="cp-option" aria-pressed={index >= 0} disabled={full && index < 0} onClick={() => select(toggleShelfPick(row, editor.rows.length))}>
            <span>{row.name}<small>{EXERCISE_CATEGORY_LABELS[row.category]} · {getEquipmentLabel(row.equipment)}</small></span>
            {index < 0 ? <Plus size={18}/> : index + 1}
          </button>
        })}
      </>}
      {!!picks.length && <div className="cp-picks"><button onClick={() => reorder(!ordered)}>{ordered ? 'Back' : picks.length + ' selected'}</button>
        <button className="cp-primary" onClick={() => { editor.add(picks); close() }}>Add {picks.length}</button></div>}
    </div>
  </BottomSheet>
}

function Names({ editor, close }: { editor: Editor; close: () => void }) {
  const [draft, set] = useState(editor.plan)
  return <BottomSheet title="Plan and days" onClose={close}>
    <div className="cp-names">
      <label>Plan name<input value={draft.name} maxLength={120} onChange={e => set({ ...draft, name: e.target.value })}/></label>
      {draft.days.map((day, i) => <div className="cp-line" key={i}>
        <input aria-label={'Day ' + (i + 1)} value={day.name} maxLength={80} onChange={e => set({ ...draft, days: draft.days.map((d,j) => i === j ? { ...d, name: e.target.value } : d) })}/>
        <button aria-label={'Move up ' + day.name} disabled={!i} onClick={() => set({ ...draft, days: move(draft.days,i,i-1) })}><ChevronUp/></button>
        <button aria-label={'Move down ' + day.name} disabled={i === draft.days.length-1} onClick={() => set({ ...draft, days: move(draft.days,i,i+1) })}><ChevronDown/></button>
        <button aria-label={'Remove ' + day.name} disabled={draft.days.length === 1} onClick={() => set({ ...draft, days: draft.days.filter((_,j) => j !== i) })}><Trash2 size={17}/></button>
      </div>)}
      {draft.days.length < 14 && <button onClick={() => set({ ...draft, days: [...draft.days, { name: 'Day ' + (draft.days.length+1), exercises: [] }] })}>+ Add day</button>}
      <button className="cp-primary" disabled={draft.name.trim().length < 2 || draft.days.some(d => !d.name.trim())} onClick={() => { editor.rename(draft); close() }}>Done</button>
    </div>
  </BottomSheet>
}

function NumberField({ editor, index, field, units }: { editor: Editor; index: number; field: Field; units: WeightUnits }) {
  const row = editor.rows[index]!
  const [typing, set] = useState<string | null>(null)
  const label = fieldLabel(field, units)
  const current = fieldValue(row, field, units)
  function change(text: string, step = 0) {
    const next = adjustLift(row, field, text, units, step)
    if (next) editor.replace(index, next)
    else if (!step) editor.set({ issue: 'Check ' + label.toLowerCase() + ' for ' + row.name + '.' })
    set(null)
  }
  return <div><label>{label}<input inputMode={field === 'targetWeight' ? 'decimal' : 'numeric'} value={typing ?? current} placeholder="Auto"
    onFocus={e => e.target.select()} onChange={e => set(e.target.value)} onBlur={() => { if (typing !== null) change(typing) }}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} /></label>
    <div><button aria-label={'Decrease ' + label} onClick={() => change(current,-1)}><Minus size={16}/></button>
      <button aria-label={'Increase ' + label} onClick={() => change(current,1)}><Plus size={16}/></button></div>
  </div>
}

export default function CoachPreview({ uid, initial, units, context, close, onBusy }: {
  uid: string; initial: CoachPlan; units: WeightUnits; context: ReactNode; close: () => void; onBusy: (saving: boolean) => void
}) {
  const navigate = useNavigate()
  const [state, update] = useState(() => preview(initial))
  const editor = planEditor(state, update)
  const { plan, day, editing, rows, expanded } = editor
  const [original, remember] = useState(initial)
  const [sheet, show] = useState<'brief'|'info'|'names'|'shelf'|number|null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, fail] = useState('')
  const [operation, setOperation] = useState<string | null>(null)
  const lock = useRef(false)
  const active = useRef(true)
  const { exercises } = useUserExercises(plan.days.some(d => d.exercises.some(row => row.exerciseSource === 'user')) ? uid : null)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  const locked = busy || !!operation
  const dismiss = () => show(null)
  function accept() {
    const issue = coachPlanError(plan)
    if (issue) { editor.set({ issue }); return }
    editor.set({ editing: false, expanded: null })
  }
  async function save() {
    if (lock.current || editing) return
    lock.current = true
    const id = operation ?? crypto.randomUUID()
    setOperation(id)
    setBusy(true)
    onBusy(true)
    try {
      await createTemplate(uid, { name: plan.name, days: plan.days }, id)
      if (active.current) navigate('/dashboard', { replace: true })
    } catch (error) {
      if (error instanceof ApiRejectedError && !operation) setOperation(null)
      fail(error instanceof ApiRejectedError ? error.message : 'Could not confirm the save.')
    } finally {
      lock.current = false
      if (active.current) { setBusy(false); onBusy(false) }
    }
  }
  return <section className="cp-preview" data-edit={editing}>
    <header className="cp-art" style={{ backgroundImage: 'url(' + rooms[day % 3] + ')' }}>
      <button disabled={locked} onClick={() => show(editing ? 'names' : 'brief')}>{editing ? <><Pencil size={14}/> Plan and days</> : <><ChevronLeft size={16}/> Brief</>}</button>
      <h2><button onClick={() => show('info')}>{plan.name} <Info size={16}/></button></h2>
    </header>
    {context}
    <div className="cp-days" role="group" aria-label="Plan preview day">{plan.days.map((d, i) =>
      <button key={i} data-long={d.name.length > 10 || undefined} aria-label={d.name} aria-pressed={day === i} onClick={() => editor.select(i)}>{d.name}<small>{dayMinutes(d.exercises, exercises)} min</small></button>)}</div>
    <p className="cp-count">{rows.length} {rows.length === 1 ? 'exercise' : 'exercises'} · {rows.reduce((n,r) => n+r.sets,0)} sets</p>
    {rows.map((row, i) => {
      const open = expanded === i
      const weight = fieldValue(row, 'targetWeight', units)
      return <div key={row.exerciseSource + row.exerciseId} className="cp-lift">
        <div className="cp-line"><button aria-expanded={open} onClick={e => {
          editor.toggle(i)
          if (!open && editing) { const el = e.currentTarget; requestAnimationFrame(() => el.closest('.cp-lift')?.scrollIntoView?.({ block: 'nearest' })) }
        }}>
          <b>{row.name}</b>{(!open || !editing) && <><span>{row.sets} × {row.targetReps}</span><span>{weight ? <>{weight}<small> {units}</small></> : 'Auto'}</span></>}
          {open ? <ChevronUp size={16}/> : !editing && <ChevronRight size={16}/>}
        </button>
        {editing && !open && <button aria-label={'Move ' + row.name} onClick={() => show(i)}><GripVertical size={18}/></button>}</div>
        {open && (editing ? <>
          <div className="cp-steppers">{fields.map(field => <NumberField key={field} index={i} field={field} editor={editor} units={units}/>)}</div>
          <div className="cp-line"><button aria-label={'Remove ' + row.name} onClick={() => editor.remove(i)}><Trash2 size={17}/></button>
          <button onClick={() => editor.replace(i, { ...row, targetWeight: 0 })}>Auto weight</button></div>
        </> : <button className="cp-text" disabled={locked} onClick={() => { remember(plan); editor.set({ editing: true }) }}><Pencil size={14}/> Edit exercise</button>)}
      </div>
    })}
    {editing && rows.length < MAX_SESSION_EXERCISES && <button className="cp-text" onClick={() => show('shelf')}><Plus size={18}/> Add exercise</button>}
    <div className="cp-dock">
      {(failure || state.issue) && <p role="alert">{failure || state.issue}</p>}
      <div className="cp-actions">
        {editing ? <><button onClick={() => update(preview(original))}>Cancel</button><button className="cp-primary" onClick={accept}>Done</button></>
          : <><button disabled={locked} onClick={() => { remember(plan); fail(''); editor.set({ editing: true, expanded: null }) }}><Pencil size={16}/> Edit plan</button>
            <button disabled={busy} className="cp-primary" onClick={() => void save()}>{busy ? 'Saving…' : failure ? 'Try again' : 'Save plan'}</button></>}
      </div>
    </div>
    {sheet === 'info' && <BottomSheet title={plan.name} onClose={dismiss}><p>{plan.summary}</p></BottomSheet>}
    {sheet === 'brief' && <BottomSheet title="Return to brief?" onClose={dismiss}>
      <button className="bottom-sheet-row" onClick={close}>Discard plan</button><button className="bottom-sheet-row" onClick={dismiss}>Keep plan</button></BottomSheet>}
    {sheet === 'names' && <Names editor={editor} close={dismiss}/>}
    {sheet === 'shelf' && <Shelf editor={editor} close={dismiss} uid={uid}/>}
    {typeof sheet === 'number' && <BottomSheet title={'Move ' + rows[sheet]?.name} onClose={dismiss}>
      {rows.map((r,i) => <button key={i} className="bottom-sheet-row" aria-pressed={i===sheet} onClick={() => { editor.move(sheet,i); dismiss() }}>{i+1}. {r.name}{i===sheet && ' · Current'}</button>)}
    </BottomSheet>}
  </section>
}
