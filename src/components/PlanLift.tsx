import { useEffect, useState } from 'react'
import { ArrowUpDown, ChevronUp, Minus, Plus, Trash2 } from 'lucide-react'
import type { DraftExercise } from './PlanImportReview'
import { getExerciseSessions } from '../lib/exerciseDetailService'
import { adjustLift, fields, fieldValue } from '../shared/coachPreview'
import { planWeight } from '../shared/planOverview'
import { displayWeightStringToKg, type WeightUnits } from '../shared/weightUnits'
import { CHECK_HINT, unmatchedHint } from '../shared/planImport'

function WeightSource({ uid, row, units }: { uid: string; row: DraftExercise; units: WeightUnits }) {
  const { exerciseId, exerciseSource } = row
  const [history, set] = useState<number | null>()
  useEffect(() => {
    let current = true
    void getExerciseSessions(uid,exerciseId,exerciseSource,1).then(([last]) => {
      if (current) set(last?.bestSetWeight ?? 0)
    }).catch(() => { if (current) set(null) })
    return () => { current = false }
  }, [uid,exerciseId,exerciseSource])
  return <small>{history == null ? history === null ? 'History unavailable' : '…'
    : history > 0 ? planWeight(history,units) + ' from last session'
      : row.targetWeight ? planWeight(row.targetWeight,units) + ' from plan' : 'Auto weight'}</small>
}

export function PlanLift({ uid, row, units, day, expanded, toggle, update, remove, move, replace, create, canMove }: {
  uid?: string; row: DraftExercise; units: WeightUnits; day: string; expanded: boolean; toggle: () => void
  update: (next: DraftExercise) => void; remove: () => void; move: () => void; replace: () => void; create: () => void; canMove: boolean
}) {

  const labels = ['Sets', 'Target reps', 'Starting weight (' + units + ')']
  return <div id={'template-row-' + row._id} className="pe-lift">
    <div className="pe-line">
      <button type="button" className="pl-lift" onClick={toggle} aria-expanded={expanded}>
        <b>{row.name}{expanded && <ChevronUp size={14}/>}</b>{row.exerciseSource === 'user' && <small>mine</small>}
        {!expanded && <><span>{row.sets} × {row.targetReps}</span><span>{planWeight(row.targetWeight, units)}</span></>}
      </button>
      {expanded && <button type="button" aria-label={'Remove exercise ' + row.name + ' from day ' + day} onClick={remove}><Trash2 size={16}/></button>}
    </div>
    {row.unmatched ? <div className="template-exercise-resolve"><p>{unmatchedHint[row.unmatched.reason]} {row.unmatched.line}</p>
      <button type="button" aria-label={'Choose exercise for ' + row.name} onClick={replace}>Choose exercise</button>
      {row.unmatched.reason !== 'duplicate' && <button type="button" onClick={create}>Create “{row.name}”</button>}</div>
      : row.check ? <p>{CHECK_HINT} {row.check}</p> : row.detail && <p>{row.detail}</p>}
    {expanded && <>
      <div className="pe-numbers">{fields.map((field,i) => {
        const label = labels[i]!
        const value = fieldValue(row,field,units)
        function change(input: string, step = 0) {
          const next = step ? adjustLift(row,field,input,units,step)
            : { ...row, [field]: Number(field === 'targetWeight' ? displayWeightStringToKg(input || '0', units) : input) }
          if (next) update({ ...row,...next })

        }
        return <div key={field}>
          <label>{['Sets','Reps','Weight (' + units + ')'][i]}
            <input type="number" step="any" min={i === 0 ? 1 : 0} required={i === 0} inputMode={i === 2 ? 'decimal' : 'numeric'}
              aria-label={label + ' — ' + row.name} value={!i && !row.sets ? '' : value} placeholder="—"
              onFocus={e => e.currentTarget.select()} onChange={e => change(e.target.value)}/>
          </label>
          <div>{[-1,1].map(step => <button key={step} type="button" aria-label={(step < 0 ? 'Decrease ' : 'Increase ') + label}
            disabled={!adjustLift(row,field,value,units,step)} onClick={() => change(value,step)}>{step < 0 ? <Minus size={16}/> : <Plus size={16}/>}</button>)}</div>
        </div>
      })}</div>

      <div className="pe-line">
        {canMove && <button type="button" onClick={move}><ArrowUpDown size={15}/> Move</button>}
        {!row.unmatched && <button type="button" onClick={replace}>Replace</button>}
        <button type="button" disabled={!row.targetWeight} onClick={() => update({ ...row, targetWeight: 0 })}>Auto weight</button>
      </div>
      {uid && !row.unmatched && <WeightSource key={JSON.stringify([uid,row.exerciseId,row.exerciseSource])} uid={uid} row={row} units={units}/>}
    </>}
  </div>
}
