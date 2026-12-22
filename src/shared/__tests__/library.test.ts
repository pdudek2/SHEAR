import { expect, it } from 'vitest'
import { exercises } from '../../../data/exercises'
import { libraryRows } from '../library'

it('keeps global and personal ids distinct across active plans, search and recent lifts', () => {
  const item = exercises.find(e => e.id === 'bench-press')!
  const custom = { ...item, name: 'My Bench', aliases: [] }
  const plan = (source: string) => ({ days: [{ exercises: [{ exerciseId:item.id, exerciseSource:source }] }] })
  const history = [...plan('user').days, ...plan('user').days, ...plan('global').days]
  const active = (source?: string) => libraryRows([item], [custom], source ? plan(source) : undefined, history, 'Active plan', 'all','all','').list
  expect(active('user').map(r => r.name)).toEqual(['My Bench'])
  expect(active('global').map(r => r.name)).toEqual([item.name])
  expect(active()).toEqual([])
  expect(libraryRows([item],[custom],undefined,history,'All','all','all','').recent.map(r => r.name)).toEqual(['My Bench',item.name])
  expect(libraryRows([item],[],undefined,[],'All','chest','barbell','wyciskanie').list).toHaveLength(1)
})
